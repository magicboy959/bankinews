import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { dbExecute, dbQuery, dbTransaction } from "@/lib/db/query";
import { parseServiceToken } from "@/lib/auth/service-account-crypto";
import type { ServicePermission } from "@/lib/auth/service-account-permissions";
import { evaluateServiceCredential, isWithinServiceRateLimit } from "@/lib/auth/service-account-policy";

export { SERVICE_PERMISSIONS, type ServicePermission } from "@/lib/auth/service-account-permissions";

export type ServiceActor = {
  accountId: number;
  accountName: string;
  credentialId: number;
  tokenId: string;
  requestId: string;
};

type ServiceCredentialRow = {
  accountId: number;
  accountName: string;
  accountActive: number | boolean;
  credentialId: number;
  tokenId: string;
  tokenHash: string;
  revokedAt: Date | string | null;
  expiresAt: Date | string | null;
  granted: number | boolean | null;
};

type ServiceAuthDependencies = {
  query: typeof dbQuery;
  execute: typeof dbExecute;
  transaction: typeof dbTransaction;
};

export class ServiceAccountAuthError extends Error {
  constructor(
    readonly status: 401 | 403 | 413 | 429,
    readonly code: "unauthorized" | "forbidden" | "request_too_large" | "rate_limited",
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ServiceAccountAuthError";
  }
}

export function serviceAuthErrorResponse(error: unknown) {
  if (!(error instanceof ServiceAccountAuthError)) {
    return NextResponse.json({ ok: false, error: { code: "internal_error", message: "Authentication failed." } }, { status: 500 });
  }
  const headers = error.status === 429 ? { "Retry-After": String(error.retryAfterSeconds ?? 60) } : undefined;
  return NextResponse.json({ ok: false, error: { code: error.code, message: error.message } }, { status: error.status, headers });
}

