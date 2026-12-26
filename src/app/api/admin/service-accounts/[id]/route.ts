import { randomUUID } from "node:crypto";
import { z } from "zod";
import { dbQuery, dbTransaction } from "@/lib/db/query";
import { badRequest, forbidden, notFound, ok, serverError } from "@/lib/http";
import { requireRole } from "@/lib/auth/guard";
import { SERVICE_PERMISSIONS } from "@/lib/auth/service-account";
import { generateServiceToken } from "@/lib/auth/service-account-crypto";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set-active"), active: z.boolean() }),
  z.object({ action: z.literal("set-permission"), permission: z.enum(SERVICE_PERMISSIONS), granted: z.boolean() }),
  z.object({ action: z.literal("rotate-token"), label: z.string().trim().min(2).max(120), expiresAt: z.iso.datetime().optional().nullable() }),
  z.object({ action: z.literal("revoke-token"), tokenId: z.uuid() }),
]);

function isSameOriginMutation(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isSameOriginMutation(request)) return forbidden("Same-origin request required.");
  const admin = await requireRole("super_admin");
  if (!admin) return forbidden("Super-admin access required.");
  const { id } = await context.params;
  if (!/^\d{1,20}$/.test(id)) return badRequest("Invalid service-account ID.");
  const accountId = Number(id);
  try {
    const parsed = actionSchema.safeParse(await request.json());
    if (!parsed.success) return badRequest("Invalid service-account action.", parsed.error.flatten());
    const action = parsed.data;
    if (action.action === "rotate-token" && action.expiresAt && new Date(action.expiresAt).getTime() <= Date.now()) {
      return badRequest("Credential expiry must be in the future.");
    }
    const existing = await dbQuery<{ id: number; is_archived: number }[]>(`SELECT id, is_archived FROM service_accounts WHERE id = ? LIMIT 1`, [accountId]);
    if (!existing[0]) return notFound("Service account not found.");
    if (existing[0].is_archived && parsed.data.action !== "set-active") return forbidden("Archived service accounts are read-only; credential rotation and permission changes are blocked.");
    if (existing[0].is_archived && parsed.data.action === "set-active" && parsed.data.active) return forbidden("Archived service accounts cannot be enabled.");

    let response: Record<string, unknown> = { updated: true };
    let auditAction = `service_account_${action.action.replaceAll("-", "_")}`;
    await dbTransaction(async ({ execute }) => {
      let metadata: Record<string, unknown> = { action: action.action };
      if (action.action === "set-active") {
        await execute(`UPDATE service_accounts SET is_active = ?, updated_at = NOW() WHERE id = ?`, [action.active ? 1 : 0, accountId]);
        metadata = { action: action.action, active: action.active };
      } else if (action.action === "set-permission") {
        await execute(
          `INSERT INTO service_account_permissions (account_id, permission, is_granted, updated_by)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE is_granted = VALUES(is_granted), updated_by = VALUES(updated_by), updated_at = NOW()`,
          [accountId, action.permission, action.granted ? 1 : 0, admin.id],
        );
        metadata = { action: action.action, permission: action.permission, granted: action.granted };
        auditAction = action.granted ? "service_account_permission_granted" : "service_account_permission_revoked";
      } else if (action.action === "rotate-token") {
        const tokenId = randomUUID();
        const credential = generateServiceToken(tokenId);
        await execute(`UPDATE service_account_credentials SET revoked_at = NOW() WHERE account_id = ? AND revoked_at IS NULL`, [accountId]);
        const inserted = await execute(
          `INSERT INTO service_account_credentials (account_id, token_id, token_hash, token_hint, label, created_by, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [accountId, tokenId, credential.tokenHash, credential.tokenHint, action.label, admin.id,
            action.expiresAt ? new Date(action.expiresAt) : null],
        );
        metadata = { action: action.action, tokenId, label: action.label, revokedPreviousActiveTokens: true };
        response = { updated: true, tokenId, token: credential.token, tokenHint: credential.tokenHint, showOnce: true };
        await execute(
          `INSERT INTO service_account_audit_events (account_id, credential_id, request_id, action, outcome, metadata)
           VALUES (?, ?, ?, 'service_account_tokens_revoked_by_rotation', 'succeeded', ?)`,
          [accountId, inserted.insertId, randomUUID(), JSON.stringify({ tokenId })],
        );
      } else {
        const result = await execute(
          `UPDATE service_account_credentials SET revoked_at = NOW()
           WHERE account_id = ? AND token_id = ? AND revoked_at IS NULL`, [accountId, action.tokenId],
        );
        if (result.affectedRows === 0) throw new Error("TOKEN_NOT_FOUND");
        metadata = { action: action.action, tokenId: action.tokenId };
      }
      const metadataText = JSON.stringify(metadata);
      await execute(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, metadata)
         VALUES (?, ?, 'service_accounts', ?, ?)`, [admin.id, auditAction, accountId, metadataText],
      );
      await execute(
        `INSERT INTO service_account_audit_events (account_id, request_id, action, outcome, metadata)
         VALUES (?, ?, ?, 'succeeded', ?)`, [accountId, randomUUID(), auditAction, metadataText],
      );
    });
    return ok(response);
  } catch (error) {
    if (error instanceof Error && error.message === "TOKEN_NOT_FOUND") return notFound("Active credential not found.");
    return serverError("Unable to update service account.");
  }
}
