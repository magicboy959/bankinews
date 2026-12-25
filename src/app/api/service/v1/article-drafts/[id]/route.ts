import { z } from "zod";
import { dbQuery, dbTransaction } from "@/lib/db/query";
import { articleCreateSchema } from "@/lib/validation/schemas";
import { badRequest, notFound, ok, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse } from "@/lib/auth/service-account";
import { slugify } from "@/lib/utils";

const articleDraftSchema = articleCreateSchema.omit({
  status: true,
  sourceVerificationStatus: true,
  sourceLastVerifiedAt: true,
  publishAt: true,
  expiresAt: true,
}).extend({
  seoTitle: z.string().trim().max(255).optional().nullable(),
  seoDescription: z.string().trim().max(320).optional().nullable(),
});

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  let actor;
  try {
    actor = await authorizeServiceRequest(request, "articles:edit");
  } catch (error) {
    return serviceAuthErrorResponse(error);
  }
  const { id } = await context.params;
  if (!/^\d{1,20}$/.test(id)) return badRequest("Invalid article ID.");
  try {
    const body = await request.json();
    const parsed = articleDraftSchema.safeParse(body);
    if (!parsed.success) return badRequest("Invalid article draft.", parsed.error.flatten());
    const payload = parsed.data;
    const current = await dbQuery<{ status: string }[]>(`SELECT status FROM articles WHERE id = ? AND deleted_at IS NULL LIMIT 1`, [id]);
    if (!current[0]) return notFound("Article not found.");
    if (current[0].status !== "draft") return badRequest("Only draft articles can be edited by this service account.");
    const slug = payload.slug?.trim() || slugify(payload.title);
    const conflicts = await dbQuery<{ id: number }[]>(`SELECT id FROM articles WHERE slug = ? AND id <> ? AND deleted_at IS NULL LIMIT 1`, [slug, id]);
    if (conflicts[0]) return badRequest("The slug is already in use.");
    if (payload.categoryId) {
      const categories = await dbQuery<{ id: number }[]>(`SELECT id FROM categories WHERE id = ? AND deleted_at IS NULL LIMIT 1`, [payload.categoryId]);
      if (!categories[0]) return badRequest("Selected category no longer exists.");
    }
    if (payload.relatedBankId) {
      const banks = await dbQuery<{ id: number }[]>(`SELECT id FROM banks WHERE id = ? AND deleted_at IS NULL LIMIT 1`, [payload.relatedBankId]);
      if (!banks[0]) return badRequest("Selected bank no longer exists.");
    }
    await dbTransaction(async ({ execute }) => {
      await execute(
        `UPDATE articles SET slug = ?, article_type = ?, featured_image_url = ?, video_url = ?,
             source_url = ?, source_attribution = ?, related_bank_id = ?, is_breaking = ?,
             is_featured = ?, is_sponsored = ?, is_opinion = ?, is_press_release = ?,
             updated_by = NULL, updated_at = NOW()
         WHERE id = ? AND status = 'draft' AND deleted_at IS NULL`,
        [slug, payload.articleType, payload.featuredImageUrl ?? null, payload.videoUrl ?? null,
          payload.sourceUrl ?? null, payload.sourceAttribution ?? null, payload.relatedBankId ?? null,
          payload.isBreaking ? 1 : 0, payload.isFeatured ? 1 : 0, payload.isSponsored ? 1 : 0,
          payload.isOpinion ? 1 : 0, payload.isPressRelease ? 1 : 0, id],
      );
      await execute(
        `INSERT INTO article_translations
           (article_id, locale, title, summary, content_html, seo_title, seo_description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
         ON DUPLICATE KEY UPDATE title = VALUES(title), summary = VALUES(summary),
           content_html = VALUES(content_html), seo_title = VALUES(seo_title),
           seo_description = VALUES(seo_description), updated_at = NOW()`,
        [id, payload.locale, payload.title, payload.summary, payload.contentHtml,
          payload.seoTitle ?? null, payload.seoDescription ?? null],
      );
      await execute(`DELETE FROM article_categories WHERE article_id = ?`, [id]);
      if (payload.categoryId) await execute(`INSERT INTO article_categories (article_id, category_id) VALUES (?, ?)`, [id, payload.categoryId]);
    });
    await logServiceAccountEvent(actor, "article_draft_updated", { entityType: "articles", entityId: Number(id), metadata: { locale: payload.locale } });
    return ok({ articleId: Number(id), status: "draft" });
  } catch {
    return serverError("Unable to update article draft.");
  }
}