async function writeAudit(input: {
  actor?: ServiceActor;
  action: string;
  outcome: "succeeded" | "denied" | "failed";
  metadata?: Record<string, unknown>;
  execute?: typeof dbExecute;
}) {
  await (input.execute ?? dbExecute)(
    `INSERT INTO service_account_audit_events
       (account_id, credential_id, request_id, action, outcome, metadata)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [input.actor?.accountId ?? null, input.actor?.credentialId ?? null, input.actor?.requestId ?? randomUUID(),
      input.action.slice(0, 120), input.outcome, JSON.stringify(input.metadata ?? {})],
  );
}

export async function authorizeServiceRequest(
  request: Request,
  requiredPermission?: ServicePermission,
  dependencies: Partial<ServiceAuthDependencies> = {},
): Promise<ServiceActor> {
  const query = dependencies.query ?? dbQuery;
  const execute = dependencies.execute ?? dbExecute;
  const transaction = dependencies.transaction ?? dbTransaction;
  const url = new URL(request.url);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "::1"].includes(url.hostname)) {
    throw new ServiceAccountAuthError(401, "unauthorized", "HTTPS is required.");
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > 1_000_000) {
    throw new ServiceAccountAuthError(413, "request_too_large", "Service-account requests are limited to 1 MB.");
  }
  const authorization = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer (\S+)$/i.exec(authorization)?.[1];
  const parsed = bearer ? parseServiceToken(bearer) : null;
  if (!parsed) throw new ServiceAccountAuthError(401, "unauthorized", "Invalid or expired service credentials.");
  const timestampText = request.headers.get("x-banki-timestamp") ?? "";
  const nonce = request.headers.get("x-banki-nonce") ?? "";
  const timestamp = /^\d{10}$/.test(timestampText) ? Number(timestampText) : Number.NaN;
  if (!Number.isSafeInteger(timestamp) || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 60 || !/^[A-Za-z0-9_-]{22,128}$/.test(nonce)) {
    throw new ServiceAccountAuthError(401, "unauthorized", "Missing, invalid, or expired request replay-protection headers.");
  }
  const nonceHash = createHash("sha256").update(nonce).digest("hex");

  const rows = await query<ServiceCredentialRow[]>(
    `SELECT a.id AS accountId, a.name AS accountName, a.is_active AS accountActive,
            c.id AS credentialId, c.token_id AS tokenId, c.token_hash AS tokenHash,
            c.revoked_at AS revokedAt, c.expires_at AS expiresAt,
            p.is_granted AS granted
     FROM service_account_credentials c
     JOIN service_accounts a ON a.id = c.account_id
     LEFT JOIN service_account_permissions p ON p.account_id = a.id AND p.permission = ?
     WHERE c.token_id = ? LIMIT 1`,
    [requiredPermission ?? "", parsed.tokenId],
  );
  const row = rows[0];
  if (!row || evaluateServiceCredential({
    accountActive: Number(row.accountActive) === 1, providedTokenHash: parsed.tokenHash, storedTokenHash: row.tokenHash,
    revokedAt: row.revokedAt, expiresAt: row.expiresAt,
  }) === "unauthorized") {
    throw new ServiceAccountAuthError(401, "unauthorized", "Invalid or expired service credentials.");
  }

  const actor: ServiceActor = {
    accountId: Number(row.accountId),
    accountName: row.accountName,
    credentialId: Number(row.credentialId),
    tokenId: row.tokenId,
    requestId: randomUUID(),
  };

  const now = new Date();
  const minute = Math.floor(now.getTime() / 60_000);
  const secondsLeft = Math.max(1, 60 - Math.floor((now.getTime() % 60_000) / 1000));
  const rateKey = `${row.credentialId}:${minute}`;
  let count: number;
  try {
    count = await transaction(async (tx) => {
      await tx.execute(
        `INSERT INTO service_account_request_nonces (credential_id, nonce_hash, expires_at)
         VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))`, [row.credentialId, nonceHash],
      );
      await tx.execute(
        `INSERT INTO service_account_rate_limits (rate_key, window_started_at, request_count)
         VALUES (SHA2(?, 256), NOW(), 1)
         ON DUPLICATE KEY UPDATE request_count = request_count + 1, updated_at = NOW()`, [rateKey],
      );
      const current = await tx.query<{ requestCount: number }[]>(
        `SELECT request_count AS requestCount FROM service_account_rate_limits WHERE rate_key = SHA2(?, 256) LIMIT 1`, [rateKey],
      );
      await tx.execute(`DELETE FROM service_account_rate_limits WHERE window_started_at < DATE_SUB(NOW(), INTERVAL 2 DAY) LIMIT 1000`);
      await tx.execute(`DELETE FROM service_account_request_nonces WHERE expires_at < NOW() LIMIT 1000`);
      return Number(current[0]?.requestCount ?? 0);
    });
  } catch (error) {
    if ((error as { code?: string })?.code === "ER_DUP_ENTRY") {
      throw new ServiceAccountAuthError(401, "unauthorized", "Request replay detected.");
    }
    throw new ServiceAccountAuthError(401, "unauthorized", "Unable to authenticate service credentials.");
  }
  if (!isWithinServiceRateLimit(count)) {
    await writeAudit({ actor, action: "service_request_rate_limited", outcome: "denied", metadata: { limitPerMinute: 60 }, execute });
    throw new ServiceAccountAuthError(429, "rate_limited", "Service-account rate limit exceeded.", secondsLeft);
  }

  await execute(`UPDATE service_account_credentials SET last_used_at = NOW() WHERE id = ?`, [row.credentialId]);
  if (evaluateServiceCredential({
    accountActive: Number(row.accountActive) === 1, providedTokenHash: parsed.tokenHash, storedTokenHash: row.tokenHash,
    revokedAt: row.revokedAt, expiresAt: row.expiresAt, requiredPermission, granted: Number(row.granted) === 1,
  }) === "forbidden") {
    await writeAudit({ actor, action: "service_permission_denied", outcome: "denied", metadata: { requiredPermission }, execute });
    throw new ServiceAccountAuthError(403, "forbidden", "Service account does not have the required permission.");
  }
  return actor;
}

export async function logServiceAccountEvent(
  actor: ServiceActor,
  action: string,
  options: { entityType?: string | null; entityId?: number | null; outcome?: "succeeded" | "denied" | "failed"; metadata?: Record<string, unknown> } = {},
) {
  await dbExecute(
    `INSERT INTO service_account_audit_events
       (account_id, credential_id, request_id, action, entity_type, entity_id, outcome, metadata)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [actor.accountId, actor.credentialId, actor.requestId, action.slice(0, 120),
      options.entityType?.slice(0, 120) ?? null, options.entityId ?? null,
      options.outcome ?? "succeeded", JSON.stringify(options.metadata ?? {})],
  );
}

