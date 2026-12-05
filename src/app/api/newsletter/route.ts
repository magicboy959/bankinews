import { dbExecute, dbInsert, dbQuery } from "@/lib/db/query";
import { badRequest, created, ok, serverError, tooManyRequests } from "@/lib/http";
import type { Locale } from "@/lib/i18n/config";
import { newsletterSchema } from "@/lib/validation/schemas";
import { sendSmtpEmail } from "@/lib/email/smtp";
import { getNewsletterConfirmationMessage } from "@/lib/email/newsletter-confirmation";
import { createNewsletterToken, hashNewsletterRequestKey, hashNewsletterToken, newsletterTokenUrl } from "@/lib/newsletter-security";

type SubscriberRow = { id: number; status: "pending" | "active" | "unsubscribed" };

async function consumeRequestLimit(request: Request) {
  const requestKey = hashNewsletterRequestKey(request);
  await dbExecute(
    `INSERT INTO newsletter_request_limits (request_key, window_started_at, request_count)
     VALUES (?, NOW(), 1)
     ON DUPLICATE KEY UPDATE
       request_count = IF(window_started_at < DATE_SUB(NOW(), INTERVAL 1 HOUR), 1, request_count + 1),
       window_started_at = IF(window_started_at < DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(), window_started_at)`,
    [requestKey]
  );
  const rows = await dbQuery<{ requestCount: number }[]>(
    `SELECT request_count AS requestCount FROM newsletter_request_limits WHERE request_key = ? LIMIT 1`,
    [requestKey]
  );
  return Number(rows[0]?.requestCount ?? 0) <= 5;
}

export async function GET(request: Request) {
  const locale = new URL(request.url).searchParams.get("locale") === "en" ? "en" : "ar";
  try {
    const categories = await dbQuery<{ id: number; slug: string; name: string }[]>(
      `SELECT id, slug, name_${locale} AS name FROM newsletter_categories
       WHERE is_active = 1 ORDER BY sort_order ASC, id ASC`
    );
    return ok({ categories });
  } catch {
    return serverError("Newsletter options are temporarily unavailable");
  }
}

export async function POST(request: Request) {
  try {
    if (!(await consumeRequestLimit(request))) return tooManyRequests("Please wait before trying again.");
    const body = await request.json();
    const parsed = newsletterSchema.safeParse(body);
    if (!parsed.success) return badRequest("Invalid subscription payload", parsed.error.flatten());

    const email = parsed.data.email.trim().toLowerCase();
    const categoryIds = [...new Set(parsed.data.categoryIds)];
    if (categoryIds.length) {
      const categories = await dbQuery<{ id: number }[]>(
        `SELECT id FROM newsletter_categories WHERE is_active = 1 AND id IN (${categoryIds.map(() => "?").join(",")})`,
        categoryIds
      );
      if (categories.length !== categoryIds.length) return badRequest("Choose active newsletter topics.");
    }

    const suppression = await dbQuery<{ email: string }[]>(
      `SELECT email_normalized AS email FROM newsletter_suppressions WHERE email_normalized = ? LIMIT 1`,
      [email]
    );
    if (suppression.length) return created({ status: "confirmation_required" });

    const existing = await dbQuery<SubscriberRow[]>(
      `SELECT id, status FROM newsletter_subscribers WHERE email = ? LIMIT 1`,
      [email]
    );
    if (existing[0]?.status === "active" || existing[0]?.status === "unsubscribed") {
      // Avoid exposing whether an address is already subscribed or opted out.
      return created({ status: "confirmation_required" });
    }

    const subscriberId = existing[0]
      ? Number(existing[0].id)
      : await dbInsert(
          `INSERT INTO newsletter_subscribers
           (name, email, preferred_language, frequency, breaking_alerts_enabled, subscription_source,
            category_preferences, consent_at, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'website', JSON_ARRAY(), NOW(), 'pending', NOW(), NOW())`,
          [parsed.data.name?.trim() || null, email, parsed.data.preferredLanguage, parsed.data.frequency, parsed.data.breakingAlertsEnabled ? 1 : 0]
        );

    await dbExecute(
      `UPDATE newsletter_subscribers
       SET name = ?, preferred_language = ?, frequency = ?, breaking_alerts_enabled = ?,
           category_preferences = ?, consent_at = NOW(), double_opt_in_token = NULL, updated_at = NOW()
       WHERE id = ? AND status = 'pending'`,
      [parsed.data.name?.trim() || null, parsed.data.preferredLanguage, parsed.data.frequency,
        parsed.data.breakingAlertsEnabled ? 1 : 0, JSON.stringify(categoryIds), subscriberId]
    );
    await dbExecute(`DELETE FROM newsletter_subscriber_preferences WHERE subscriber_id = ?`, [subscriberId]);
    for (const categoryId of categoryIds) {
      await dbExecute(`INSERT INTO newsletter_subscriber_preferences (subscriber_id, category_id) VALUES (?, ?)`, [subscriberId, categoryId]);
    }

    const { token, expiresAt } = createNewsletterToken(subscriberId, "confirm");
    await dbExecute(
      `UPDATE newsletter_subscribers
       SET confirmation_token_hash = ?, confirmation_expires_at = ?, confirmation_sent_at = NULL, updated_at = NOW()
       WHERE id = ? AND status = 'pending'`,
      [hashNewsletterToken(token), expiresAt, subscriberId]
    );
    await dbExecute(
      `INSERT INTO newsletter_consents (subscriber_id, event_type, source, consent_text_version, ip_hash)
       VALUES (?, 'requested', 'website', 'newsletter-consent-v1', ?)`,
      [subscriberId, hashNewsletterRequestKey(request)]
    );

    const locale: Locale = parsed.data.preferredLanguage;
    const url = newsletterTokenUrl("/newsletter/confirm", subscriberId, token);
    const message = getNewsletterConfirmationMessage(locale, url);
    try {
      const result = await sendSmtpEmail({ to: email, ...message });
      if (result.sent) {
        await dbExecute(`UPDATE newsletter_subscribers SET confirmation_sent_at = NOW() WHERE id = ?`, [subscriberId]);
      }
    } catch (error) {
      console.error("newsletter_confirmation_delivery_failed", error instanceof Error ? error.message : "unknown error");
    }

    return created({ status: "confirmation_required" });
  } catch (error) {
    console.error("newsletter_subscription_failed", error instanceof Error ? error.message : "unknown error");
    return serverError("Unable to process newsletter subscription");
  }
}
