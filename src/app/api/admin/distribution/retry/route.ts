import { z } from "zod";
import { requireRole } from "@/lib/auth/guard";
import { dbExecute, dbQuery, dbTransaction } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { badRequest, forbidden, notFound, ok, serverError } from "@/lib/http";
import { publishToChannel, type DistributionArticle } from "@/lib/social-distribution";

const retrySchema = z.object({ itemId: z.number().int().positive() });

type RetryRow = DbRow & {
  itemId: number;
  distributionId: number;
  articleId: number;
  locale: "ar" | "en";
  slug: string;
  title: string;
  summary: string;
  featuredImageUrl: string | null;
  socialText: string;
};

type DistributionCounts = DbRow & { failedCount: number; pendingCount: number; publishedCount: number };

export async function POST(request: Request) {
  const user = await requireRole("editor");
  if (!user) return forbidden();

  const parsed = retrySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badRequest("Invalid distribution item.");

  try {
    const row = await dbTransaction(async ({ query, execute }) => {
      const rows = await query<RetryRow[]>(
        `SELECT i.id AS itemId, i.distribution_id AS distributionId, d.article_id AS articleId,
                d.locale, a.slug, at.title, at.summary, a.featured_image_url AS featuredImageUrl,
                i.social_text AS socialText
         FROM article_distribution_items i
         JOIN article_distributions d ON d.id = i.distribution_id
         JOIN articles a ON a.id = d.article_id
         JOIN article_translations at ON at.article_id = a.id AND at.locale = d.locale
         WHERE i.id = ? AND i.channel = 'facebook' AND i.status = 'failed'
         LIMIT 1 FOR UPDATE`,
        [parsed.data.itemId]
      );
      if (!rows[0]) return null;
      await execute(
        `UPDATE article_distribution_items SET status = 'pending', error_message = NULL, updated_at = NOW()
         WHERE id = ? AND status = 'failed'`,
        [parsed.data.itemId]
      );
      return rows[0];
    });

    if (!row) return notFound("Failed Facebook post not found or it is already being retried.");

    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://www.bankinews.com").replace(/\/$/, "");
    const makeAbsolute = (value: string | null) => value ? new URL(value, `${baseUrl}/`).toString() : null;
    const article: DistributionArticle = {
      title: row.title,
      summary: row.summary,
      url: `${baseUrl}/${row.locale}/news/${row.slug}`,
      imageUrl: makeAbsolute(row.featuredImageUrl),
    };
    const result = await publishToChannel("facebook", article, row.socialText);

    await dbExecute(
      `UPDATE article_distribution_items
       SET status = ?, external_id = ?, external_url = ?, error_message = ?,
           published_at = IF(? = 'published', NOW(), NULL), updated_at = NOW()
       WHERE id = ?`,
      [result.status, result.externalId ?? null, result.externalUrl ?? null, result.error?.slice(0, 1000) ?? null, result.status, row.itemId]
    );

    const counts = await dbQuery<DistributionCounts[]>(
      `SELECT SUM(status = 'failed') AS failedCount,
              SUM(status IN ('pending','manual_required')) AS pendingCount,
              SUM(status = 'published') AS publishedCount
       FROM article_distribution_items WHERE distribution_id = ?`,
      [row.distributionId]
    );
    const { failedCount, pendingCount, publishedCount } = counts[0];
    const status = failedCount > 0 ? (publishedCount > 0 ? "partial" : "failed") : pendingCount > 0 ? "pending" : "published";
    await dbExecute(
      `UPDATE article_distributions SET status = ?, completed_at = IF(? = 'pending', NULL, NOW()) WHERE id = ?`,
      [status, status, row.distributionId]
    );

    return ok({ itemId: row.itemId, result });
  } catch {
    return serverError("Unable to retry the Facebook post.");
  }
}
