import { z } from "zod";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";
import { dbQuery, dbTransaction } from "@/lib/db/query";
import { verifyNewsletterToken } from "@/lib/newsletter-security";
import { badRequest, ok, serverError } from "@/lib/http";

const schema = z.object({
  id: z.number().int().positive(),
  token: z.string().min(20).max(300),
  preferredLanguage: z.enum(["ar", "en"]),
  frequency: z.enum(["daily", "weekly"]),
  categoryIds: z.array(z.number().int().positive()).max(10),
  breakingAlertsEnabled: z.boolean(),
});

export async function POST(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "subscribers:manage"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  try {
    const parsed = schema.safeParse(await request.json());
    if (!parsed.success) return badRequest("Invalid signed preference update.");
    const { id, token } = parsed.data;
    if (!verifyNewsletterToken(id, "preferences", token)) return badRequest("Invalid or expired preference link.");
    return await withServiceIdempotency(actor, request, parsed.data, async () => {
      const categoryIds = [...new Set(parsed.data.categoryIds)];
      if (categoryIds.length) {
        const categories = await dbQuery<{ id: number }[]>(
          `SELECT id FROM newsletter_categories WHERE is_active = 1 AND id IN (${categoryIds.map(() => "?").join(",")})`, categoryIds,
        );
        if (categories.length !== categoryIds.length) return badRequest("Choose active newsletter topics.");
      }
      const updated = await dbTransaction(async ({ query, execute }) => {
        const rows = await query<{ id: number }[]>(
          `SELECT id FROM newsletter_subscribers WHERE id = ? AND status = 'active' AND confirmed_at IS NOT NULL LIMIT 1 FOR UPDATE`, [id],
        );
        if (!rows[0]) return false;
        await execute(
          `UPDATE newsletter_subscribers SET preferred_language = ?, frequency = ?, breaking_alerts_enabled = ?,
             category_preferences = ?, updated_at = NOW() WHERE id = ?`,
          [parsed.data.preferredLanguage, parsed.data.frequency, parsed.data.breakingAlertsEnabled ? 1 : 0, JSON.stringify(categoryIds), id],
        );
        await execute(`DELETE FROM newsletter_subscriber_preferences WHERE subscriber_id = ?`, [id]);
        for (const categoryId of categoryIds) {
          await execute(`INSERT INTO newsletter_subscriber_preferences (subscriber_id, category_id) VALUES (?, ?)`, [id, categoryId]);
        }
        await execute(`INSERT INTO newsletter_consents (subscriber_id, event_type, source) VALUES (?, 'preferences_updated', 'service_signed_preference_link')`, [id]);
        return true;
      });
      if (!updated) return badRequest("This subscription is no longer active.");
      await logServiceAccountEvent(actor, "subscriber_preferences_updated", { entityType: "newsletter_subscriber", entityId: id, metadata: { preferredLanguage: parsed.data.preferredLanguage, frequency: parsed.data.frequency } });
      return ok({ saved: true });
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Unable to update signed subscriber preferences.");
  }
}
