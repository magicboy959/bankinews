import { dbQuery } from "@/lib/db/query";
import { forbidden, serverError } from "@/lib/http";
import { requireRole } from "@/lib/auth/guard";

function csvCell(value: unknown) {
  let text = value == null ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (/^[\u0000-\u0020]*[=+@\-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function GET() {
  const user = await requireRole("administrator");
  if (!user) return forbidden("Administrator access required.");
  try {
    const rows = await dbQuery<Record<string, unknown>[]>(
      `SELECT id, name, email, preferred_language AS preferredLanguage, frequency,
              breaking_alerts_enabled AS breakingAlerts, subscription_source AS source,
              category_preferences AS categories, consent_at AS consentAt, confirmed_at AS confirmedAt,
              status, unsubscribed_at AS unsubscribedAt, suppression_reason AS suppressionReason, created_at AS createdAt
       FROM newsletter_subscribers ORDER BY id ASC LIMIT 100000`
    );
    const columns = ["id", "name", "email", "preferredLanguage", "frequency", "breakingAlerts", "source", "categories", "consentAt", "confirmedAt", "status", "unsubscribedAt", "suppressionReason", "createdAt"];
    const csv = [columns.map(csvCell).join(","), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(","))].join("\r\n");
    return new Response(`\uFEFF${csv}`, { status: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=banki-news-subscribers.csv", "Cache-Control": "no-store" } });
  } catch {
    return serverError("Unable to export subscriber records.");
  }
}
