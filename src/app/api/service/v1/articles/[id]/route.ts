import { dbQuery } from "@/lib/db/query";
import { badRequest, notFound, ok, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse } from "@/lib/auth/service-account";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "articles:read"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  const { id } = await context.params;
  if (!/^\d{1,20}$/.test(id)) return badRequest("Invalid article ID.");
  try {
    const rows = await dbQuery<Record<string, unknown>[]>(
      `SELECT a.id, a.slug, a.status, a.article_type AS articleType, a.source_url AS sourceUrl,
              a.source_attribution AS sourceAttribution, a.source_verification_status AS sourceVerificationStatus,
              a.source_last_verified_at AS sourceLastVerifiedAt, a.published_at AS publishedAt,
              a.updated_at AS updatedAt, t.locale, t.title, t.summary, t.content_html AS contentHtml,
              t.seo_title AS seoTitle, t.seo_description AS seoDescription
       FROM articles a LEFT JOIN article_translations t ON t.article_id = a.id
       WHERE a.id = ? AND a.deleted_at IS NULL ORDER BY t.locale`, [id],
    );
    if (!rows.length) return notFound("Article not found.");
    await logServiceAccountEvent(actor, "article_read", { entityType: "articles", entityId: Number(id) });
    return ok(rows);
  } catch { return serverError("Unable to read article."); }
}
