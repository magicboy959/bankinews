import { createHmac, timingSafeEqual } from "node:crypto";

function getSecret() {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret) throw new Error("AUTH_SECRET is required for advertiser report links.");
  return secret;
}

function signature(orderId: number, version: number, expiresAt: number) {
  const payload = `${orderId}:${version}:${expiresAt}`;
  return createHmac("sha256", getSecret()).update(payload).digest("hex");
}

export function buildAdvertisingReportToken(order: { id: number; endDate: string; reportAccessVersion: number }) {
  const endTime = Date.parse(`${order.endDate.slice(0, 10)}T23:59:59Z`);
  if (!Number.isFinite(endTime)) throw new Error("Invalid advertising campaign end date.");
  const expiresAt = Math.floor(endTime / 1000) + 365 * 24 * 60 * 60;
  return `${order.id}.${order.reportAccessVersion}.${expiresAt}.${signature(order.id, order.reportAccessVersion, expiresAt)}`;
}

export function verifyAdvertisingReportToken(token: string) {
  const match = /^(\d{1,15})\.(\d{1,10})\.(\d{10})\.([a-f0-9]{64})$/.exec(token);
  if (!match) return null;
  const orderId = Number(match[1]);
  const version = Number(match[2]);
  const expiresAt = Number(match[3]);
  if (!Number.isSafeInteger(orderId) || orderId < 1 || !Number.isSafeInteger(version) || version < 1 || expiresAt <= Math.floor(Date.now() / 1000)) return null;
  try {
    const expected = Buffer.from(signature(orderId, version, expiresAt), "hex");
    const actual = Buffer.from(match[4], "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    return { orderId, version, expiresAt };
  } catch {
    return null;
  }
}
