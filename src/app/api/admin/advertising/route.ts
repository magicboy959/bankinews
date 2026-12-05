import { z } from "zod";
import { requireRole } from "@/lib/auth/guard";
import { dbExecute, dbQuery, dbTransaction } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { badRequest, forbidden, notFound, ok, serverError } from "@/lib/http";
import { getAdPlacementCapacity } from "@/lib/advertising-inventory";
import { sellableAdPlacements, supportedAdCurrencies } from "@/lib/advertising";
import { sendAdvertisingInvoice, sendAdvertisingPaymentConfirmation, type AdvertisingEmailOrder } from "@/lib/advertising-email";
import { getAdReportRange } from "@/lib/advertising-report";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save_rate"),
    placement: z.enum(["homepage_banner", "article_top", "article_middle", "article_sidebar", "category_page", "mobile_banner", "newsletter_sponsor"]),
    pricePerDay: z.number().min(0).max(1000000000).refine((value) => Number.isInteger(value * 100)),
    currency: z.enum(supportedAdCurrencies),
    maxConcurrent: z.number().int().min(1).max(100),
    enabled: z.boolean(),
  }),
  z.object({ action: z.literal("quote"), orderId: z.number().int().positive(), amount: z.number().min(0.01).max(1000000000).refine((value) => Number.isInteger(value * 100)), currency: z.enum(supportedAdCurrencies), invoiceReference: z.string().trim().min(2).max(100), paymentInstructions: z.string().trim().min(10).max(4000) }),
  z.object({ action: z.literal("resend_invoice"), orderId: z.number().int().positive() }),
  z.object({ action: z.literal("resend_payment_notice"), orderId: z.number().int().positive() }),
  z.object({ action: z.literal("rotate_report_link"), orderId: z.number().int().positive() }),
  z.object({ action: z.literal("mark_paid"), orderId: z.number().int().positive(), paymentReference: z.string().trim().min(2).max(255) }),
  z.object({ action: z.literal("reject"), orderId: z.number().int().positive() }),
  z.object({ action: z.literal("delete_request"), orderId: z.number().int().positive() }),
  z.object({ action: z.literal("pause"), adId: z.number().int().positive() }),
  z.object({ action: z.literal("resume"), adId: z.number().int().positive() }),
]);

type PaidOrderRow = DbRow & {
  id: number;
  companyName: string;
  campaignName: string;
  placement: string;
  imageUrl: string;
  destinationUrl: string;
  startDate: string;
  endDate: string;
  quoteCurrency: string;
};

export async function GET(request: Request) {
  const user = await requireRole("editor");
  if (!user) return forbidden();
  const url = new URL(request.url);
  const range = getAdReportRange(url.searchParams.get("from") ?? undefined, url.searchParams.get("to") ?? undefined);
  if (!range) return badRequest("Choose a valid report period of up to 366 days.");
  try {
    const [orders, ads, rates] = await Promise.all([
      dbQuery<DbRow[]>(
        `SELECT id, company_name AS companyName, company_type AS companyType, contact_name AS contactName,
                email, phone, campaign_name AS campaignName, placement, image_url AS imageUrl,
                destination_url AS destinationUrl, DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate,
                advertiser_note AS note, quote_amount AS quoteAmount, quote_currency AS quoteCurrency,
                invoice_reference AS invoiceReference, payment_reference AS paymentReference,
                payment_instructions AS paymentInstructions, invoice_delivery_status AS invoiceDeliveryStatus,
                invoice_sent_at AS invoiceSentAt, invoice_delivery_error AS invoiceDeliveryError,
                payment_notice_status AS paymentNoticeStatus, payment_notice_sent_at AS paymentNoticeSentAt,
                payment_notice_error AS paymentNoticeError,
                status, advertisement_id AS advertisementId, created_at AS createdAt, paid_at AS paidAt,
                report_delivery_status AS reportDeliveryStatus, report_sent_at AS reportSentAt,
                report_delivery_error AS reportDeliveryError, report_access_version AS reportAccessVersion
         FROM advertising_orders ORDER BY created_at DESC LIMIT 200`
      ),
      dbQuery<DbRow[]>(
        `SELECT a.id, a.advertiser_name AS advertiserName, COALESCE(o.campaign_name, a.advertiser_name) AS campaignName,
                a.placement, DATE_FORMAT(a.start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(a.end_date, '%Y-%m-%d') AS endDate,
                CASE WHEN a.status = 'active' AND a.end_date < CURDATE() THEN 'expired'
                     WHEN a.status = 'active' AND a.start_date > CURDATE() THEN 'scheduled' ELSE a.status END AS status,
                COALESCE(e.impressions, 0) AS impressions, COALESCE(e.clicks, 0) AS clicks,
                a.order_id AS orderId, o.quote_amount AS quoteAmount, o.quote_currency AS quoteCurrency
         FROM advertisements a
         LEFT JOIN advertising_orders o ON o.advertisement_id = a.id
         LEFT JOIN (
           SELECT advertisement_id, SUM(event_type = 'impression') AS impressions, SUM(event_type = 'click') AS clicks
           FROM advertisement_events WHERE created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY advertisement_id
         ) e ON e.advertisement_id = a.id
         WHERE a.start_date <= ? AND a.end_date >= ?
         ORDER BY a.created_at DESC LIMIT 200`,
        [range.from, range.to, range.to, range.from]
      ),
      dbQuery<DbRow[]>(
        `SELECT placement, price_per_day AS pricePerDay, currency,
                max_concurrent_campaigns AS maxConcurrent, enabled, updated_at AS updatedAt
         FROM ad_placement_rates
         WHERE placement IN (${sellableAdPlacements.map(() => "?").join(",")})
           AND currency IN (${supportedAdCurrencies.map(() => "?").join(",")})
         ORDER BY FIELD(placement, ${sellableAdPlacements.map(() => "?").join(",")}),
                  FIELD(currency, ${supportedAdCurrencies.map(() => "?").join(",")})`,
        [...sellableAdPlacements, ...supportedAdCurrencies, ...sellableAdPlacements, ...supportedAdCurrencies]
      ),
    ]);
    return ok({ orders, ads, rates, range });
  } catch {
    return serverError("Unable to load advertising orders.");
  }
}

