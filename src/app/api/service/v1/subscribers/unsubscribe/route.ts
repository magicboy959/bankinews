import { z } from "zod";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";
import { dbTransaction } from "@/lib/db/query";
import { verifyNewsletterUnsubscribeToken } from "@/lib/newsletter-unsubscribe";
import { badRequest, ok, serverError } from "@/lib/http";

const schema = z.object({ id: z.number().int().positive(), token: z.string().length(64).regex(/^[a-f0-9]+$/i) });

export async function POST(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "subscribers:manage"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  try {
    const parsed = schema.safeParse(await request.json());
    if (!parsed.success) return badRequest("Invalid signed unsubscribe request.");
    return await withServiceIdempotency(actor, request, parsed.data, async () => {
      const completed = await dbTransaction(async ({ query, execute }) => {
        const rows = await query<{ email: string }[]>(`SELECT email FROM newsletter_subscribers WHERE id = ? LIMIT 1 FOR UPDATE`, [parsed.data.id]);
        const subscriber = rows[0];
        if (!subscriber || !verifyNewsletterUnsubscribeToken(parsed.data.id, subscriber.email, parsed.data.token)) return false;
        await execute(
          `UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = COALESCE(unsubscribed_at, NOW()),
             suppression_reason = 'unsubscribe', updated_at = NOW() WHERE id = ?`, [parsed.data.id],
        );
        await execute(
          `INSERT INTO newsletter_suppressions (email_normalized, reason, source)
           VALUES (?, 'unsubscribe', 'service_signed_unsubscribe')
           ON DUPLICATE KEY UPDATE reason = IF(reason IN ('bounce','complaint'), reason, 'unsubscribe'), source = 'service_signed_unsubscribe'`,
          [subscriber.email.trim().toLowerCase()],
        );
        await execute(`INSERT INTO newsletter_consents (subscriber_id, event_type, source) VALUES (?, 'unsubscribed', 'service_signed_unsubscribe')`, [parsed.data.id]);
        return true;
      });
      if (!completed) return badRequest("This unsubscribe link could not be verified.");
      await logServiceAccountEvent(actor, "subscriber_unsubscribed", { entityType: "newsletter_subscriber", entityId: parsed.data.id });
      return ok({ unsubscribed: true });
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Unable to process signed unsubscribe request.");
  }
}
