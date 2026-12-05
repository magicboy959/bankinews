import { z } from "zod";
import { dbTransaction } from "@/lib/db/query";
import { badRequest, ok, serverError } from "@/lib/http";
import { verifyNewsletterUnsubscribeToken } from "@/lib/newsletter-unsubscribe";

const schema = z.object({ id: z.coerce.number().int().positive(), token: z.string().length(64).regex(/^[a-f0-9]+$/i) });

async function unsubscribe(id: number, token: string) {
  return dbTransaction(async ({ query, execute }) => {
    const rows = await query<{ id: number; email: string }[]>(
      `SELECT id, email FROM newsletter_subscribers WHERE id = ? LIMIT 1 FOR UPDATE`, [id]
    );
    const subscriber = rows[0];
    if (!subscriber || !verifyNewsletterUnsubscribeToken(id, subscriber.email, token)) return false;

    await execute(
      `UPDATE newsletter_subscribers
       SET status = 'unsubscribed', unsubscribed_at = COALESCE(unsubscribed_at, NOW()),
           suppression_reason = 'unsubscribe', updated_at = NOW()
       WHERE id = ?`, [id]
    );
    await execute(
      `INSERT INTO newsletter_suppressions (email_normalized, reason, source)
       VALUES (?, 'unsubscribe', 'subscriber')
       ON DUPLICATE KEY UPDATE reason = IF(reason IN ('bounce','complaint'), reason, 'unsubscribe'), source = 'subscriber'`,
      [subscriber.email.trim().toLowerCase()]
    );
    await execute(
      `INSERT INTO newsletter_consents (subscriber_id, event_type, source)
       VALUES (?, 'unsubscribed', 'one_click_or_preference_page')`, [id]
    );
    return true;
  });
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const formData = await request.formData().catch(() => null);
  const parsed = schema.safeParse({
    id: url.searchParams.get("id") ?? formData?.get("id"),
    token: url.searchParams.get("token") ?? formData?.get("token"),
  });
  if (!parsed.success) return badRequest("Invalid unsubscribe link.");
  try {
    const success = await unsubscribe(parsed.data.id, parsed.data.token);
    if (!success) return badRequest("This unsubscribe link could not be verified.");
    return ok({ unsubscribed: true });
  } catch {
    return serverError("Unable to process unsubscribe request.");
  }
}
