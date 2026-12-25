import { z } from "zod";
import { dbExecute, dbInsert, dbQuery } from "@/lib/db/query";
import { badRequest, forbidden, ok, serverError } from "@/lib/http";
import { requireRole } from "@/lib/auth/guard";
import { generateNewsletterDraft } from "@/lib/newsletter-digests";
import { getNewsletterConfig, parseNewsletterConfig } from "@/lib/newsletter-config";
import { nextZonedTime } from "@/lib/newsletter-schedule";
import { isSmtpConfigured, sendSmtpEmail } from "@/lib/email/smtp";
import { countEligibleNewsletterRecipients, sendStoredMarketingCampaign } from "@/lib/marketing-campaigns";
import { htmlToText } from "@/lib/marketing-campaigns";

const campaignIdSchema = z.object({ campaignId: z.number().int().positive() });
const generateSchema = z.object({ locale: z.enum(["ar", "en"]), campaignType: z.enum(["daily_digest", "weekly_report"]) });

function sanitizeNewsletterHtml(html: string) {
  return html
    .replace(/<\s*(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, "$1=\"#\"")
    .slice(0, 500_000);
}
export async function GET() {
  const user = await requireRole("editor");
  if (!user) return forbidden();
  try {
    const [metrics, growth, campaigns, categories, deliveries, config] = await Promise.all([
      dbQuery<Record<string, number | string | null>[]>(
        `SELECT COUNT(*) AS total,
          SUM(status = 'active' AND confirmed_at IS NOT NULL) AS confirmed,
          SUM(status = 'pending') AS unconfirmed,
          SUM(status = 'unsubscribed') AS unsubscribed,
          SUM(status = 'active' AND preferred_language = 'ar') AS arabic,
          SUM(status = 'active' AND preferred_language = 'en') AS english,
          SUM(created_at >= CURDATE()) AS joinedToday
         FROM newsletter_subscribers`
      ),
      dbQuery<{ day: string; count: number }[]>(
        `SELECT DATE(created_at) AS day, COUNT(*) AS count FROM newsletter_subscribers
         WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY) GROUP BY DATE(created_at) ORDER BY day ASC`
      ),
      dbQuery<Record<string, unknown>[]>(
        `SELECT c.id, c.subject, c.preview_text AS previewText, c.html_content AS htmlContent, c.text_content AS textContent,
                c.campaign_type AS campaignType,
                c.language, c.status, c.scheduled_at AS scheduledAt,
                c.recipient_count AS recipientCount, c.sent_count AS acceptedCount, c.failed_count AS failedCount,
                c.open_count AS openCount, c.click_count AS clickCount, c.approved_at AS approvedAt,
                c.created_at AS createdAt,
                (SELECT COUNT(*) FROM newsletter_campaign_articles ca WHERE ca.campaign_id = c.id) AS storyCount
         FROM marketing_campaigns c ORDER BY c.created_at DESC LIMIT 50`
      ),
      dbQuery<{ id: number; slug: string; nameAr: string; nameEn: string; sortOrder: number; isActive: number }[]>(
        `SELECT id, slug, name_ar AS nameAr, name_en AS nameEn, sort_order AS sortOrder, is_active AS isActive
         FROM newsletter_categories ORDER BY sort_order ASC, id ASC`
      ),
      dbQuery<{ accepted: number; delivered: number; bounced: number; complained: number; failed: number }[]>(
        `SELECT SUM(status = 'accepted') AS accepted, SUM(status = 'delivered') AS delivered,
                SUM(status = 'bounced') AS bounced, SUM(status = 'complained') AS complained,
                SUM(status = 'failed') AS failed FROM newsletter_deliveries`
      ),
      getNewsletterConfig(),
    ]);
    const metricsRow = metrics[0] ?? {};
    return ok({
      metrics: Object.fromEntries(Object.entries(metricsRow).map(([key, value]) => [key, Number(value ?? 0)])),
      growth,
      campaigns,
      categories,
      deliveryStatus: Object.fromEntries(Object.entries(deliveries[0] ?? {}).map(([key, value]) => [key, Number(value ?? 0)])),
      config,
      emailProvider: { name: process.env.EMAIL_PROVIDER?.trim() || "smtp", configured: isSmtpConfigured() },
    });
  } catch (error) {
    console.error("newsletter_admin_dashboard_failed", error instanceof Error ? error.message : "unknown error");
    return serverError("Unable to load newsletter dashboard.");
  }
}

export async function POST(request: Request) {
  const editor = await requireRole("editor");
  if (!editor) return forbidden();
  const body = await request.json().catch(() => null) as { action?: string; data?: unknown } | null;
  const action = body?.action ?? "";

  try {
    if (action === "generate-draft") {
      const parsed = generateSchema.safeParse(body?.data);
      if (!parsed.success) return badRequest("Invalid digest generation request.");
      const result = await generateNewsletterDraft({ ...parsed.data, createdBy: editor.id });
      return ok(result);
    }

    if (action === "create-draft") {
      const parsed = z.object({ campaignType: z.enum(["daily_digest", "weekly_report", "breaking_alert", "financial_education", "industry_brief", "custom"]), language: z.enum(["ar", "en"]), subject: z.string().min(5).max(180), previewText: z.string().max(255).optional(), htmlContent: z.string().min(20).max(500_000), textContent: z.string().max(500_000).optional() }).safeParse(body?.data);
      if (!parsed.success) return badRequest("Invalid newsletter draft.", parsed.error.flatten());
      const safeHtml = sanitizeNewsletterHtml(parsed.data.htmlContent);
      const campaignId = await dbInsert(
        `INSERT INTO marketing_campaigns (subject, preview_text, campaign_type, language, html_content, text_content, audience_filter, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, JSON_OBJECT('audience','confirmed_preferences'), 'draft', ?, NOW(), NOW())`,
        [parsed.data.subject.trim(), parsed.data.previewText?.trim() || null, parsed.data.campaignType, parsed.data.language, safeHtml, parsed.data.textContent?.trim() || htmlToText(safeHtml), editor.id]
      );
      return ok({ campaignId, status: "draft" });
    }

    if (action === "duplicate-campaign") {
      const parsed = campaignIdSchema.safeParse(body?.data);
      if (!parsed.success) return badRequest("Invalid campaign ID.");
      const source = await dbQuery<{ subject: string; previewText: string | null; campaignType: string; language: "ar" | "en"; htmlContent: string; textContent: string | null }[]>(
        `SELECT subject, preview_text AS previewText, campaign_type AS campaignType, language,
                html_content AS htmlContent, text_content AS textContent
         FROM marketing_campaigns WHERE id = ? LIMIT 1`, [parsed.data.campaignId]
      );
      if (!source[0]) return badRequest("Campaign not found.");
      const campaign = source[0];
      const id = await dbInsert(
        `INSERT INTO marketing_campaigns (subject, preview_text, campaign_type, language, html_content, text_content, audience_filter, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, JSON_OBJECT('audience','confirmed_preferences'), 'draft', ?, NOW(), NOW())`,
        [`Copy: ${campaign.subject}`.slice(0, 180), campaign.previewText, campaign.campaignType, campaign.language, campaign.htmlContent, campaign.textContent, editor.id]
      );
      await dbExecute(
        `INSERT INTO newsletter_campaign_articles
         (campaign_id, article_id, article_locale, category_id, headline_snapshot, summary_snapshot, article_url_snapshot, published_at_snapshot, sort_order)
         SELECT ?, article_id, article_locale, category_id, headline_snapshot, summary_snapshot, article_url_snapshot, published_at_snapshot, sort_order
         FROM newsletter_campaign_articles WHERE campaign_id = ?`, [id, parsed.data.campaignId]
      );
      return ok({ campaignId: id, status: "draft" });
    }

    if (action === "update-campaign") {
      const parsed = z.object({ campaignId: z.number().int().positive(), subject: z.string().min(5).max(180), previewText: z.string().max(255), htmlContent: z.string().min(20).max(500_000), textContent: z.string().max(500_000).optional() }).safeParse(body?.data);
      if (!parsed.success) return badRequest("Campaign fields are invalid.", parsed.error.flatten());
      const d = parsed.data;
      const result = await dbQuery<{ status: string }[]>(`SELECT status FROM marketing_campaigns WHERE id = ? LIMIT 1`, [d.campaignId]);
      if (!result[0] || !["draft", "ready_for_review"].includes(result[0].status)) return badRequest("Only drafts awaiting review can be edited.");
      const safeHtml = sanitizeNewsletterHtml(d.htmlContent);
      await dbExecute(
        `UPDATE marketing_campaigns SET subject = ?, preview_text = ?, html_content = ?, text_content = ?, status = 'ready_for_review',
         approved_by = NULL, approved_at = NULL, updated_at = NOW() WHERE id = ?`,
        [d.subject.trim(), d.previewText.trim() || null, safeHtml, d.textContent?.trim() || htmlToText(safeHtml), d.campaignId]
      );
      return ok({ saved: true, status: "ready_for_review" });
    }

    if (action === "approve-campaign") {
      const administrator = await requireRole("administrator");
      if (!administrator) return forbidden("Administrator access required to approve a newsletter.");
      const parsed = z.object({ campaignId: z.number().int().positive(), scheduleAt: z.string().datetime().optional(), confirmLargeSend: z.literal(true).optional() }).safeParse(body?.data);
      if (!parsed.success) return badRequest("Invalid campaign approval request.");
      const campaign = await dbQuery<{ campaignType: string; language: string; status: string }[]>(
        `SELECT campaign_type AS campaignType, language, status FROM marketing_campaigns WHERE id = ? LIMIT 1`, [parsed.data.campaignId]
      );
      if (!campaign[0] || campaign[0].status !== "ready_for_review") return badRequest("Only campaigns ready for review can be approved.");
      const stories = await dbQuery<{ total: number; eligible: number }[]>(
        `SELECT COUNT(*) AS total,
          SUM(a.status = 'published' AND a.deleted_at IS NULL AND a.source_verification_status IN ('editorial_review','official')
            AND a.source_last_verified_at >= DATE_SUB(CURDATE(), INTERVAL 180 DAY)
            AND NOT EXISTS (SELECT 1 FROM ai_drafts d JOIN ai_risk_assessments r ON r.draft_id = d.id
              WHERE d.article_id = a.id AND d.is_current = 1 AND (r.risk_level IN ('high','blocked') OR
                (r.risk_level = 'medium' AND NOT EXISTS (SELECT 1 FROM ai_approvals ap
                  WHERE ap.draft_id = d.id AND ap.version_no = d.version_no AND ap.decision = 'approved'))))
          ) AS eligible
         FROM newsletter_campaign_articles ca LEFT JOIN articles a ON a.id = ca.article_id WHERE ca.campaign_id = ?`, [parsed.data.campaignId]
      );
      if (campaign[0].campaignType !== "custom" && (Number(stories[0]?.total ?? 0) < 5 || Number(stories[0]?.eligible ?? 0) !== Number(stories[0]?.total ?? 0))) {
        return badRequest("A digest needs at least five currently published and verified stories.");
      }
      const config = await getNewsletterConfig();
      const scheduleAt = parsed.data.scheduleAt
        ? new Date(parsed.data.scheduleAt)
        : campaign[0].campaignType === "daily_digest"
          ? nextZonedTime(config.timeZone, config.dailyDeliveryTime)
          : null;
      if (scheduleAt && scheduleAt.getTime() <= Date.now()) return badRequest("Choose a future scheduled time.");
      if (scheduleAt) {
        const recipients = await countEligibleNewsletterRecipients(parsed.data.campaignId);
        if (recipients > config.maxRecipientsPerCampaign) return badRequest("This campaign exceeds the configured recipient limit.");
        if (recipients >= 100 && parsed.data.confirmLargeSend !== true) return badRequest(`This will schedule ${recipients} emails. Confirm the recipient count before approval.`);
      }
      const status = scheduleAt ? "scheduled" : "approved";
      await dbExecute(
        `UPDATE marketing_campaigns SET status = ?, scheduled_at = ?, approved_by = ?, approved_at = NOW(), updated_at = NOW()
         WHERE id = ? AND status = 'ready_for_review'`,
        [status, scheduleAt, administrator.id, parsed.data.campaignId]
      );
      return ok({ approved: true, status });
    }

    if (action === "send-campaign") {
      const administrator = await requireRole("administrator");
      if (!administrator) return forbidden("Administrator access required to send a newsletter.");
      const parsed = z.object({ campaignId: z.number().int().positive(), confirmLargeSend: z.literal(true).optional() }).safeParse(body?.data);
      if (!parsed.success) return badRequest("Invalid send request.");
      const recipients = await countEligibleNewsletterRecipients(parsed.data.campaignId);
      const config = await getNewsletterConfig();
      if (recipients > config.maxRecipientsPerCampaign) return badRequest("This campaign exceeds the configured recipient limit.");
      if (recipients >= 100 && parsed.data.confirmLargeSend !== true) return badRequest(`This will send to ${recipients} people. Confirm the recipient count before sending.`);
      const campaignRows = await dbQuery<{ status: string }[]>(`SELECT status FROM marketing_campaigns WHERE id = ? LIMIT 1`, [parsed.data.campaignId]);
      if (campaignRows[0]?.status === "partially_failed") {
        await dbExecute(`UPDATE newsletter_deliveries SET attempt_count = 0, updated_at = DATE_SUB(NOW(), INTERVAL 6 MINUTE) WHERE campaign_id = ? AND status = 'failed' AND attempt_count >= 3`, [parsed.data.campaignId]);
      }
      const result = await sendStoredMarketingCampaign(parsed.data.campaignId);
      if (!result.ok) return result.error;
      return ok(result.data);
    }

    if (action === "test-campaign") {
      const parsed = campaignIdSchema.safeParse(body?.data);
      if (!parsed.success) return badRequest("Invalid campaign ID.");
      const rows = await dbQuery<{ subject: string; htmlContent: string; textContent: string | null }[]>(
        `SELECT subject, html_content AS htmlContent, text_content AS textContent FROM marketing_campaigns WHERE id = ? LIMIT 1`, [parsed.data.campaignId]
      );
      if (!rows[0]) return badRequest("Campaign not found.");
      const result = await sendSmtpEmail({ to: editor.email, subject: `[TEST] ${rows[0].subject}`, html: rows[0].htmlContent, text: rows[0].textContent || htmlToText(rows[0].htmlContent) });
      if (!result.sent) return serverError("Email provider is not configured.");
      return ok({ accepted: true, to: editor.email, messageId: result.messageId });
    }

    if (action === "cancel-campaign") {
      const administrator = await requireRole("administrator");
      if (!administrator) return forbidden("Administrator access required.");
      const parsed = campaignIdSchema.safeParse(body?.data);
      if (!parsed.success) return badRequest("Invalid campaign ID.");
      await dbExecute(`UPDATE marketing_campaigns SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW() WHERE id = ? AND status IN ('draft','ready_for_review','approved','scheduled')`, [parsed.data.campaignId]);
      return ok({ cancelled: true });
    }

    if (action === "save-category") {
      const administrator = await requireRole("administrator");
      if (!administrator) return forbidden("Administrator access required.");
      const parsed = z.object({ id: z.number().int().positive().optional(), slug: z.string().regex(/^[a-z0-9-]{2,120}$/), nameAr: z.string().min(2).max(200), nameEn: z.string().min(2).max(200), sortOrder: z.number().int().min(0).max(10000), isActive: z.boolean() }).safeParse(body?.data);
      if (!parsed.success) return badRequest("Invalid newsletter category.", parsed.error.flatten());
      const d = parsed.data;
      if (d.id) {
        await dbExecute(`UPDATE newsletter_categories SET slug = ?, name_ar = ?, name_en = ?, sort_order = ?, is_active = ?, updated_at = NOW() WHERE id = ?`, [d.slug, d.nameAr, d.nameEn, d.sortOrder, d.isActive ? 1 : 0, d.id]);
      } else {
        await dbInsert(`INSERT INTO newsletter_categories (slug, name_ar, name_en, sort_order, is_active) VALUES (?, ?, ?, ?, ?)`, [d.slug, d.nameAr, d.nameEn, d.sortOrder, d.isActive ? 1 : 0]);
      }
      return ok({ saved: true });
    }

    if (action === "update-config") {
      const administrator = await requireRole("administrator");
      if (!administrator) return forbidden("Administrator access required.");
      const parsed = z.object({ timeZone: z.string().min(3).max(80), dailyGenerationTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), dailyDeliveryTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), weeklyDay: z.number().int().min(0).max(6), weeklyGenerationTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), automaticGeneration: z.boolean(), automaticSending: z.boolean(), maxRecipientsPerCampaign: z.number().int().min(1).max(100000) }).safeParse(body?.data);
      if (!parsed.success) return badRequest("Invalid newsletter configuration.");
      try { new Intl.DateTimeFormat("en", { timeZone: parsed.data.timeZone }); } catch { return badRequest("Choose a supported time zone."); }
      const config = parseNewsletterConfig(parsed.data);
      await dbExecute(`UPDATE settings SET setting_value = ?, updated_at = NOW() WHERE setting_key = 'newsletter'`, [JSON.stringify(config)]);
      return ok({ config });
    }

    return badRequest("Unknown newsletter action.");
  } catch (error) {
    console.error("newsletter_admin_action_failed", error instanceof Error ? error.message : "unknown error");
    return serverError(error instanceof Error ? error.message : "Newsletter action failed.");
  }
}
