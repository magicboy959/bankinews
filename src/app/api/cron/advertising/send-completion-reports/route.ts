import { dbExecute, dbQuery, dbTransaction } from "@/lib/db/query";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { sendAdvertisingCampaignReport, type AdvertisingEmailOrder } from "@/lib/advertising-email";
import { unauthorized, ok, serverError } from "@/lib/http";
import type { DbRow } from "@/lib/db/pool";

type DueReport = DbRow & { id: number };
type ReportOrder = DbRow & AdvertisingEmailOrder & { impressions: number; clicks: number };

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return unauthorized("Unauthorized cron request");
  }

  try {
    const claimed = await dbTransaction(async ({ query, execute }) => {
      const due = await query<DueReport[]>(
        `SELECT o.id FROM advertising_orders o
         INNER JOIN advertisements a ON a.id = o.advertisement_id
         WHERE o.status IN ('paid','active','completed') AND a.end_date < CURDATE()
           AND (o.report_delivery_status IN ('pending','failed')
                OR (o.report_delivery_status = 'sending' AND o.report_attempted_at < DATE_SUB(NOW(), INTERVAL 30 MINUTE)))
         ORDER BY a.end_date ASC, o.id ASC LIMIT 20 FOR UPDATE`
      );
      for (const row of due) {
        await execute(`UPDATE advertising_orders SET report_delivery_status = 'sending', report_attempted_at = NOW(), report_delivery_error = NULL WHERE id = ?`, [row.id]);
      }
      return due;
    });

    const results: Array<{ id: number; sent: boolean }> = [];
    for (const { id } of claimed) {
      try {
        const [order] = await dbQuery<ReportOrder[]>(
          `SELECT o.id, o.company_name AS companyName, o.contact_name AS contactName, o.email,
                  o.campaign_name AS campaignName, o.placement, o.destination_url AS destinationUrl,
                  DATE_FORMAT(a.start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(a.end_date, '%Y-%m-%d') AS endDate,
                  o.quote_amount AS quoteAmount, o.quote_currency AS quoteCurrency,
                  o.invoice_reference AS invoiceReference, o.payment_reference AS paymentReference,
                  o.payment_instructions AS paymentInstructions,
                  o.report_access_version AS reportAccessVersion,
                  COALESCE(e.impressions, 0) AS impressions, COALESCE(e.clicks, 0) AS clicks
           FROM advertising_orders o
           INNER JOIN advertisements a ON a.id = o.advertisement_id
           LEFT JOIN (
             SELECT ev.advertisement_id, SUM(ev.event_type = 'impression') AS impressions,
                    SUM(ev.event_type = 'click') AS clicks
             FROM advertisement_events ev
             INNER JOIN advertisements ad ON ad.id = ev.advertisement_id
             WHERE ev.created_at >= ad.start_date AND ev.created_at < DATE_ADD(ad.end_date, INTERVAL 1 DAY)
             GROUP BY ev.advertisement_id
           ) e ON e.advertisement_id = a.id
           WHERE o.id = ?`,
          [id]
        );
        if (!order) throw new Error("Campaign order no longer exists.");
        const email = await sendAdvertisingCampaignReport(order, {
          impressions: Number(order.impressions),
          clicks: Number(order.clicks),
        });
        if (!email.sent) throw new Error("SMTP configuration is missing.");
        await dbExecute(`UPDATE advertising_orders SET report_delivery_status = 'sent', report_sent_at = NOW(), report_delivery_error = NULL WHERE id = ?`, [id]);
        results.push({ id, sent: true });
      } catch (error) {
        const message = (error instanceof Error ? error.message : "Unable to deliver campaign report.").slice(0, 1000);
        await dbExecute(`UPDATE advertising_orders SET report_delivery_status = 'failed', report_delivery_error = ? WHERE id = ?`, [message, id]);
        results.push({ id, sent: false });
      }
    }
    return ok({ processed: claimed.length, sent: results.filter((result) => result.sent).length, failed: results.filter((result) => !result.sent).length });
  } catch {
    return serverError("Unable to process advertising completion reports.");
  }
}
