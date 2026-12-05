import { z } from "zod";
import { dbQuery, dbTransaction } from "@/lib/db/query";
import { badRequest, ok, serverError } from "@/lib/http";
import { verifyNewsletterToken } from "@/lib/newsletter-security";

const updateSchema = z.object({
  id: z.number().int().positive(),
  token: z.string().min(20).max(300),
  preferredLanguage: z.enum(["ar", "en"]),
  frequency: z.enum(["daily", "weekly"]),
  categoryIds: z.array(z.number().int().positive()).max(10),
  breakingAlertsEnabled: z.boolean(),
});

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = Number(url.searchParams.get("id"));
  const token = url.searchParams.get("token") ?? "";
  if (!Number.isInteger(id) || id < 1 || !verifyNewsletterToken(id, "preferences", token)) return badRequest("Invalid or expired preference link.");
  try {
    const [subscribers, categories] = await Promise.all([
      dbQuery<{ preferredLanguage: "ar" | "en"; frequency: "daily" | "weekly"; breakingAlertsEnabled: number; categoryIds: number[] | string | null }[]>(
        `SELECT preferred_language AS preferredLanguage, frequency,
                breaking_alerts_enabled AS breakingAlertsEnabled, category_preferences AS categoryIds
         FROM newsletter_subscribers WHERE id = ? AND status = 'active' AND confirmed_at IS NOT NULL LIMIT 1`, [id]
      ),
      dbQuery<{ id: number; slug: string; nameAr: string; nameEn: string }[]>(
        `SELECT id, slug, name_ar AS nameAr, name_en AS nameEn FROM newsletter_categories WHERE is_active = 1 ORDER BY sort_order ASC`
      ),
    ]);
    if (!subscribers[0]) return badRequest("This subscription is no longer active.");
    let categoryIds: number[] = [];
    try { categoryIds = typeof subscribers[0].categoryIds === "string" ? JSON.parse(subscribers[0].categoryIds) : (subscribers[0].categoryIds ?? []); } catch { categoryIds = []; }
    return ok({ preferences: { ...subscribers[0], categoryIds }, categories });
  } catch {
    return serverError("Unable to load newsletter preferences.");
  }
}

export async function POST(request: Request) {
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badRequest("Invalid preference update.");
  const { id, token, preferredLanguage, frequency, categoryIds } = parsed.data;
  if (!verifyNewsletterToken(id, "preferences", token)) return badRequest("Invalid or expired preference link.");
  const ids = [...new Set(categoryIds)];
  try {
    const categories = ids.length ? await dbQuery<{ id: number }[]>(
      `SELECT id FROM newsletter_categories WHERE is_active = 1 AND id IN (${ids.map(() => "?").join(",")})`, ids
    ) : [];
    if (categories.length !== ids.length) return badRequest("Choose active newsletter topics.");

    await dbTransaction(async ({ query, execute }) => {
      const rows = await query<{ id: number; email: string }[]>(
        `SELECT id, email FROM newsletter_subscribers WHERE id = ? AND status = 'active' AND confirmed_at IS NOT NULL LIMIT 1 FOR UPDATE`, [id]
      );
      if (!rows[0]) throw new Error("This subscription is no longer active.");
      await execute(
        `UPDATE newsletter_subscribers SET preferred_language = ?, frequency = ?, breaking_alerts_enabled = ?,
         category_preferences = ?, updated_at = NOW() WHERE id = ?`,
        [preferredLanguage, frequency, parsed.data.breakingAlertsEnabled ? 1 : 0, JSON.stringify(ids), id]
      );
      await execute(`DELETE FROM newsletter_subscriber_preferences WHERE subscriber_id = ?`, [id]);
      for (const categoryId of ids) await execute(`INSERT INTO newsletter_subscriber_preferences (subscriber_id, category_id) VALUES (?, ?)`, [id, categoryId]);
      await execute(`INSERT INTO newsletter_consents (subscriber_id, event_type, source) VALUES (?, 'preferences_updated', 'signed_preference_link')`, [id]);
    });
    return ok({ saved: true });
  } catch {
    return serverError("Unable to update newsletter preferences.");
  }
}
