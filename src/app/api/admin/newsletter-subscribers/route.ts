import type { DbRow } from "@/lib/db/pool";
import { dbQuery } from "@/lib/db/query";
import { forbidden, ok, serverError } from "@/lib/http";
import { requireRole } from "@/lib/auth/guard";

type SubscriberRow = DbRow & {
  id: number;
  name: string | null;
  email: string;
  preferredLanguage: "ar" | "en";
  frequency: "daily" | "weekly";
  status: "pending" | "active" | "unsubscribed";
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export async function GET() {
  const user = await requireRole("editor");
  if (!user) {
    return forbidden();
  }

  try {
    const [rows, counts] = await Promise.all([dbQuery<SubscriberRow[]>(
      `SELECT id, name, email,
              preferred_language AS preferredLanguage,
              frequency,
              status,
              confirmed_at AS confirmedAt,
              created_at AS createdAt,
              updated_at AS updatedAt
       FROM newsletter_subscribers
       ORDER BY created_at DESC
       LIMIT 1000`
    ), dbQuery<{ status: string; count: number }[]>(`SELECT status, COUNT(*) AS count FROM newsletter_subscribers GROUP BY status`)]);

    return ok({ subscribers: rows, counts: Object.fromEntries(counts.map((row) => [row.status, Number(row.count)])) });
  } catch {
    return serverError("Unable to fetch newsletter subscribers");
  }
}
