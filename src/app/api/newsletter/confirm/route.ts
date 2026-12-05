import { z } from "zod";
import { badRequest, ok, serverError } from "@/lib/http";
import { dbTransaction } from "@/lib/db/query";
import { matchesNewsletterTokenHash, verifyNewsletterToken } from "@/lib/newsletter-security";

const confirmSchema = z.object({ id: z.number().int().positive(), token: z.string().min(20).max(300) });

export async function POST(request: Request) {
  const parsed = confirmSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badRequest("Invalid confirmation link.");
  const { id, token } = parsed.data;
  if (!verifyNewsletterToken(id, "confirm", token)) return badRequest("This confirmation link is invalid or expired.");

  try {
    const confirmed = await dbTransaction(async ({ query, execute }) => {
      const rows = await query<{ id: number; email: string; status: string; confirmationTokenHash: string | null }[]>(
        `SELECT id, email, status, confirmation_token_hash AS confirmationTokenHash
         FROM newsletter_subscribers WHERE id = ? LIMIT 1 FOR UPDATE`, [id]
      );
      const subscriber = rows[0];
      if (!subscriber || subscriber.status !== "pending" || !matchesNewsletterTokenHash(token, subscriber.confirmationTokenHash)) return false;

      const result = await execute(
        `UPDATE newsletter_subscribers
         SET status = 'active', confirmed_at = NOW(), subscribed_at = NOW(),
             confirmation_token_hash = NULL, confirmation_expires_at = NULL, updated_at = NOW()
         WHERE id = ? AND status = 'pending' AND confirmation_expires_at > NOW()`, [id]
      );
      if (result.affectedRows !== 1) return false;
      await execute(
        `INSERT INTO newsletter_consents (subscriber_id, event_type, source)
         VALUES (?, 'confirmed', 'email_confirmation')`, [id]
      );
      return true;
    });
    if (!confirmed) return badRequest("This confirmation link is invalid, expired, or already used.");
    return ok({ confirmed: true });
  } catch {
    return serverError("Unable to confirm this subscription right now.");
  }
}
