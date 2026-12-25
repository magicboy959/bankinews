import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { generateServiceToken, parseServiceToken, serviceTokenHashMatches } from "@/lib/auth/service-account-crypto";
import { DEFAULT_SERVICE_PERMISSIONS, SERVICE_PERMISSIONS } from "@/lib/auth/service-account-permissions";
import { evaluateServiceCredential, isWithinServiceRateLimit } from "@/lib/auth/service-account-policy";
import { authorizeServiceRequest, ServiceAccountAuthError, ServiceIdempotencyError, withServiceIdempotency } from "@/lib/auth/service-account";

function makeAuthDependencies(options: { tokenHash: string; expiresAt?: Date | null; revokedAt?: Date | null; granted?: boolean; count?: number } ) {
  let count = options.count ?? 0;
  const audits: string[] = [];
  const nonces = new Set<string>();
  const row = {
    accountId: 7, accountName: "Hunger Automation", accountActive: 1,
    credentialId: 11, tokenId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", tokenHash: options.tokenHash,
    expiresAt: options.expiresAt ?? null, revokedAt: options.revokedAt ?? null,
    granted: options.granted === undefined ? 1 : options.granted ? 1 : 0,
  };
  const execute = async (sql: string) => {
    if (sql.includes("INSERT INTO service_account_audit_events")) audits.push(sql);
  };
  const query = async <T,>(sql: string): Promise<T> => {
    if (sql.includes("FROM service_account_credentials")) return [row] as T;
    return [] as T;
  };
  const transaction = async <T,>(handler: (helpers: { query: typeof query; execute: typeof execute }) => Promise<T>): Promise<T> => {
    const txExecute = async (sql: string, params: unknown[] = []) => {
      if (sql.includes("INSERT INTO service_account_request_nonces")) {
        const nonceHash = String(params[1]);
        if (nonces.has(nonceHash)) throw Object.assign(new Error("duplicate nonce"), { code: "ER_DUP_ENTRY" });
        nonces.add(nonceHash);
      }
      if (sql.includes("INSERT INTO service_account_rate_limits")) count += 1;
      if (sql.includes("INSERT INTO service_account_audit_events")) audits.push(sql);
      return { affectedRows: 1 } as never;
    };
    const txQuery = async <R,>(sql: string): Promise<R> => {
      if (sql.includes("service_account_rate_limits")) return [{ requestCount: count }] as R;
      return [] as R;
    };
    return handler({ query: txQuery as typeof query, execute: txExecute as typeof execute });
  };
  return {
    dependencies: { query, execute, transaction } as unknown as NonNullable<Parameters<typeof authorizeServiceRequest>[2]>,
    audits,
  };
}

function serviceRequest(token: string) {
  return new Request("https://www.bankinews.com/api/service/v1/health", { headers: {
    Authorization: `Bearer ${token}`,
    "X-Banki-Timestamp": String(Math.floor(Date.now() / 1000)),
    "X-Banki-Nonce": randomUUID(),
  } });
}

function makeIdempotencyDependencies() {
  const entries = new Map<string, { endpoint: string; requestHash: string; state: "processing" | "completed"; responseStatus: number | null; responseJson: string | null }>();
  const audits: string[] = [];
  const execute = async (sql: string, params: unknown[] = []) => {
    if (sql.includes("INSERT IGNORE INTO service_account_idempotency")) {
      const key = `${params[0]}:${params[1]}`;
      if (entries.has(key)) return { affectedRows: 0 } as never;
      entries.set(key, { endpoint: String(params[2]), requestHash: String(params[3]), state: "processing", responseStatus: null, responseJson: null });
      return { affectedRows: 1 } as never;
    }
    if (sql.includes("UPDATE service_account_idempotency SET state = 'completed'")) {
      const key = `${params[2]}:${params[3]}`;
      const row = entries.get(key);
      if (row) Object.assign(row, { state: "completed", responseStatus: params[0], responseJson: params[1] });
    }
    if (sql.includes("INSERT INTO service_account_audit_events")) audits.push(sql);
    return { affectedRows: 1 } as never;
  };
  const query = async <T,>(sql: string, params: unknown[] = []): Promise<T> => {
    if (sql.includes("FROM service_account_idempotency WHERE account_id")) {
      const row = entries.get(`${params[0]}:${params[1]}`);
      return (row ? [row] : []) as T;
    }
    return [] as T;
  };
  const transaction = async <T,>(handler: (helpers: { query: typeof query; execute: typeof execute }) => Promise<T>): Promise<T> =>
    handler({ query: query as typeof query, execute: execute as typeof execute });
  return {
    dependencies: { query, execute, transaction } as unknown as NonNullable<Parameters<typeof withServiceIdempotency>[4]>,
    audits,
  };
}

