import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export type NewsletterTokenPurpose = "confirm" | "preferences";

function getSecret() {
  const secret = process.env.NEWSLETTER_TOKEN_SECRET?.trim() || process.env.AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) throw new Error("NEWSLETTER_TOKEN_SECRET or a 32-character AUTH_SECRET is required.");
  return secret;
}

function signature(payload: string) {
  return createHmac("sha256", getSecret()).update(payload).digest("base64url");
}

export function hashNewsletterToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function createNewsletterToken(
  subscriberId: number,
  purpose: NewsletterTokenPurpose,
  expiresInSeconds = 24 * 60 * 60,
  nowMs = Date.now(),
) {
  const expiresAt = Math.floor(nowMs / 1000) + expiresInSeconds;
  const nonce = randomBytes(24).toString("base64url");
  const signedPayload = `newsletter:${purpose}:${subscriberId}:${expiresAt}:${nonce}`;
  return { token: `${expiresAt}.${nonce}.${signature(signedPayload)}`, expiresAt: new Date(expiresAt * 1000) };
}

export function verifyNewsletterToken(
  subscriberId: number,
  purpose: NewsletterTokenPurpose,
  token: string,
  nowMs = Date.now(),
) {
  const parts = token.split(".");
  if (parts.length !== 3 || !/^\d+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{32}$/.test(parts[1])) return false;
  const expiresAt = Number(parts[0]);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(nowMs / 1000)) return false;
  const expected = Buffer.from(signature(`newsletter:${purpose}:${subscriberId}:${expiresAt}:${parts[1]}`));
  const supplied = Buffer.from(parts[2]);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export function newsletterTokenUrl(path: string, subscriberId: number, token: string) {
  const base = (process.env.NEWSLETTER_BASE_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://www.bankinews.com").replace(/\/$/, "");
  const url = new URL(path, `${base}/`);
  url.searchParams.set("id", String(subscriberId));
  url.searchParams.set("token", token);
  return url.toString();
}

export function matchesNewsletterTokenHash(token: string, storedHash: string | null) {
  if (!storedHash) return false;
  const expected = Buffer.from(hashNewsletterToken(token), "hex");
  const stored = Buffer.from(storedHash, "hex");
  return expected.length === stored.length && timingSafeEqual(expected, stored);
}

/** Durable, privacy-preserving fixed-window rate limit keyed by a secret hash. */
export function hashNewsletterRequestKey(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const clientIp = forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
  return createHmac("sha256", getSecret()).update(`newsletter-request:${clientIp}`).digest("hex");
}
