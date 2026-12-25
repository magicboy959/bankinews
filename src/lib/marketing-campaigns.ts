import { dbExecute, dbQuery, dbTransaction } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { badRequest, forbidden, notFound } from "@/lib/http";
import { sendSmtpEmail } from "@/lib/email/smtp";
import { appendUnsubscribeFooter } from "@/lib/newsletter-unsubscribe";
import { appendMarketingCampaignTrackingHtml } from "@/lib/marketing-campaign-tracking";
import { isNewsletterDeliveryEnabled } from "@/lib/newsletter-delivery-policy";

const newsletterActivationEligibility = `(
  s.confirmed_at IS NOT NULL OR EXISTS (
    SELECT 1 FROM audit_logs al
    WHERE al.entity_type = 'newsletter_subscriber'
      AND al.entity_id = s.id
      AND al.action = 'admin_force_activated'
      AND JSON_UNQUOTE(JSON_EXTRACT(al.metadata, '$.consentRecorded')) = 'true'
  )
)`;

type CampaignRow = DbRow & {
  id: number;
  subject: string;
  htmlContent: string;
  textContent: string | null;
  status: string;
  campaignType: string;
  language: "ar" | "en";
  scheduledAt: Date | string | null;
  recipientCount: number;
};

type DeliveryRow = DbRow & {
  id: number;
  campaignId: number;
  subscriberId: number;
  emailSnapshot: string;
  preferredLanguage: "ar" | "en";
  status: string;
  attemptCount: number;
};

export type MarketingCampaignSendResult = {
  id: number;
  subject: string;
  status: "sending" | "sent" | "partially_failed" | "failed";
  recipientCount: number;
  acceptedCount: number;
  failedCount: number;
};

