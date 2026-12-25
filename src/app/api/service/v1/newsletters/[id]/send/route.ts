import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";
import { isServiceSideEffectEnabled, serviceNewsletterBatchSize } from "@/lib/auth/service-operations-policy";
import { countEligibleNewsletterRecipients, sendStoredMarketingCampaign } from "@/lib/marketing-campaigns";
import { getNewsletterConfig } from "@/lib/newsletter-config";
import { dbQuery } from "@/lib/db/query";
import { badRequest, notFound, ok, serverError } from "@/lib/http";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "newsletters:send"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  const { id } = await context.params;
  if (!/^\d{1,20}$/.test(id)) return badRequest("Invalid newsletter campaign id.");
  if (!isServiceSideEffectEnabled("newsletter_send")) {
    await logServiceAccountEvent(actor, "newsletter_send_kill_switch_blocked", { entityType: "marketing_campaigns", entityId: Number(id), outcome: "denied" });
    return Response.json({ ok: false, error: { code: "sending_disabled", message: "Service-account newsletter sending is disabled by the independent server-side kill switch." } }, { status: 503 });
  }
  try {
    return await withServiceIdempotency(actor, request, { campaignId: id }, async () => {
      const campaigns = await dbQuery<{ status: string; approvedBy: number | null; approvedAt: Date | string | null }[]>(
        `SELECT status, approved_by AS approvedBy, approved_at AS approvedAt FROM marketing_campaigns WHERE id = ? LIMIT 1`, [id],
      );
      const campaign = campaigns[0];
      if (!campaign) return notFound("Newsletter campaign not found.");
      if (!campaign.approvedBy || !campaign.approvedAt || !["approved", "scheduled", "sending", "partially_failed"].includes(campaign.status)) {
        return badRequest("Only campaigns explicitly approved by an administrator can be sent.");
      }
      const [eligible, config] = await Promise.all([countEligibleNewsletterRecipients(Number(id)), getNewsletterConfig()]);
      if (eligible < 1) return badRequest("No confirmed, eligible subscribers are available for this edition.");
      if (eligible > config.maxRecipientsPerCampaign) return badRequest("Campaign exceeds the configured administrator audience cap.");
      const result = await sendStoredMarketingCampaign(Number(id), serviceNewsletterBatchSize());
      if (!result.ok) return result.error;
      await logServiceAccountEvent(actor, "approved_newsletter_batch_sent", {
        entityType: "marketing_campaigns", entityId: Number(id),
        metadata: { status: result.data.status, recipientCount: result.data.recipientCount, acceptedCount: result.data.acceptedCount, failedCount: result.data.failedCount },
      });
      return ok({ ...result.data, batchLimit: serviceNewsletterBatchSize() });
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Unable to send approved newsletter batch.");
  }
}
