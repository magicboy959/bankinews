import { z } from "zod";
import { dbQuery } from "@/lib/db/query";
import { badRequest, created, notFound, ok, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";
import { generateNewsletterDraft } from "@/lib/newsletter-digests";

const generateSchema = z.object({ locale: z.enum(["ar", "en"]), campaignType: z.enum(["daily_digest", "weekly_report"]) });

export async function POST(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "newsletters:draft"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  try {
    const parsed = generateSchema.safeParse(await request.json());
    if (!parsed.success) return badRequest("Invalid newsletter draft request.", parsed.error.flatten());
    return await withServiceIdempotency(actor, request, parsed.data, async () => {
      const result = await generateNewsletterDraft({ ...parsed.data, createdBy: null });
      await logServiceAccountEvent(actor, "newsletter_draft_generated", { entityType: "marketing_campaigns", entityId: result.campaignId, metadata: { locale: parsed.data.locale, campaignType: parsed.data.campaignType } });
      return created(result);
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Unable to generate newsletter draft.");
  }
}

export async function GET(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "newsletters:read"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !/^\d{1,20}$/.test(id)) return badRequest("A valid campaign id is required.");
  try {
    const rows = await dbQuery<Record<string, unknown>[]>(
      `SELECT id, subject, campaign_type AS campaignType, language, status,
              scheduled_at AS scheduledAt, recipient_count AS recipientCount,
              sent_count AS acceptedCount, failed_count AS failedCount,
              approved_at AS approvedAt, created_at AS createdAt
       FROM marketing_campaigns WHERE id = ? LIMIT 1`, [id],
    );
    if (!rows[0]) return notFound("Newsletter campaign not found.");
    await logServiceAccountEvent(actor, "newsletter_status_read", { entityType: "marketing_campaigns", entityId: Number(id) });
    return ok(rows[0]);
  } catch { return serverError("Unable to read newsletter status."); }
}
