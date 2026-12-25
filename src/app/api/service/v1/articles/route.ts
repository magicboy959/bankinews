import { z } from "zod";
import { dbQuery } from "@/lib/db/query";
import { badRequest, ok, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse } from "@/lib/auth/service-account";

const querySchema = z.object({
  locale: z.enum(["ar", "en"]).default("ar"),
  status: z.enum(["draft", "published", "scheduled", "archived"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export async function GET(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "articles:read"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return badRequest("Invalid article query.", parsed.error.flatten());
  try {
    const { locale, status, limit } = parsed.data;
    const rows = await dbQuery<Record<string, unknown>[]>(
      `SELECT a.id, a.slug, a.status, a.article_type AS articleType, a.source_url AS sourceUrl,
              a.source_attribution AS sourceAttribution, a.published_at AS publishedAt, a.updated_at AS updatedAt,
              t.locale, t.title, t.summary, t.content_html AS contentHtml,
              t.seo_title AS seoTitle, t.seo_description AS seoDescription
       FROM articles a JOIN article_translations t ON t.article_id = a.id AND t.locale = ?
       WHERE a.deleted_at IS NULL AND (? IS NULL OR a.status = ?)
       ORDER BY a.updated_at DESC, a.id DESC LIMIT ?`,
      [locale, status ?? null, status ?? null, limit],
    );
    await logServiceAccountEvent(actor, "articles_read", { metadata: { count: rows.length, locale, status: status ?? "all" } });
    return ok(rows);
  } catch { return serverError("Unable to read articles."); }
}
