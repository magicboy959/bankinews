import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const DEFAULT_KEYCHAIN_SERVICE = "com.bankinews.hunger";
const DEFAULT_KEYCHAIN_ACCOUNT = "service-token";

export class BankiNewsApiError extends Error {
  constructor(status, code, message, retryAfterSeconds = null) {
    super(message || `BankiNews API request failed (${status}).`);
    this.name = "BankiNewsApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function readKeychainToken() {
  if (process.platform !== "darwin") throw new Error("BankiNews client requires macOS Keychain on this host.");
  const service = process.env.BANKINEWS_KEYCHAIN_SERVICE || DEFAULT_KEYCHAIN_SERVICE;
  const account = process.env.BANKINEWS_KEYCHAIN_ACCOUNT || DEFAULT_KEYCHAIN_ACCOUNT;
  const keychain = process.env.BANKINEWS_KEYCHAIN_PATH || path.join(os.homedir(), "Library/Keychains/login.keychain-db");
  try {
    const { stdout } = await execFileAsync("security", ["find-generic-password", "-s", service, "-a", account, "-w", keychain], {
      encoding: "utf8", timeout: 10_000, maxBuffer: 4096,
    });
    const token = stdout.trim();
    if (!token) throw new Error("empty keychain item");
    return token;
  } catch {
    throw new Error(`BankiNews service token is unavailable in Keychain item ${service}/${account}.`);
  }
}

function apiBaseUrl() {
  const raw = process.env.BANKINEWS_API_BASE_URL;
  if (!raw) throw new Error("BANKINEWS_API_BASE_URL is not configured.");
  const url = new URL(raw);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "::1"].includes(url.hostname)) {
    throw new Error("BankiNews API base URL must use HTTPS.");
  }
  if (url.username || url.password || url.search || url.hash) throw new Error("BankiNews API base URL must not contain credentials, query, or fragment.");
  return url.toString().replace(/\/$/, "");
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function bankinewsRequest({ path, method = "GET", body, idempotencyKey, maxRetries = 2, fetchImpl = fetch }) {
  if (typeof path !== "string" || !path.startsWith("/api/service/v1/") || path.startsWith("//")) throw new Error("API path must remain under /api/service/v1.");
  const verb = method.toUpperCase();
  if (!new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]).has(verb)) throw new Error("Unsupported API method.");
  const base = apiBaseUrl();
  const targetUrl = new URL(path, `${base}/`);
  if (targetUrl.origin !== new URL(base).origin || !targetUrl.pathname.startsWith("/api/service/v1/")) throw new Error("API path escaped the service-account API prefix.");
  const token = await readKeychainToken();
  const stableIdempotencyKey = verb === "POST" ? (idempotencyKey || randomUUID()) : undefined;
  const canRetry = ["GET", "HEAD", "PUT", "DELETE"].includes(verb) || (verb === "POST" && Boolean(stableIdempotencyKey));
  const retries = canRetry ? Math.max(0, Math.min(3, Number(maxRetries) || 0)) : 0;
  const headers = new Headers({ Accept: "application/json", Authorization: `Bearer ${token}` });
  let serializedBody;
  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
    serializedBody = JSON.stringify(body);
  }
  if (stableIdempotencyKey) headers.set("Idempotency-Key", stableIdempotencyKey);

  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      const requestHeaders = new Headers(headers);
      requestHeaders.set("X-Banki-Timestamp", String(Math.floor(Date.now() / 1000)));
      requestHeaders.set("X-Banki-Nonce", randomBytes(24).toString("base64url"));
      response = await fetchImpl(targetUrl, {
        method: verb, headers: requestHeaders, body: serializedBody, signal: AbortSignal.timeout(20_000), redirect: "error",
      });
    } catch (error) {
      if (attempt >= retries) throw new Error(`BankiNews API network request failed: ${error instanceof Error ? error.message : "connection error"}`);
      await delay(Math.min(500 * 2 ** attempt, 4_000));
      continue;
    }

    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : null; }
    catch { throw new BankiNewsApiError(response.status, "invalid_response", "BankiNews returned a non-JSON response."); }
    if (response.ok) return data;
    const error = data?.error ?? {};
    const retryAfterSeconds = Number(response.headers.get("retry-after")) || null;
    if (response.status === 429 && attempt < retries) {
      await delay(Math.min((retryAfterSeconds ?? 1) * 1000, 10_000));
      continue;
    }
    if (response.status >= 500 && attempt < retries) {
      await delay(Math.min(500 * 2 ** attempt, 4_000));
      continue;
    }
    throw new BankiNewsApiError(response.status, error.code || "request_failed", error.message || "BankiNews API request failed.", retryAfterSeconds);
  }
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const command = process.argv[2] || "health";
  if (command === "keychain-check") {
    try {
      await readKeychainToken();
      console.log("BankiNews Keychain item is available to the existing client.");
    } catch (error) {
      console.error(error instanceof Error ? error.message : "BankiNews Keychain item is unavailable.");
      process.exitCode = 1;
    }
  } else {
  const paths = { health: "/health", sources: "/sources", articles: "/articles", rates: "/exchange-rates", stories: "/stories" };
  if (!paths[command]) {
    console.error("Usage: node scripts/bankinews-client.mjs [keychain-check|health|sources|articles|rates|stories]");
    process.exitCode = 2;
  } else {
    try {
      const result = await bankinewsRequest({ path: `/api/service/v1${paths[command]}` });
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      const message = error instanceof BankiNewsApiError
        ? `${error.message} [${error.status}${error.retryAfterSeconds ? `, retry after ${error.retryAfterSeconds}s` : ""}]`
        : error instanceof Error ? error.message : "BankiNews API request failed.";
      console.error(message);
      process.exitCode = 1;
    }
  }
  }
}