export async function POST(request: Request) {
  const user = await requireRole("editor");
  if (!user) return forbidden();
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badRequest("Invalid advertising action.", parsed.error.flatten());

  try {
    const action = parsed.data;
    if (action.action === "delete_request") {
      const administrator = await requireRole("administrator");
      if (!administrator) return forbidden("Administrator access required to delete advertiser requests.");
      const result = await dbTransaction(async ({ query, execute }) => {
        const rows = await query<{ id: number; status: string; advertisementId: number | null }[]>(
          `SELECT id, status, advertisement_id AS advertisementId
           FROM advertising_orders WHERE id = ? LIMIT 1 FOR UPDATE`,
          [action.orderId]
        );
        const order = rows[0];
        if (!order) return "missing" as const;
        if (order.status !== "pending_review" || order.advertisementId !== null) return "not_deletable" as const;
        await execute(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, previous_status, new_status, metadata, created_at)
           VALUES (?, 'advertising_order_deleted', 'advertising_orders', ?, ?, 'deleted', JSON_OBJECT('reason', 'admin_request_cleanup'), NOW())`,
          [administrator.id, order.id, order.status]
        );
        const deleted = await execute(
          `DELETE FROM advertising_orders WHERE id = ? AND status = 'pending_review' AND advertisement_id IS NULL`,
          [order.id]
        );
        return deleted.affectedRows ? "deleted" as const : "not_deletable" as const;
      });
      if (result === "missing") return notFound("Advertiser request not found.");
      if (result === "not_deletable") return badRequest("Only unprocessed submitted requests can be deleted.");
      return ok({ deleted: true });
    }
    if (action.action === "save_rate") {
      await dbTransaction(async ({ execute }) => {
        await execute(
          `INSERT INTO ad_placement_rates (placement, price_per_day, currency, max_concurrent_campaigns, enabled)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE price_per_day = VALUES(price_per_day),
             max_concurrent_campaigns = VALUES(max_concurrent_campaigns), enabled = VALUES(enabled), updated_at = NOW()`,
          [action.placement, action.pricePerDay, action.currency, action.maxConcurrent, action.enabled ? 1 : 0]
        );
        await execute(`UPDATE ad_placement_rates SET max_concurrent_campaigns = ? WHERE placement = ?`, [action.maxConcurrent, action.placement]);
      });
      return ok({ updated: true });
    }
    if (action.action === "resend_invoice") {
      const emailSent = await deliverInvoice(action.orderId);
      if (emailSent === null) return notFound("Invoice not found or order is not awaiting payment.");
      return ok({ updated: true, reminder: emailSent ? "Invoice email sent." : "Invoice email could not be delivered. Check SMTP configuration and retry." });
    }
    if (action.action === "resend_payment_notice") {
      const emailSent = await deliverPaymentConfirmation(action.orderId);
      return emailSent
        ? ok({ updated: true, reminder: "Payment confirmation email sent." })
        : notFound("Payment confirmation email could not be sent. Check SMTP configuration and order status.");
    }
    if (action.action === "rotate_report_link") {
      const affected = await dbTransaction(async ({ execute }) => (await execute(
        `UPDATE advertising_orders SET report_access_version = report_access_version + 1, updated_at = NOW()
         WHERE id = ? AND advertisement_id IS NOT NULL AND status IN ('paid','active','completed')`,
        [action.orderId]
      )).affectedRows);
      if (!affected) return notFound("Paid advertising campaign not found.");
      const emailSent = await deliverPaymentConfirmation(action.orderId);
      return ok({ updated: true, reminder: emailSent ? "The old report link is invalid. A replacement link was emailed." : "The old report link is invalid, but the replacement email could not be delivered. Check SMTP and retry the payment confirmation." });
    }
    if (action.action === "quote") {
      const outcome = await dbTransaction(async ({ query, execute }) => {
        const rows = await query<Array<{ id: number; placement: string; startDate: string; endDate: string; quoteCurrency: string }>>(
          `SELECT id, placement, quote_currency AS quoteCurrency,
                  DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate
           FROM advertising_orders WHERE id = ? AND status = 'pending_review' LIMIT 1 FOR UPDATE`,
          [action.orderId]
        );
        const order = rows[0];
        if (!order) return "missing" as const;
        if (String(order.endDate).slice(0, 10) < new Date().toISOString().slice(0, 10)) return "dates_passed" as const;
        const capacity = await getAdPlacementCapacity(query, order.placement, String(order.startDate).slice(0, 10), String(order.endDate).slice(0, 10), order.id, action.currency);
        if (!capacity.configured) return "not_offered" as const;
        if (!capacity.available) return "full" as const;
        const update = await execute(
          `UPDATE advertising_orders
           SET quote_amount = ?, quote_currency = ?, invoice_reference = ?, payment_instructions = ?,
               invoice_delivery_status = 'not_sent', invoice_delivery_error = NULL,
               status = 'awaiting_payment', updated_at = NOW()
           WHERE id = ? AND status = 'pending_review'`,
          [action.amount, action.currency, action.invoiceReference, action.paymentInstructions, action.orderId]
        );
        return update.affectedRows ? "updated" as const : "missing" as const;
      });
      if (outcome === "missing") return notFound("Request not found or already processed.");
      if (outcome === "dates_passed") return badRequest("The requested campaign dates have passed. Ask the advertiser to submit new dates.");
      if (outcome === "not_offered") return badRequest("This placement is no longer accepting bookings.");
      if (outcome === "full") return badRequest("This placement is fully booked for those dates. Reject the request and ask the advertiser to choose another period.");
      const emailSent = await deliverInvoice(action.orderId);
      return ok({ updated: true, emailSent, reminder: emailSent ? "Invoice sent to the advertiser." : "Invoice saved, but email delivery failed. Check SMTP settings or use Resend invoice." });
    }

    if (action.action === "reject") {
      const affected = await dbTransaction(async ({ execute }) => (await execute(
        `UPDATE advertising_orders SET status = 'rejected', updated_at = NOW()
         WHERE id = ? AND status IN ('pending_review','awaiting_payment')`,
        [action.orderId]
      )).affectedRows);
      if (!affected) return notFound("Request not found or already processed.");
      return ok({ updated: true });
    }

    if (action.action === "pause" || action.action === "resume") {
      const affected = await dbTransaction(async ({ execute }) => (await execute(
        `UPDATE advertisements SET status = ? WHERE id = ? AND status IN ('active','paused')`,
        [action.action === "pause" ? "paused" : "active", action.adId]
      )).affectedRows);
      if (!affected) return notFound("Advertisement not found.");
      return ok({ updated: true });
    }

    const paidResult = await dbTransaction(async ({ query, execute }) => {
      const rows = await query<PaidOrderRow[]>(
        `SELECT id, company_name AS companyName, campaign_name AS campaignName, placement,
                image_url AS imageUrl, destination_url AS destinationUrl, quote_currency AS quoteCurrency,
                DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate
         FROM advertising_orders WHERE id = ? AND status = 'awaiting_payment' LIMIT 1 FOR UPDATE`,
        [action.orderId]
      );
      const order = rows[0];
      if (!order) return { adId: null, reason: "missing" as const };
      if (String(order.endDate).slice(0, 10) < new Date().toISOString().slice(0, 10)) return { adId: null, reason: "dates_passed" as const };
      const capacity = await getAdPlacementCapacity(query, order.placement, String(order.startDate).slice(0, 10), String(order.endDate).slice(0, 10), order.id, order.quoteCurrency);
      if (!capacity.configured || !capacity.available) return { adId: null, reason: "full" as const };
      const inserted = await execute(
        `INSERT INTO advertisements
         (advertiser_name, image_url, destination_url, placement, start_date, end_date, status, order_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, NOW(), NOW())`,
        [order.companyName, order.imageUrl, order.destinationUrl, order.placement, order.startDate, order.endDate, order.id]
      );
      await execute(
        `UPDATE advertising_orders
         SET status = 'active', payment_reference = ?, advertisement_id = ?, paid_at = NOW(), updated_at = NOW()
         WHERE id = ?`,
        [action.paymentReference, inserted.insertId, order.id]
      );
      return { adId: inserted.insertId, orderId: order.id, reason: "ok" as const };
    });

    if (!paidResult.adId) {
      if (paidResult.reason === "dates_passed") return badRequest("The requested campaign dates have passed. Do not activate the ad; ask the advertiser to submit new dates.");
      if (paidResult.reason === "full") return badRequest("The reserved placement is no longer available for these dates. Do not activate the ad; ask the advertiser to choose a new period.");
      return notFound("This order is not awaiting payment.");
    }
    const emailSent = await deliverPaymentConfirmation(paidResult.orderId);
    return ok({ updated: true, adId: paidResult.adId, emailSent, reminder: emailSent ? "Payment confirmed and campaign activated. Confirmation email sent." : "Payment confirmed and campaign activated, but confirmation email failed." });
  } catch {
    return serverError("Unable to update the advertising order.");
  }
}

async function loadEmailOrder(orderId: number, status: "awaiting_payment" | "active") {
  const rows = await dbQuery<AdvertisingEmailOrder[]>(
    `SELECT id, company_name AS companyName, contact_name AS contactName, email,
            campaign_name AS campaignName, placement, destination_url AS destinationUrl,
            DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate,
            quote_amount AS quoteAmount, quote_currency AS quoteCurrency, invoice_reference AS invoiceReference,
            payment_reference AS paymentReference, payment_instructions AS paymentInstructions,
            report_access_version AS reportAccessVersion
     FROM advertising_orders WHERE id = ? AND status = ? LIMIT 1`,
    [orderId, status]
  );
  return rows[0] ?? null;
}

async function deliverInvoice(orderId: number): Promise<boolean | null> {
  try {
    const order = await loadEmailOrder(orderId, "awaiting_payment");
    if (!order) return null;
    let sent = false;
    let deliveryError: string | null = null;
    try {
      const result = await sendAdvertisingInvoice(order);
      sent = result.sent;
      if (!sent) deliveryError = "SMTP is not configured.";
    } catch {
      deliveryError = "SMTP delivery failed.";
    }
    await dbExecute(
      `UPDATE advertising_orders SET invoice_delivery_status = ?, invoice_sent_at = IF(? = 1, NOW(), invoice_sent_at),
         invoice_delivery_error = ?, updated_at = NOW() WHERE id = ?`,
      [sent ? "sent" : "failed", sent ? 1 : 0, deliveryError, orderId]
    );
    return sent;
  } catch {
    return false;
  }
}

async function deliverPaymentConfirmation(orderId: number): Promise<boolean> {
  try {
    const order = await loadEmailOrder(orderId, "active");
    if (!order) return false;
    let sent = false;
    let deliveryError: string | null = null;
    try {
      const result = await sendAdvertisingPaymentConfirmation(order);
      sent = result.sent;
      if (!sent) deliveryError = "SMTP is not configured.";
    } catch {
      deliveryError = "SMTP delivery failed.";
    }
    await dbExecute(
      `UPDATE advertising_orders SET payment_notice_status = ?, payment_notice_sent_at = IF(? = 1, NOW(), payment_notice_sent_at),
         payment_notice_error = ?, updated_at = NOW() WHERE id = ?`,
      [sent ? "sent" : "failed", sent ? 1 : 0, deliveryError, orderId]
    );
    return sent;
  } catch {
    return false;
  }
}
