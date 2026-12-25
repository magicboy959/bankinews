import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse } from "@/lib/auth/service-account";
import { dbQuery } from "@/lib/db/query";
import { ok, serverError } from "@/lib/http";

/** Aggregate-only view; never returns subscriber identifiers or contact details. */
export async function GET(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "subscribers:manage"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  try {
    const rows = await dbQuery<Record<string, number | string | null>[]>(
      `SELECT COUNT(*) AS total,
              SUM(status = 'active' AND confirmed_at IS NOT NULL) AS confirmedActive,
              SUM(status = 'pending') AS pending,
              SUM(status = 'unsubscribed') AS unsubscribed,
              SUM(status = 'active' AND preferred_language = 'ar') AS arabic,
              SUM(status = 'active' AND preferred_language = 'en') AS english,
              (SELECT COUNT(*) FROM newsletter_suppressions) AS suppressed
       FROM newsletter_subscribers`,
    );
    const summary = Object.fromEntries(Object.entries(rows[0] ?? {}).map(([key, value]) => [key, Number(value ?? 0)]));
    await logServiceAccountEvent(actor, "subscriber_aggregate_read");
    return ok(summary);
  } catch { return serverError("Unable to read subscriber aggregates."); }
}
