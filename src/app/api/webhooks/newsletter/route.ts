import { z } from "zod";
import { dbTransaction } from "@/lib/db/query";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { badRequest, ok, unauthorized, serverError } from "@/lib/http";

const eventSchema = z.object({
  provider: z.string().min(2).max(80),
  providerEventId: z.string().min(1).max(255),
  providerMessageId: z.string().max(255).optional(),
  eventType: z.enum(["accepted", "delivered", "bounce", "complaint", "click", "open", "unsubscribe", "unknown"]),
  email: z.email().max(255).optional(),
});

export async function POST(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get("authorization"), process.env.NEWSLETTER_WEBHOOK_SECRET)) return unauthorized();
  const parsed = eventSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badRequest("Invalid provider event.");
  const event = parsed.data;
  const email = event.email?.trim().toLowerCase() ?? null;
  try {
    const outcome = await dbTransaction(async ({ query, execute }) => {
      const inserted = await execute(
        `INSERT IGNORE INTO newsletter_provider_events
         (provider, provider_event_id, provider_message_id, event_type, email_normalized, payload, processed_at)
         VALUES (?, ?, ?, ?, ?, JSON_OBJECT('source','provider_webhook'), NOW())`,
        [event.provider, event.providerEventId, event.providerMessageId ?? null, event.eventType, email]
      );
      if (inserted.affectedRows !== 1) return "duplicate" as const;
      const delivery = event.providerMessageId ? await query<{ id: number; subscriberId: number }[]>(
        `SELECT id, subscriber_id AS subscriberId FROM newsletter_deliveries
         WHERE provider = ? AND provider_message_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE`, [event.provider, event.providerMessageId]
      ) : [];
      const deliveryId = delivery[0]?.id;
      if (event.eventType === "delivered" && deliveryId) {
        await execute(`UPDATE newsletter_deliveries SET status = 'delivered', delivered_at = NOW(), updated_at = NOW() WHERE id = ?`, [deliveryId]);
      } else if (event.eventType === "bounce" && deliveryId) {
        await execute(`UPDATE newsletter_deliveries SET status = 'bounced', error_message = 'Provider reported a bounce', updated_at = NOW() WHERE id = ?`, [deliveryId]);
      } else if (event.eventType === "complaint" && deliveryId) {
        await execute(`UPDATE newsletter_deliveries SET status = 'complained', error_message = 'Provider reported a complaint', updated_at = NOW() WHERE id = ?`, [deliveryId]);
      }
      if (email && ["bounce", "complaint"].includes(event.eventType)) {
        const reason = event.eventType === "bounce" ? "bounce" : "complaint";
        const subscribers = await query<{ id: number }[]>(`SELECT id FROM newsletter_subscribers WHERE email = ? LIMIT 1 FOR UPDATE`, [email]);
        await execute(
          `INSERT INTO newsletter_suppressions (email_normalized, reason, source) VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE reason = IF(reason = 'complaint' OR VALUES(reason) = 'complaint', 'complaint', 'bounce'), source = VALUES(source)`,
          [email, reason, event.provider]
        );
        if (subscribers[0]) {
          await execute(`UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = NOW(), suppression_reason = ?, updated_at = NOW() WHERE id = ?`, [reason, subscribers[0].id]);
          await execute(`INSERT INTO newsletter_consents (subscriber_id, event_type, source) VALUES (?, 'suppressed', ?)`, [subscribers[0].id, event.provider]);
        }
      }
      return "processed" as const;
    });
    return ok({ processed: outcome === "processed", duplicate: outcome === "duplicate" });
  } catch {
    return serverError("Unable to process provider event.");
  }
}
