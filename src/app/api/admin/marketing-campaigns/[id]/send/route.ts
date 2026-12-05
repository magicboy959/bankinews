import { badRequest, forbidden, ok, serverError } from "@/lib/http";
import { requireRole } from "@/lib/auth/guard";
import { countEligibleNewsletterRecipients, sendStoredMarketingCampaign } from "@/lib/marketing-campaigns";
import { dbExecute, dbQuery } from "@/lib/db/query";
import { getNewsletterConfig } from "@/lib/newsletter-config";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await requireRole("administrator");
  if (!user) {
    return forbidden();
  }

  const { id } = await context.params;
  const campaignId = Number(id);

  if (!Number.isInteger(campaignId) || campaignId < 1) {
    return badRequest("Invalid campaign id");
  }

  try {
    const body = await _request.json().catch(() => ({})) as { confirmLargeSend?: unknown };
    const campaigns = await dbQuery<{ status: string }[]>(`SELECT status FROM marketing_campaigns WHERE id = ? LIMIT 1`, [campaignId]);
    if (!campaigns[0] || !["approved", "scheduled", "sending", "partially_failed"].includes(campaigns[0].status)) {
      return badRequest("Approve the campaign in Admin → Newsletters before sending.");
    }
    const recipients = await countEligibleNewsletterRecipients(campaignId);
    const config = await getNewsletterConfig();
    if (recipients > config.maxRecipientsPerCampaign) return badRequest("Campaign exceeds the configured recipient limit.");
    if (recipients >= 100 && body.confirmLargeSend !== true) return badRequest(`This will send to ${recipients} subscribers. Confirm the recipient count first.`);
    if (campaigns[0].status === "partially_failed") {
      await dbExecute(`UPDATE newsletter_deliveries SET attempt_count = 0, updated_at = DATE_SUB(NOW(), INTERVAL 6 MINUTE) WHERE campaign_id = ? AND status = 'failed' AND attempt_count >= 3`, [campaignId]);
    }
    const result = await sendStoredMarketingCampaign(campaignId);
    if (!result.ok) {
      return result.error;
    }

    return ok(result.data);
  } catch {
    return serverError("Unable to send campaign");
  }
}
