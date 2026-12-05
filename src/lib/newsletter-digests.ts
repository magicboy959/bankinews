import { createHash } from "node:crypto";
import { z } from "zod";
import { dbInsert, dbQuery, dbTransaction } from "@/lib/db/query";
import { checkBudget, recordUsage } from "@/lib/ai/budget";
import { getAiSettings } from "@/lib/ai/config";
import { chat, extractJson } from "@/lib/ai/openai";
import { UNTRUSTED_DATA_GUARD } from "@/lib/ai/prompts";
import type { Locale } from "@/lib/i18n/config";

const storySchema = z.object({
  articleId: z.number().int().positive(),
  summary: z.string().min(40).max(700),
  categorySlug: z.string().min(2).max(120),
});

const issueSchema = z.object({
  subject: z.string().min(5).max(180),
  previewText: z.string().min(10).max(240),
  intro: z.string().min(20).max(600),
  stories: z.array(storySchema).min(5).max(10),
});

type Candidate = {
  id: number;
  slug: string;
  title: string;
  summary: string;
  publishedAt: Date | string | null;
  isBreaking: number;
  categorySlugs: string | null;
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

function baseUrl() {
  return (process.env.NEWSLETTER_BASE_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://www.bankinews.com").replace(/\/$/, "");
}

export async function generateNewsletterDraft(input: { locale: Locale; campaignType: "daily_digest" | "weekly_report"; createdBy: number | null; editionDate?: string }) {
  const settings = await getAiSettings();
  const budget = await checkBudget(settings);
  if (!budget.ok) throw new Error(budget.reason ?? "AI budget limit reached");

  const dateWindow = input.campaignType === "daily_digest" ? 7 : 14;
  const candidates = await dbQuery<Candidate[]>(
    `SELECT a.id, a.slug, t.title, t.summary, a.published_at AS publishedAt,
            a.is_breaking AS isBreaking, GROUP_CONCAT(DISTINCT c.slug ORDER BY c.slug SEPARATOR ',') AS categorySlugs
     FROM articles a
     INNER JOIN article_translations t ON t.article_id = a.id AND t.locale = ?
     LEFT JOIN article_categories ac ON ac.article_id = a.id
     LEFT JOIN categories c ON c.id = ac.category_id AND c.deleted_at IS NULL
     WHERE a.status = 'published' AND a.deleted_at IS NULL
       AND a.published_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
       AND a.source_verification_status IN ('editorial_review','official')
       AND a.source_last_verified_at >= DATE_SUB(CURDATE(), INTERVAL 180 DAY)
       AND a.is_sponsored = 0 AND a.is_opinion = 0 AND a.is_press_release = 0
       AND a.article_type <> 'job_listing'
       AND NOT EXISTS (
         SELECT 1 FROM ai_drafts d
         INNER JOIN ai_risk_assessments r ON r.draft_id = d.id
         WHERE d.article_id = a.id AND d.is_current = 1
           AND (r.risk_level IN ('high','blocked') OR
             (r.risk_level = 'medium' AND NOT EXISTS (
               SELECT 1 FROM ai_approvals ap
               WHERE ap.draft_id = d.id AND ap.version_no = d.version_no AND ap.decision = 'approved'
             )))
       )
       AND NOT EXISTS (
         SELECT 1 FROM newsletter_campaign_articles nca
         INNER JOIN marketing_campaigns mc ON mc.id = nca.campaign_id
         WHERE nca.article_id = a.id AND mc.campaign_type = ?
           AND mc.language = ? AND mc.status IN ('ready_for_review','approved','scheduled','sending','sent')
           AND mc.created_at >= DATE_SUB(NOW(), INTERVAL 2 DAY)
       )
     GROUP BY a.id, a.slug, t.title, t.summary, a.published_at, a.is_breaking
     ORDER BY a.is_breaking DESC, a.published_at DESC, a.id DESC LIMIT 40`,
    [input.locale, dateWindow, input.campaignType, input.locale]
  );
  if (candidates.length < 5) throw new Error(`Only ${candidates.length} verified recent articles are eligible; at least five are required.`);

  const localeName = input.locale === "ar" ? "Arabic" : "English";
  const outputGuide = input.locale === "ar"
    ? "Write concise, clear Modern Standard Arabic. Keep banking terms accurate."
    : "Write concise, clear English. Keep banking terms accurate.";
  const model = settings.draftingModel;
  const runId = await dbInsert(
    `INSERT INTO ai_agent_runs (job_id, story_id, agent_name, action, model, status, detail)
     VALUES (NULL, NULL, 'newsletter-editor', ?, ?, 'running', JSON_OBJECT('campaignType', ?, 'locale', ?))`,
    [`generate_${input.campaignType}`, model, input.campaignType, input.locale]
  );
  let result;
  try {
    result = await chat({
      model,
      maxTokens: 2600,
      temperature: 0.2,
      messages: [
      { role: "system", content: `You are the Banki Daily newsletter editor. Use only the supplied published article records. Never invent facts, dates, quotes, numbers, links, headlines, or article IDs. Select 5 to 10 distinct, recent and important stories, prioritizing breaking banking updates, recency and variety. Use each published headline unchanged. Each summary must be an original short digest summary, not copied article text. Return exactly one JSON object with subject, previewText, intro, and stories. Each story must include articleId, summary, and categorySlug. Categories must be chosen from the supplied allowed list. ${outputGuide} ${UNTRUSTED_DATA_GUARD}` },
      { role: "user", content: `Edition: ${input.campaignType}\nLocale: ${localeName}\nToday: ${input.editionDate ?? new Date().toISOString().slice(0, 10)}\nAllowed categories: ${(await dbQuery<{ slug: string }[]>(`SELECT slug FROM newsletter_categories WHERE is_active = 1 ORDER BY sort_order ASC`)).map((row) => row.slug).join(", ")}\nReturn an array of articleId, summary, and categorySlug only; the display headline will use the verified published headline unchanged.\n<source_data>${JSON.stringify(candidates.map((article) => ({ articleId: article.id, title: article.title, summary: article.summary, publishedAt: article.publishedAt, breaking: Boolean(article.isBreaking), sourceCategories: article.categorySlugs?.split(",") ?? [] }))).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")}</source_data>` },
      ],
    });
    await dbQuery(`UPDATE ai_agent_runs SET status = 'succeeded', detail = JSON_OBJECT('campaignType', ?, 'locale', ?, 'model', ?, 'inputTokens', ?, 'outputTokens', ?) WHERE id = ?`, [input.campaignType, input.locale, result.model, result.inputTokens, result.outputTokens, runId]);
  } catch (error) {
    await dbQuery(`UPDATE ai_agent_runs SET status = 'failed', detail = JSON_OBJECT('campaignType', ?, 'locale', ?, 'error', ?) WHERE id = ?`, [input.campaignType, input.locale, error instanceof Error ? error.message.slice(0, 500) : "Unknown AI error", runId]);
    throw error;
  }
  await recordUsage({ agentName: "newsletter-editor", task: `generate_${input.campaignType}_${input.locale}`, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens });
  const parsed = issueSchema.safeParse(extractJson<unknown>(result.content));
  if (!parsed.success) throw new Error("Newsletter editor returned content that did not pass validation.");

  const allowed = new Map(candidates.map((article) => [Number(article.id), article]));
  const uniqueIds = new Set<number>();
  const stories = parsed.data.stories.filter((story) => {
    if (!allowed.has(story.articleId) || uniqueIds.has(story.articleId)) return false;
    uniqueIds.add(story.articleId);
    return true;
  });
  if (stories.length < 5) throw new Error("Newsletter draft contained fewer than five valid, unique article references.");
  if (stories.length !== parsed.data.stories.length) throw new Error("Newsletter draft referenced duplicate or ineligible articles; regenerate the draft.");

  const categoryRows = await dbQuery<{ id: number; slug: string }[]>(`SELECT id, slug FROM newsletter_categories WHERE is_active = 1`);
  const categoryMap = new Map(categoryRows.map((row) => [row.slug, Number(row.id)]));
  const invalidCategories = stories.filter((story) => !categoryMap.has(story.categorySlug));
  if (invalidCategories.length) throw new Error("Newsletter draft used a category that is not active; regenerate the draft.");
  const htmlStories = stories.map((story, index) => {
    const article = allowed.get(story.articleId)!;
    const href = `${baseUrl()}/${input.locale}/news/${encodeURIComponent(article.slug)}`;
    const published = article.publishedAt ? new Date(article.publishedAt).toLocaleDateString(input.locale === "ar" ? "ar" : "en") : "";
    return `<tr><td style="padding:18px 0;border-bottom:1px solid #e2e8f0"><p style="margin:0 0 6px;color:#64748b;font-size:12px">${index + 1} · ${escapeHtml(story.categorySlug)}${published ? ` · ${escapeHtml(published)}` : ""}</p><h2 style="margin:0 0 8px;font-size:20px;line-height:1.5"><a href="${href}" style="color:#0A2342;text-decoration:none">${escapeHtml(article.title)}</a></h2><p style="margin:0 0 12px;line-height:1.8;color:#334155">${escapeHtml(story.summary)}</p><a href="${href}" style="color:#0e7490;font-weight:bold">${input.locale === "ar" ? "اقرأ المزيد ←" : "Read more →"}</a></td></tr>`;
  }).join("");
  const dir = input.locale === "ar" ? "rtl" : "ltr";
  const htmlContent = `<div dir="${dir}" lang="${input.locale}" style="font-family:Arial,Tahoma,sans-serif;line-height:1.8;color:#0f172a;max-width:680px;margin:auto"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr><td style="background:#0A2342;color:#fff;padding:22px"><p style="margin:0;font-size:12px;letter-spacing:2px">BANKI NEWS</p><h1 style="margin:8px 0 0;font-size:28px">${input.locale === "ar" ? "الخلاصة المصرفية" : "Banki Daily"}</h1></td></tr><tr><td style="padding:20px 22px"><p style="font-size:17px">${escapeHtml(parsed.data.intro)}</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse">${htmlStories}</table><p style="margin-top:24px;color:#64748b;font-size:12px">${input.locale === "ar" ? "الخلاصة المصرفية — أهم الأخبار والتحديثات المصرفية والاقتصادية في مكان واحد." : "Banki Daily — Banking & Financial Briefing."}</p></td></tr></table></div>`;
  const textContent = [parsed.data.intro, ...stories.map((story) => {
    const article = allowed.get(story.articleId)!;
    return `${article.title}\n${story.summary}\n${baseUrl()}/${input.locale}/news/${article.slug}`;
  })].join("\n\n");
  const editionDate = input.editionDate && /^\d{4}-\d{2}-\d{2}$/.test(input.editionDate) ? input.editionDate : new Date().toISOString().slice(0, 10);
  const idempotencyKey = createHash("sha256").update(`${input.campaignType}:${input.locale}:${editionDate}`).digest("hex");

  const campaignId = await dbTransaction(async ({ query, execute }) => {
    const existing = await query<{ id: number }[]>(`SELECT id FROM marketing_campaigns WHERE idempotency_key = ? LIMIT 1 FOR UPDATE`, [idempotencyKey]);
    if (existing[0]) throw new Error("A newsletter draft for this edition already exists.");
    const insert = await execute(
      `INSERT INTO marketing_campaigns
       (subject, preview_text, campaign_type, language, html_content, text_content, audience_filter,
        status, created_by, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, JSON_OBJECT('audience','confirmed_preferences'), 'ready_for_review', ?, ?, NOW(), NOW())`,
      [parsed.data.subject, parsed.data.previewText, input.campaignType, input.locale, htmlContent, textContent, input.createdBy, idempotencyKey]
    );
    for (const [index, story] of stories.entries()) {
      const article = allowed.get(story.articleId)!;
      await execute(
        `INSERT INTO newsletter_campaign_articles
         (campaign_id, article_id, article_locale, category_id, headline_snapshot, summary_snapshot, article_url_snapshot, published_at_snapshot, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [insert.insertId, story.articleId, input.locale, categoryMap.get(story.categorySlug) ?? null,
          article.title, story.summary, `${baseUrl()}/${input.locale}/news/${article.slug}`, article.publishedAt, index + 1]
      );
    }
    return Number(insert.insertId);
  });

  return { campaignId, subject: parsed.data.subject, previewText: parsed.data.previewText, locale: input.locale, storyCount: stories.length, status: "ready_for_review" as const };
}
