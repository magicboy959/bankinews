import { randomUUID } from "node:crypto";
import { z } from "zod";
import { dbQuery, dbTransaction } from "@/lib/db/query";
import { badRequest, created, forbidden, ok, serverError } from "@/lib/http";
import { requireRole } from "@/lib/auth/guard";
import { SERVICE_PERMISSIONS } from "@/lib/auth/service-account";
import { generateServiceToken } from "@/lib/auth/service-account-crypto";

const createSchema = z.object({
  name: z.string().trim().min(2).max(160),
  purpose: z.string().trim().min(10).max(500),
  tokenLabel: z.string().trim().min(2).max(120),
  expiresAt: z.iso.datetime().optional().nullable(),
  permissions: z.array(z.enum(SERVICE_PERMISSIONS)).max(SERVICE_PERMISSIONS.length),
});

function isSameOriginMutation(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

export async function GET() {
  const admin = await requireRole("super_admin");
  if (!admin) return forbidden("Super-admin access required.");
  try {
    const [accounts, credentials, permissions, activity] = await Promise.all([
      dbQuery<Record<string, unknown>[]>(
        `SELECT id, name, purpose, is_active AS isActive, is_archived AS isArchived, created_at AS createdAt, updated_at AS updatedAt
         FROM service_accounts ORDER BY id DESC LIMIT 200`,
      ),
      dbQuery<Record<string, unknown>[]>(
        `SELECT id, account_id AS accountId, token_id AS tokenId, token_hint AS tokenHint, label,
                created_at AS createdAt, expires_at AS expiresAt,
                revoked_at AS revokedAt, last_used_at AS lastUsedAt
         FROM service_account_credentials ORDER BY id DESC LIMIT 500`,
      ),
      dbQuery<Record<string, unknown>[]>(
        `SELECT account_id AS accountId, permission, is_granted AS isGranted, updated_at AS updatedAt
         FROM service_account_permissions ORDER BY account_id, permission`,
      ),
      dbQuery<Record<string, unknown>[]>(
        `SELECT id, account_id AS accountId, action, entity_type AS entityType, entity_id AS entityId,
                outcome, metadata, created_at AS createdAt
         FROM service_account_audit_events ORDER BY id DESC LIMIT 100`,
      ),
    ]);
    return ok({ accounts, credentials, permissions, activity });
  } catch {
    return serverError("Unable to load service accounts.");
  }
}

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return forbidden("Same-origin request required.");
  const admin = await requireRole("super_admin");
  if (!admin) return forbidden("Super-admin access required.");
  try {
    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) return badRequest("Invalid service-account configuration.", parsed.error.flatten());
    if (parsed.data.name.toLowerCase() === "hunger automation") return badRequest("The Hunger Automation account already exists; use its existing account record.");
    if (parsed.data.expiresAt && new Date(parsed.data.expiresAt).getTime() <= Date.now()) return badRequest("Credential expiry must be in the future.");

    const tokenId = randomUUID();
    const credential = generateServiceToken(tokenId);
    const uniquePermissions = [...new Set(parsed.data.permissions)];
    const accountId = await dbTransaction(async ({ execute }) => {
      const account = await execute(
        `INSERT INTO service_accounts (name, purpose, is_active, created_by, created_at, updated_at)
         VALUES (?, ?, 1, ?, NOW(), NOW())`, [parsed.data.name, parsed.data.purpose, admin.id],
      );
      const id = Number(account.insertId);
      const credentialResult = await execute(
        `INSERT INTO service_account_credentials (account_id, token_id, token_hash, token_hint, label, created_by, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, tokenId, credential.tokenHash, credential.tokenHint, parsed.data.tokenLabel, admin.id,
          parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null],
      );
      for (const permission of uniquePermissions) {
        await execute(
          `INSERT INTO service_account_permissions (account_id, permission, is_granted, updated_by)
           VALUES (?, ?, 1, ?)`, [id, permission, admin.id],
        );
      }
      const metadata = JSON.stringify({ tokenId, permissions: uniquePermissions });
      await execute(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, new_status, metadata)
         VALUES (?, 'service_account_created', 'service_accounts', ?, 'active', ?)`, [admin.id, id, metadata],
      );
      await execute(
        `INSERT INTO service_account_audit_events (account_id, credential_id, request_id, action, outcome, metadata)
         VALUES (?, ?, ?, 'service_account_created', 'succeeded', ?)`, [id, credentialResult.insertId, randomUUID(), metadata],
      );
      return id;
    });
    // The raw token is returned only in this creation response; it is never persisted or logged.
    return created({ accountId, tokenId, token: credential.token, tokenHint: credential.tokenHint, expiresAt: parsed.data.expiresAt ?? null, showOnce: true });
  } catch {
    return serverError("Unable to create service-account record.");
  }
}