export class ServiceIdempotencyError extends Error {
  constructor(readonly code: "missing_key" | "conflict" | "in_progress") {
    super(code === "missing_key" ? "Idempotency-Key header is required." :
      code === "conflict" ? "Idempotency key was already used for a different request." :
        "A request with this idempotency key is still processing; do not retry with a new key.");
    this.name = "ServiceIdempotencyError";
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export async function withServiceIdempotency(
  actor: ServiceActor,
  request: Request,
  requestBody: unknown,
  handler: () => Promise<Response>,
  dependencies: Partial<ServiceAuthDependencies> = {},
): Promise<Response> {
  const query = dependencies.query ?? dbQuery;
  const execute = dependencies.execute ?? dbExecute;
  const transaction = dependencies.transaction ?? dbTransaction;
  const key = request.headers.get("idempotency-key")?.trim() ?? "";
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) throw new ServiceIdempotencyError("missing_key");
  const endpoint = `${request.method.toUpperCase()} ${new URL(request.url).pathname}`;
  const keyHash = createHash("sha256").update(key).digest("hex");
  const requestHash = createHash("sha256").update(stableJson(requestBody)).digest("hex");
  type Reservation =
    | { kind: "conflict" }
    | { kind: "in_progress" }
    | { kind: "reserved" }
    | { kind: "completed"; status: number; body: string };
  let reservation: Reservation;
  try {
    reservation = await transaction(async (tx) => {
      await tx.execute(`DELETE FROM service_account_idempotency WHERE expires_at <= NOW() LIMIT 1000`);
      await tx.execute(`DELETE FROM service_account_idempotency WHERE account_id = ? AND key_hash = ? AND expires_at <= NOW()`, [actor.accountId, keyHash]);
      const inserted = await tx.execute(
        `INSERT IGNORE INTO service_account_idempotency
           (account_id, key_hash, endpoint, request_hash, state, expires_at)
         VALUES (?, ?, ?, ?, 'processing', DATE_ADD(NOW(), INTERVAL 7 DAY))`,
        [actor.accountId, keyHash, endpoint, requestHash],
      );
      const rows = await tx.query<{ endpoint: string; requestHash: string; state: "processing" | "completed"; responseStatus: number | null; responseJson: string | null }[]>(
        `SELECT endpoint, request_hash AS requestHash, state, response_status AS responseStatus,
                response_json AS responseJson
         FROM service_account_idempotency WHERE account_id = ? AND key_hash = ? LIMIT 1 FOR UPDATE`, [actor.accountId, keyHash],
      );
      const row = rows[0];
      if (!row || row.endpoint !== endpoint || row.requestHash !== requestHash) return { kind: "conflict" as const };
      if (row.state === "completed") return { kind: "completed" as const, status: Number(row.responseStatus ?? 200), body: row.responseJson ?? "{}" };
      if (inserted.affectedRows === 0) return { kind: "in_progress" as const };
      return { kind: "reserved" as const };
    });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code !== "ER_LOCK_DEADLOCK" && code !== "ER_LOCK_WAIT_TIMEOUT") throw error;
    const rows = await query<{ endpoint: string; requestHash: string; state: "processing" | "completed"; responseStatus: number | null; responseJson: string | null }[]>(
      `SELECT endpoint, request_hash AS requestHash, state, response_status AS responseStatus,
              response_json AS responseJson
       FROM service_account_idempotency WHERE account_id = ? AND key_hash = ? LIMIT 1`, [actor.accountId, keyHash],
    );
    const row = rows[0];
    if (!row) throw new ServiceIdempotencyError("in_progress");
    if (row.endpoint !== endpoint || row.requestHash !== requestHash) throw new ServiceIdempotencyError("conflict");
    if (row.state !== "completed") throw new ServiceIdempotencyError("in_progress");
    reservation = { kind: "completed", status: Number(row.responseStatus ?? 200), body: row.responseJson ?? "{}" };
  }
  if (reservation.kind === "conflict") throw new ServiceIdempotencyError("conflict");
  if (reservation.kind === "in_progress") throw new ServiceIdempotencyError("in_progress");
  if (reservation.kind === "completed") {
    await writeAudit({ actor, action: "service_idempotent_response_replayed", outcome: "succeeded", metadata: { endpoint }, execute });
    return new Response(reservation.body, { status: reservation.status, headers: { "Content-Type": "application/json; charset=utf-8" } });
  }

  let response: Response;
  try {
    response = await handler();
    const responseText = await response.clone().text();
    if (responseText.length > 256_000) throw new Error("Idempotent response exceeds the storage limit.");
    await execute(
      `UPDATE service_account_idempotency SET state = 'completed', response_status = ?, response_json = ?
       WHERE account_id = ? AND key_hash = ? AND state = 'processing'`,
      [response.status, responseText, actor.accountId, keyHash],
    );
    return response;
  } catch (error) {
    await writeAudit({ actor, action: "service_idempotent_request_failed", outcome: "failed", metadata: { endpoint }, execute }).catch(() => undefined);
    throw error;
  }
}

export function serviceIdempotencyErrorResponse(error: unknown) {
  if (!(error instanceof ServiceIdempotencyError)) return null;
  const status = error.code === "missing_key" ? 400 : 409;
  return NextResponse.json({ ok: false, error: { code: error.code, message: error.message } }, { status });
}