export function htmlToText(html: string) {
  return html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*\/p\s*>/gi, "\n\n")
    .replace(/<\s*\/li\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export async function countEligibleNewsletterRecipients(campaignId: number) {
  const campaigns = await dbQuery<{ campaignType: string; language: "ar" | "en" }[]>(`SELECT campaign_type AS campaignType, language FROM marketing_campaigns WHERE id = ? LIMIT 1`, [campaignId]);
  const campaign = campaigns[0];
  if (!campaign) return 0;
  const rows = await dbQuery<{ count: number }[]>(
    `SELECT COUNT(*) AS count FROM newsletter_subscribers s
     WHERE s.status = 'active' AND ${newsletterActivationEligibility} AND s.preferred_language = ?
       AND NOT EXISTS (SELECT 1 FROM newsletter_suppressions sup WHERE sup.email_normalized = LOWER(TRIM(s.email)))
       AND (? <> 'daily_digest' OR s.frequency = 'daily')
       AND (? <> 'weekly_report' OR s.frequency = 'weekly')
       AND (? <> 'breaking_alert' OR s.breaking_alerts_enabled = 1)
       AND (NOT EXISTS (SELECT 1 FROM newsletter_subscriber_preferences sp WHERE sp.subscriber_id = s.id)
         OR EXISTS (SELECT 1 FROM newsletter_subscriber_preferences sp
           JOIN newsletter_campaign_articles ca ON ca.campaign_id = ? AND ca.category_id = sp.category_id
           WHERE sp.subscriber_id = s.id))`,
    [campaign.language, campaign.campaignType, campaign.campaignType, campaign.campaignType, campaignId]
  );
  return Number(rows[0]?.count ?? 0);
}

async function prepareCampaign(campaignId: number) {
  return dbTransaction(async ({ query, execute }) => {
    const rows = await query<CampaignRow[]>(
      `SELECT id, subject, html_content AS htmlContent, text_content AS textContent,
              status, campaign_type AS campaignType, language, scheduled_at AS scheduledAt,
              recipient_count AS recipientCount
       FROM marketing_campaigns WHERE id = ? LIMIT 1 FOR UPDATE`, [campaignId]
    );
    const campaign = rows[0];
    if (!campaign) return { error: notFound("Newsletter campaign not found") };
    await execute(
      `UPDATE newsletter_deliveries
       SET status = 'failed', attempt_count = 3,
           error_message = 'Worker stopped while delivery was in progress; provider acceptance is unknown and automatic resend was prevented.',
           updated_at = NOW()
       WHERE campaign_id = ? AND status = 'sending' AND updated_at < DATE_SUB(NOW(), INTERVAL 10 MINUTE)`, [campaignId]
    );
    const status = campaign.status;
    const scheduledAndDue = status === "scheduled" && (!campaign.scheduledAt || new Date(campaign.scheduledAt).getTime() <= Date.now());
    if (!(["approved", "sending", "partially_failed"].includes(status) || scheduledAndDue)) {
      return { error: badRequest("Only approved or due campaigns can be sent.") };
    }
    if (status !== "sending") {
      await execute(`UPDATE marketing_campaigns SET status = 'sending', updated_at = NOW() WHERE id = ?`, [campaignId]);
      if (status !== "partially_failed") await execute(
        `INSERT IGNORE INTO newsletter_deliveries (campaign_id, subscriber_id, email_snapshot, status)
         SELECT ?, s.id, s.email, 'queued'
         FROM newsletter_subscribers s
         WHERE s.status = 'active' AND ${newsletterActivationEligibility} AND s.preferred_language = ?
           AND NOT EXISTS (SELECT 1 FROM newsletter_suppressions sup WHERE sup.email_normalized = LOWER(TRIM(s.email)))
           AND (? <> 'daily_digest' OR s.frequency = 'daily')
           AND (? <> 'weekly_report' OR s.frequency = 'weekly')
           AND (? <> 'breaking_alert' OR s.breaking_alerts_enabled = 1)
           AND (
             NOT EXISTS (SELECT 1 FROM newsletter_subscriber_preferences sp WHERE sp.subscriber_id = s.id)
             OR EXISTS (
               SELECT 1 FROM newsletter_subscriber_preferences sp
               INNER JOIN newsletter_campaign_articles ca ON ca.campaign_id = ? AND ca.category_id = sp.category_id
               WHERE sp.subscriber_id = s.id
             )
           )`,
        [campaignId, campaign.language, campaign.campaignType, campaign.campaignType, campaign.campaignType, campaignId]
      );
      const count = await query<{ recipientCount: number }[]>(`SELECT COUNT(*) AS recipientCount FROM newsletter_deliveries WHERE campaign_id = ?`, [campaignId]);
      await execute(`UPDATE marketing_campaigns SET recipient_count = ? WHERE id = ?`, [Number(count[0]?.recipientCount ?? 0), campaignId]);
      campaign.recipientCount = Number(count[0]?.recipientCount ?? 0);
    }
    if (!campaign.recipientCount) return { campaign, noRecipients: true };
    return { campaign };
  });
}

async function claimDeliveryBatch(campaignId: number, batchSize: number) {
  return dbTransaction(async ({ query, execute }) => {
    const rows = await query<DeliveryRow[]>(
      `SELECT d.id, d.campaign_id AS campaignId, d.subscriber_id AS subscriberId,
              d.email_snapshot AS emailSnapshot, s.preferred_language AS preferredLanguage,
              d.status, d.attempt_count AS attemptCount
       FROM newsletter_deliveries d
       INNER JOIN newsletter_subscribers s ON s.id = d.subscriber_id
       WHERE d.campaign_id = ? AND d.attempt_count < 3
         AND (d.status = 'queued' OR (d.status = 'failed' AND d.updated_at <= DATE_SUB(NOW(), INTERVAL 5 MINUTE)))
       ORDER BY d.id ASC LIMIT ${batchSize} FOR UPDATE SKIP LOCKED`, [campaignId]
    );
    for (const row of rows) {
      await execute(`UPDATE newsletter_deliveries SET status = 'sending', attempt_count = attempt_count + 1, error_message = NULL WHERE id = ?`, [row.id]);
      row.attemptCount = Number(row.attemptCount) + 1;
    }
    return rows;
  });
}

async function finalizeCampaign(campaign: CampaignRow): Promise<MarketingCampaignSendResult> {
  const rows = await dbQuery<{ status: string; count: number }[]>(
    `SELECT status, COUNT(*) AS count FROM newsletter_deliveries WHERE campaign_id = ? GROUP BY status`, [campaign.id]
  );
  const retryRows = await dbQuery<{ count: number }[]>(
    `SELECT COUNT(*) AS count FROM newsletter_deliveries WHERE campaign_id = ? AND status = 'failed' AND attempt_count < 3`, [campaign.id]
  );
  const totals = new Map(rows.map((row) => [row.status, Number(row.count)]));
  const acceptedCount = (totals.get("accepted") ?? 0) + (totals.get("delivered") ?? 0);
  const failedCount = totals.get("failed") ?? 0;
  const hasWork = (totals.get("queued") ?? 0) > 0 || (totals.get("sending") ?? 0) > 0 || Number(retryRows[0]?.count ?? 0) > 0;
  let finalStatus: MarketingCampaignSendResult["status"] = "sending";
  if (!hasWork) finalStatus = failedCount > 0 ? (acceptedCount > 0 ? "partially_failed" : "failed") : "sent";
  if (finalStatus !== "sending") {
    await dbExecute(
      `UPDATE marketing_campaigns SET status = ?, sent_count = ?, failed_count = ?,
         sent_at = IF(? = 'sent' OR ? = 'partially_failed', COALESCE(sent_at, NOW()), sent_at), updated_at = NOW()
       WHERE id = ?`,
      [finalStatus, acceptedCount, failedCount, finalStatus, finalStatus, campaign.id]
    );
  } else {
    await dbExecute(`UPDATE marketing_campaigns SET sent_count = ?, failed_count = ?, updated_at = NOW() WHERE id = ?`, [acceptedCount, failedCount, campaign.id]);
  }
  return { id: campaign.id, subject: campaign.subject, status: finalStatus, recipientCount: Number(campaign.recipientCount), acceptedCount, failedCount };
}

export async function sendStoredMarketingCampaign(campaignId: number, batchSize = 10): Promise<
  | { ok: true; data: MarketingCampaignSendResult }
  | { ok: false; error: Response }
> {
  if (!isNewsletterDeliveryEnabled()) {
    return { ok: false, error: forbidden("Newsletter delivery is paused by the deployment safety gate.") };
  }
  const prepared = await prepareCampaign(campaignId);
  if ("error" in prepared && prepared.error) return { ok: false, error: prepared.error };
  const campaign = prepared.campaign;
  if (!campaign) return { ok: false, error: notFound("Newsletter campaign not found") };

  if (prepared.noRecipients) {
    await dbExecute(`UPDATE marketing_campaigns SET status = 'failed', recipient_count = 0, failed_count = 0, updated_at = NOW() WHERE id = ?`, [campaignId]);
    return { ok: false, error: badRequest("No confirmed, eligible subscribers are available for this edition.") };
  }

  const deliveries = await claimDeliveryBatch(campaignId, Math.max(1, Math.min(25, batchSize)));
  const textContent = campaign.textContent?.trim() || htmlToText(campaign.htmlContent);
  for (const delivery of deliveries) {
    try {
      const current = await dbQuery<{ eligible: number }[]>(
        `SELECT (s.status = 'active' AND ${newsletterActivationEligibility} AND s.preferred_language = c.language
          AND (? <> 'daily_digest' OR s.frequency = 'daily')
          AND (? <> 'weekly_report' OR s.frequency = 'weekly')
          AND (? <> 'breaking_alert' OR s.breaking_alerts_enabled = 1)
          AND NOT EXISTS (SELECT 1 FROM newsletter_suppressions sup WHERE sup.email_normalized = LOWER(TRIM(s.email)))
          AND (NOT EXISTS (SELECT 1 FROM newsletter_subscriber_preferences sp WHERE sp.subscriber_id = s.id)
            OR EXISTS (SELECT 1 FROM newsletter_subscriber_preferences sp JOIN newsletter_campaign_articles ca
              ON ca.campaign_id = c.id AND ca.category_id = sp.category_id WHERE sp.subscriber_id = s.id))) AS eligible
         FROM newsletter_subscribers s INNER JOIN marketing_campaigns c ON c.id = ? WHERE s.id = ? LIMIT 1`,
        [campaign.campaignType, campaign.campaignType, campaign.campaignType, campaignId, delivery.subscriberId]
      );
      if (!Number(current[0]?.eligible)) {
        await dbExecute(`UPDATE newsletter_deliveries SET status = 'suppressed', updated_at = NOW() WHERE id = ?`, [delivery.id]);
        continue;
      }
      const footer = appendUnsubscribeFooter(campaign.htmlContent, textContent, {
        id: delivery.subscriberId,
        email: delivery.emailSnapshot,
        preferredLanguage: delivery.preferredLanguage,
      });
      const trackedHtml = appendMarketingCampaignTrackingHtml(footer.html, campaignId, {
        id: delivery.subscriberId,
        email: delivery.emailSnapshot,
      });
      const result = await sendSmtpEmail({
        to: delivery.emailSnapshot,
        subject: campaign.subject,
        html: trackedHtml,
        text: footer.text,
        headers: {
          "List-Unsubscribe": `<${footer.oneClickUnsubscribeUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      });
      if (!result.sent) throw new Error("Email provider is not configured.");
      await dbExecute(
        `UPDATE newsletter_deliveries SET status = 'accepted', provider = ?, provider_message_id = ?, accepted_at = NOW(), updated_at = NOW() WHERE id = ?`,
        [result.provider, result.messageId, delivery.id]
      );
    } catch {
      // Provider exceptions may contain credentials, recipient data, or connection details.
      // Preserve the delivery failure state without persisting external error text.
      await dbExecute(`UPDATE newsletter_deliveries SET status = 'failed', error_message = ?, updated_at = NOW() WHERE id = ?`, ["Email delivery attempt failed; provider details omitted.", delivery.id]);
    }
  }
  return { ok: true, data: await finalizeCampaign(campaign) };
}
