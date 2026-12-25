import { z } from "zod";
import { dbQuery, dbTransaction } from "@/lib/db/query";
import { articleCreateSchema } from "@/lib/validation/schemas";
import { badRequest, created, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";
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

export async function POST(request: Request) {
  let actor;
  try {
    actor = await authorizeServiceRequest(request, "articles:create");
  } catch (error) {
    return serviceAuthErrorResponse(error);
  }
  try {
    const body = await request.json();
    const parsed = articleDraftSchema.safeParse(body);
    if (!parsed.success) return badRequest("Invalid article draft.", parsed.error.flatten());
    const payload = parsed.data;
    return await withServiceIdempotency(actor, request, payload, async () => {
      if (payload.categoryId) {
        const categories = await dbQuery<{ id: number }[]>(`SELECT id FROM categories WHERE id = ? AND deleted_at IS NULL LIMIT 1`, [payload.categoryId]);
        if (!categories[0]) return badRequest("Selected category no longer exists.");
      }
      if (payload.relatedBankId) {
        const banks = await dbQuery<{ id: number }[]>(`SELECT id FROM banks WHERE id = ? AND deleted_at IS NULL LIMIT 1`, [payload.relatedBankId]);
        if (!banks[0]) return badRequest("Selected bank no longer exists.");
      }

      const baseSlug = payload.slug?.trim() || slugify(payload.title);
      const collisions = await dbQuery<{ id: number }[]>(`SELECT id FROM articles WHERE slug = ? LIMIT 1`, [baseSlug]);
      const slug = collisions[0] ? `${baseSlug.slice(0, 170)}-${Date.now()}` : baseSlug;
      const articleId = await dbTransaction(async ({ execute }) => {
        const result = await execute(
          `INSERT INTO articles
             (slug, status, article_type, featured_image_url, video_url, source_url, source_attribution,
              source_verification_status, source_last_verified_at, related_bank_id, author_id,
              reading_time_minutes, is_breaking, is_featured, is_sponsored, is_opinion,
              is_press_release, publish_at, expires_at, published_at, created_by, created_at, updated_at)
           VALUES (?, 'draft', ?, ?, ?, ?, ?, 'unverified', NULL, ?, NULL, 1, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NOW(), NOW())`,
          [slug, payload.articleType, payload.featuredImageUrl ?? null, payload.videoUrl ?? null,
            payload.sourceUrl ?? null, payload.sourceAttribution ?? null, payload.relatedBankId ?? null,
            payload.isBreaking ? 1 : 0, payload.isFeatured ? 1 : 0, payload.isSponsored ? 1 : 0,
            payload.isOpinion ? 1 : 0, payload.isPressRelease ? 1 : 0],
        );
        await execute(
          `INSERT INTO article_translations
             (article_id, locale, title, summary, content_html, seo_title, seo_description, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
          [result.insertId, payload.locale, payload.title, payload.summary, payload.contentHtml,
            payload.seoTitle ?? null, payload.seoDescription ?? null],
        );
        if (payload.categoryId) await execute(`INSERT INTO article_categories (article_id, category_id) VALUES (?, ?)`, [result.insertId, payload.categoryId]);
        return Number(result.insertId);
      });
      await logServiceAccountEvent(actor, "article_draft_created", { entityType: "articles", entityId: articleId, metadata: { locale: payload.locale } });
      return created({ articleId, slug, status: "draft" });
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Unable to create article draft.");
  }
}
