import { dbTransaction } from "@/lib/db/query";
import { badRequest, forbidden, ok, serverError } from "@/lib/http";
import { requireRole } from "@/lib/auth/guard";

const MAX_SELECTED = 500;

export async function POST(request: Request) {
  const user = await requireRole("editor");
  if (!user) return forbidden();

  const body = await request.json().catch(() => null) as { action?: unknown; ids?: unknown } | null;
  const action = body?.action;
  const ids = Array.isArray(body?.ids)
    ? [...new Set(body.ids.map(Number).filter((id) => Number.isInteger(id) && id > 0))]
    : [];
  const allPending = action === "activate_all_pending" || action === "unsubscribe_all_pending"
    || action === "force_activate_all_pending";
  if (!allPending && (!ids.length || ids.length > MAX_SELECTED || ids.length !== (Array.isArray(body?.ids) ? new Set(body.ids).size : 0))) {
    return badRequest(`Select between 1 and ${MAX_SELECTED} valid subscribers.`);
  }
  if (!allPending && action !== "activate_selected" && action !== "unsubscribe_selected" && action !== "force_activate_selected") {
    return badRequest("Unknown bulk subscriber action.");
  }
  const force = action === "force_activate_all_pending" || action === "force_activate_selected";
  const actor = force ? await requireRole("administrator") : user;
  if (!actor) return forbidden("Administrator access is required for force activation.");

  try {
    const result = await dbTransaction(async ({ query, execute }) => {
      const where = allPending ? `status = 'pending'` : `id IN (${ids.map(() => "?").join(",")})`;
      const params = allPending ? [] : ids;
      const rows = await query<{ id: number; email: string; status: string; confirmedAt: Date | string | null; consentAt: Date | string | null }[]>(
        `SELECT id, email, status, confirmed_at AS confirmedAt, consent_at AS consentAt FROM newsletter_subscribers WHERE ${where} FOR UPDATE`, params
      );

      if (action === "activate_all_pending" || action === "activate_selected" || action === "force_activate_all_pending" || action === "force_activate_selected") {
        const eligible = rows.filter((row) => row.status === "pending" && (force ? row.consentAt !== null : row.confirmedAt !== null));
        if (eligible.length) {
          const eligibleWhere = allPending ? `status = 'pending' AND ${force ? "consent_at IS NOT NULL" : "confirmed_at IS NOT NULL"}`
            : `id IN (${eligible.map(() => "?").join(",")}) AND status = 'pending' AND ${force ? "consent_at IS NOT NULL" : "confirmed_at IS NOT NULL"}`;
          if (force) {
            await execute(
              `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, previous_status, new_status, metadata, created_at)
               SELECT ?, 'admin_force_activated', 'newsletter_subscriber', id, 'pending', 'active',
                      JSON_OBJECT('override', 'double_opt_in', 'consentRecorded', TRUE), NOW()
               FROM newsletter_subscribers WHERE ${eligibleWhere}`,
              allPending ? [actor.id] : [actor.id, ...eligible.map((row) => row.id)]
            );
          }
          await execute(
            `UPDATE newsletter_subscribers SET status = 'active', subscribed_at = COALESCE(subscribed_at, NOW()), updated_at = NOW() WHERE ${eligibleWhere}`,
            allPending ? [] : eligible.map((row) => row.id)
          );
        }
        return { updated: eligible.length, skippedUnconfirmed: rows.filter((row) => row.status === "pending" && (force ? !row.consentAt : !row.confirmedAt)).length, forced: force };
      }

      const targets = allPending ? rows.filter((row) => row.status === "pending") : rows.filter((row) => row.status === "pending" || row.status === "active");
      if (targets.length) {
        const targetWhere = allPending ? `status = 'pending'` : `id IN (${targets.map(() => "?").join(",")}) AND status IN ('pending','active')`;
        const targetParams = allPending ? [] : targets.map((row) => row.id);
        await execute(
          `INSERT INTO newsletter_suppressions (email_normalized, reason, source)
           SELECT LOWER(TRIM(email)), 'admin', 'bulk_admin_dashboard' FROM newsletter_subscribers WHERE ${targetWhere}
           ON DUPLICATE KEY UPDATE reason = IF(reason IN ('bounce','complaint'), reason, 'admin'), source = 'bulk_admin_dashboard'`, targetParams
        );
        await execute(
          `INSERT INTO newsletter_consents (subscriber_id, event_type, source)
           SELECT id, 'unsubscribed', 'bulk_admin_dashboard' FROM newsletter_subscribers WHERE ${targetWhere}`, targetParams
        );
        await execute(
          `UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = COALESCE(unsubscribed_at, NOW()), suppression_reason = 'admin', updated_at = NOW() WHERE ${targetWhere}`,
          targetParams
        );
      }
      return { updated: targets.length, skipped: rows.length - targets.length };
    });
    return ok(result);
  } catch {
    return serverError("Unable to update newsletter subscribers.");
  }
}