describe("BankiNews service-account token lifecycle", () => {
  const generated = generateServiceToken("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  const parsed = parseServiceToken(generated.token);

  it("generates a high-entropy bearer token and stores only a matching hash", () => {
    assert.ok(parsed);
    assert.equal(parsed.tokenId, generated.tokenId);
    assert.ok(serviceTokenHashMatches(parsed.tokenHash, generated.tokenHash));
    assert.notEqual(generated.tokenHash, generated.token.split(".")[1]);
    assert.equal(generated.token.split(".")[1].length, 43);
  });

  it("rejects malformed or changed credentials", () => {
    assert.equal(parseServiceToken("not-a-token"), null);
    assert.equal(parseServiceToken(`${generated.token}x`), null);
    assert.equal(serviceTokenHashMatches("x", generated.tokenHash), false);
    assert.equal(serviceTokenHashMatches("0".repeat(64), generated.tokenHash), false);
  });

  it("accepts a valid credential and distinguishes insufficient permission", () => {
    assert.ok(parsed);
    const base = {
      accountActive: true,
      providedTokenHash: parsed.tokenHash,
      storedTokenHash: generated.tokenHash,
      revokedAt: null,
      expiresAt: null,
      nowMs: Date.now(),
    };
    assert.equal(evaluateServiceCredential(base), "authorized");
    assert.equal(evaluateServiceCredential({ ...base, requiredPermission: "articles:publish", granted: false }), "forbidden");
    assert.equal(evaluateServiceCredential({ ...base, requiredPermission: "articles:publish", granted: true }), "authorized");
  });

  it("rejects expired, revoked, and disabled credentials", () => {
    assert.ok(parsed);
    const base = {
      accountActive: true,
      providedTokenHash: parsed.tokenHash,
      storedTokenHash: generated.tokenHash,
      revokedAt: null,
      expiresAt: null,
      nowMs: Date.now(),
    };
    assert.equal(evaluateServiceCredential({ ...base, expiresAt: new Date(Date.now() - 1) }), "unauthorized");
    assert.equal(evaluateServiceCredential({ ...base, revokedAt: new Date() }), "unauthorized");
    assert.equal(evaluateServiceCredential({ ...base, accountActive: false }), "unauthorized");
  });

  it("rotates to an independent token; revoking the old hash makes it fail", () => {
    assert.ok(parsed);
    const rotated = generateServiceToken("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    const rotatedParsed = parseServiceToken(rotated.token);
    assert.ok(rotatedParsed);
    assert.notEqual(rotated.tokenHash, generated.tokenHash);
    assert.equal(serviceTokenHashMatches(parsed.tokenHash, rotated.tokenHash), false);
    assert.equal(serviceTokenHashMatches(rotatedParsed.tokenHash, rotated.tokenHash), true);
  });

  it("enforces the fixed per-credential minute request threshold", () => {
    assert.equal(isWithinServiceRateLimit(60), true);
    assert.equal(isWithinServiceRateLimit(61), false);
    assert.equal(isWithinServiceRateLimit(-1), false);
    assert.equal(isWithinServiceRateLimit(Number.NaN), false);
  });

  it("has no default publishing or sending permission and defines only requested scopes", () => {
    assert.deepEqual(new Set(SERVICE_PERMISSIONS), new Set([
      "sources:read", "articles:read", "articles:create", "articles:edit", "articles:publish",
      "newsroom:read", "newsroom:process", "exchange_rates:read", "exchange_rates:manage",
      "newsletters:read", "newsletters:draft", "newsletters:send", "sources:manage",
      "subscribers:manage", "settings:manage",
    ]));
    assert.equal(DEFAULT_SERVICE_PERMISSIONS.includes("articles:publish"), false);
    assert.equal(DEFAULT_SERVICE_PERMISSIONS.includes("newsletters:send"), false);
    assert.equal(DEFAULT_SERVICE_PERMISSIONS.includes("sources:manage"), false);
    assert.equal(DEFAULT_SERVICE_PERMISSIONS.includes("subscribers:manage"), false);
    assert.equal(DEFAULT_SERVICE_PERMISSIONS.includes("settings:manage"), false);
    assert.equal(DEFAULT_SERVICE_PERMISSIONS.includes("subscribers:read" as never), false);
  });

  it("authenticates valid credentials through the middleware and records last use", async () => {
    const mock = makeAuthDependencies({ tokenHash: generated.tokenHash });
    const actor = await authorizeServiceRequest(serviceRequest(generated.token), undefined, mock.dependencies);
    assert.equal(actor.accountName, "Hunger Automation");
    assert.equal(actor.accountId, 7);
  });

  it("rejects invalid, expired, and revoked credentials in middleware", async () => {
    const changed = `${generated.token.slice(0, -1)}${generated.token.endsWith("a") ? "b" : "a"}`;
    const validDb = makeAuthDependencies({ tokenHash: generated.tokenHash });
    await assert.rejects(() => authorizeServiceRequest(serviceRequest(changed), undefined, validDb.dependencies), ServiceAccountAuthError);
    const expiredDb = makeAuthDependencies({ tokenHash: generated.tokenHash, expiresAt: new Date(Date.now() - 1) });
    await assert.rejects(() => authorizeServiceRequest(serviceRequest(generated.token), undefined, expiredDb.dependencies), ServiceAccountAuthError);
    const revokedDb = makeAuthDependencies({ tokenHash: generated.tokenHash, revokedAt: new Date() });
    await assert.rejects(() => authorizeServiceRequest(serviceRequest(generated.token), undefined, revokedDb.dependencies), ServiceAccountAuthError);
  });

  it("denies ungranted publish and send scopes and audits the denial", async () => {
    for (const permission of ["articles:publish", "newsletters:send"] as const) {
      const mock = makeAuthDependencies({ tokenHash: generated.tokenHash, granted: false });
      await assert.rejects(
        () => authorizeServiceRequest(serviceRequest(generated.token), permission, mock.dependencies),
        (error: unknown) => error instanceof ServiceAccountAuthError && error.status === 403,
      );
      assert.equal(mock.audits.some((sql) => sql.includes("service_account_audit_events")), true);
    }
  });

  it("returns a rate-limit error with retry timing after 60 requests", async () => {
    const mock = makeAuthDependencies({ tokenHash: generated.tokenHash, count: 60 });
    await assert.rejects(
      () => authorizeServiceRequest(serviceRequest(generated.token), undefined, mock.dependencies),
      (error: unknown) => error instanceof ServiceAccountAuthError && error.status === 429 && (error.retryAfterSeconds ?? 0) > 0,
    );
    assert.equal(mock.audits.some((sql) => sql.includes("service_account_audit_events")), true);
  });

  it("rejects replayed requests with the same nonce", async () => {
    const mock = makeAuthDependencies({ tokenHash: generated.tokenHash });
    const request = serviceRequest(generated.token);
    await authorizeServiceRequest(request, undefined, mock.dependencies);
    await assert.rejects(() => authorizeServiceRequest(request, undefined, mock.dependencies), ServiceAccountAuthError);
  });

  it("replays a completed POST response once per idempotency key and rejects changed payloads", async () => {
    const mock = makeIdempotencyDependencies();
    const actor = { accountId: 7, accountName: "Hunger Automation", credentialId: 11, tokenId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", requestId: "req-1" };
    const request = new Request("https://www.bankinews.com/api/service/v1/article-drafts", { method: "POST", headers: { "Idempotency-Key": "test-key-0001" } });
    let runs = 0;
    const first = await withServiceIdempotency(actor, request, { title: "A" }, async () => {
      runs += 1;
      return Response.json({ articleId: 91 }, { status: 201 });
    }, mock.dependencies);
    const replay = await withServiceIdempotency(actor, request, { title: "A" }, async () => {
      runs += 1;
      return Response.json({ articleId: 92 }, { status: 201 });
    }, mock.dependencies);
    assert.equal(first.status, 201);
    assert.deepEqual(await replay.json(), { articleId: 91 });
    assert.equal(runs, 1);
    await assert.rejects(() => withServiceIdempotency(actor, request, { title: "B" }, async () => Response.json({}), mock.dependencies), ServiceIdempotencyError);
    assert.equal(mock.audits.length, 1);
  });

  it("requires a client idempotency key for retriable service writes", async () => {
    const mock = makeIdempotencyDependencies();
    const actor = { accountId: 7, accountName: "Hunger Automation", credentialId: 11, tokenId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", requestId: "req-2" };
    const request = new Request("https://www.bankinews.com/api/service/v1/article-drafts", { method: "POST" });
    await assert.rejects(() => withServiceIdempotency(actor, request, {}, async () => Response.json({}), mock.dependencies), ServiceIdempotencyError);
  });

  it("fails closed on concurrent idempotency reservation deadlocks", async () => {
    const mock = makeIdempotencyDependencies();
    const actor = { accountId: 7, accountName: "Hunger Automation", credentialId: 11, tokenId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", requestId: "req-3" };
    const request = new Request("https://www.bankinews.com/api/service/v1/article-drafts", {
      method: "POST", headers: { "Idempotency-Key": "deadlock-test-key" },
    });
    let executions = 0;
    const dependencies = {
      ...mock.dependencies,
      transaction: async () => { throw Object.assign(new Error("synthetic deadlock"), { code: "ER_LOCK_DEADLOCK" }); },
    } as NonNullable<Parameters<typeof withServiceIdempotency>[4]>;
    await assert.rejects(
      () => withServiceIdempotency(actor, request, { title: "Synthetic" }, async () => {
        executions += 1;
        return Response.json({});
      }, dependencies),
      (error: unknown) => error instanceof ServiceIdempotencyError && error.code === "in_progress",
    );
    assert.equal(executions, 0);
  });
});
