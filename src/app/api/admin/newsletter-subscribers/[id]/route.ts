import { dbExecute, dbQuery, dbTransaction } from "@/lib/db/query";
import { badRequest, forbidden, ok, serverError } from "@/lib/http";
import { requireRole } from "@/lib/auth/guard";
import { createNewsletterToken, hashNewsletterToken, newsletterTokenUrl } from "@/lib/newsletter-security";
import { getNewsletterConfirmationMessage } from "@/lib/email/newsletter-confirmation";
import { sendSmtpEmail } from "@/lib/email/smtp";
import type { Locale } from "@/lib/i18n/config";
import { createHash } from "node:crypto";

const allowedStatuses = new Set(["pending", "active", "unsubscribed"]);

type Params = {
  id: string;
};

export async function PUT(
  request: Request,
  context: { params: Promise<Params> }
) {
  const user = await requireRole("editor");
  if (!user) {
    return forbidden();
  }

  const { id } = await context.params;
  const subscriberId = Number(id);

  if (!Number.isInteger(subscriberId) || subscriberId < 1) {
    return badRequest("Invalid subscriber id");
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      status?: string;
    };

    const status = String(body.status ?? "").trim();
    if (!allowedStatuses.has(status)) {
      return badRequest("Invalid status");
    }

    const subscribers = await dbQuery<{ email: string; status: string; confirmedAt: Date | string | null }[]>(
      `SELECT email, status, confirmed_at AS confirmedAt FROM newsletter_subscribers WHERE id = ? LIMIT 1`, [subscriberId]
    );
    const subscriber = subscribers[0];
    if (!subscriber) return badRequest("Subscriber not found");
    if (status === "active" && (!subscriber.confirmedAt || subscriber.status !== "active")) {
      return badRequest("Subscribers can only become active through the double opt-in confirmation link.");
    }

    if (status === "unsubscribed") {
      await dbTransaction(async ({ execute }) => {
        await execute(`UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = COALESCE(unsubscribed_at, NOW()), suppression_reason = 'admin', updated_at = NOW() WHERE id = ?`, [subscriberId]);
        await execute(`INSERT INTO newsletter_suppressions (email_normalized, reason, source) VALUES (?, 'admin', 'admin_dashboard') ON DUPLICATE KEY UPDATE reason = IF(reason IN ('bounce','complaint'), reason, 'admin'), source = 'admin_dashboard'`, [subscriber.email.trim().toLowerCase()]);
        await execute(`INSERT INTO newsletter_consents (subscriber_id, event_type, source) VALUES (?, 'unsubscribed', 'admin_dashboard')`, [subscriberId]);
      });
    } else {
      await dbExecute(`UPDATE newsletter_subscribers SET status = ?, updated_at = NOW() WHERE id = ?`, [status, subscriberId]);
    }

    return ok({ id: subscriberId, status });
  } catch {
    return serverError("Unable to update subscriber");
  }
}

export async function POST(
  _request: Request,
  context: { params: Promise<Params> }
) {
  const user = await requireRole("administrator");
  if (!user) return forbidden("Administrator access required");
  const { id } = await context.params;
  const subscriberId = Number(id);
  if (!Number.isInteger(subscriberId) || subscriberId < 1) return badRequest("Invalid subscriber id");

  try {
    const rows = await dbQuery<{ email: string; preferredLanguage: Locale; status: string }[]>(
      `SELECT email, preferred_language AS preferredLanguage, status FROM newsletter_subscribers WHERE id = ? LIMIT 1`, [subscriberId]
    );
    const subscriber = rows[0];
    if (!subscriber || subscriber.status !== "pending") return badRequest("Only pending subscriptions can receive a confirmation email.");
    const { token, expiresAt } = createNewsletterToken(subscriberId, "confirm");
    await dbExecute(`UPDATE newsletter_subscribers SET confirmation_token_hash = ?, confirmation_expires_at = ?, updated_at = NOW() WHERE id = ? AND status = 'pending'`, [hashNewsletterToken(token), expiresAt, subscriberId]);
    const url = newsletterTokenUrl("/newsletter/confirm", subscriberId, token);
    const message = getNewsletterConfirmationMessage(subscriber.preferredLanguage, url);
    const sent = await sendSmtpEmail({ to: subscriber.email, ...message });
    if (!sent.sent) return serverError("SMTP is not configured.");
    await dbExecute(`UPDATE newsletter_subscribers SET confirmation_sent_at = NOW() WHERE id = ?`, [subscriberId]);
    return ok({ accepted: true });
  } catch {
    return serverError("Unable to resend newsletter confirmation.");
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<Params> }
) {
  const user = await requireRole("administrator");
  if (!user) return forbidden("Administrator access required.");
  const { id } = await context.params;
  const subscriberId = Number(id);
  if (!Number.isInteger(subscriberId) || subscriberId < 1) return badRequest("Invalid subscriber id.");

  try {
    const deleted = await dbTransaction(async ({ query, execute }) => {
      const rows = await query<{ id: number; email: string; status: string; confirmedAt: Date | string | null; hasDelivery: number | boolean }[]>(
        `SELECT s.id, s.email, s.status, s.confirmed_at AS confirmedAt,
                EXISTS(SELECT 1 FROM newsletter_deliveries d WHERE d.subscriber_id = s.id) AS hasDelivery
         FROM newsletter_subscribers s WHERE s.id = ? LIMIT 1 FOR UPDATE`, [subscriberId]
      );
      const subscriber = rows[0];
      if (!subscriber) throw new Error("SUBSCRIBER_NOT_FOUND");
      if (subscriber.status !== "pending" || subscriber.confirmedAt) throw new Error("ONLY_UNCONFIRMED_PENDING_CAN_BE_DELETED");
      if (subscriber.hasDelivery) throw new Error("SUBSCRIBER_HAS_DELIVERY_HISTORY");

      const emailHash = createHash("sha256").update(subscriber.email.trim().toLowerCase()).digest("hex");
      await execute(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, previous_status, new_status, metadata, created_at)
         VALUES (?, 'admin_deleted_pending_subscription', 'newsletter_subscriber', ?, 'pending', 'deleted', JSON_OBJECT('emailHash', ?, 'reason', 'pending_request_cleanup'), NOW())`,
        [user.id, subscriberId, emailHash]
      );
      await execute(`DELETE FROM newsletter_subscribers WHERE id = ? AND status = 'pending' AND confirmed_at IS NULL`, [subscriberId]);
      return true;
    });
    return ok({ id: subscriberId, deleted });
  } catch (error) {
    if (error instanceof Error && error.message === "SUBSCRIBER_NOT_FOUND") return badRequest("Subscriber not found.");
    if (error instanceof Error && error.message === "ONLY_UNCONFIRMED_PENDING_CAN_BE_DELETED") return badRequest("Only unconfirmed pending requests can be deleted.");
    if (error instanceof Error && error.message === "SUBSCRIBER_HAS_DELIVERY_HISTORY") return badRequest("This subscriber has delivery history and cannot be deleted.");
    return serverError("Unable to delete pending subscription.");
  }
}
