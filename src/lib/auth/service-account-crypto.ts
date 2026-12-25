import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const TOKEN_PREFIX = "bnk_live_";

export type GeneratedServiceToken = {
  tokenId: string;
  token: string;
  tokenHash: string;
  tokenHint: string;
};

export function hashServiceTokenSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function generateServiceToken(tokenId: string): GeneratedServiceToken {
  const secret = randomBytes(32).toString("base64url");
  return {
    tokenId,
    token: `${TOKEN_PREFIX}${tokenId}.${secret}`,
    tokenHash: hashServiceTokenSecret(secret),
    tokenHint: `${TOKEN_PREFIX}${tokenId.slice(0, 8)}…`,
  };
}

export function parseServiceToken(value: string): { tokenId: string; tokenHash: string } | null {
  if (value.length > 200) return null;
  const match = /^bnk_live_([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i.exec(value);
  if (!match) return null;
  return { tokenId: match[1], tokenHash: hashServiceTokenSecret(match[2]) };
}

export function serviceTokenHashMatches(providedHash: string, storedHash: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(providedHash) || !/^[a-f0-9]{64}$/i.test(storedHash)) return false;
  return timingSafeEqual(Buffer.from(providedHash, "hex"), Buffer.from(storedHash, "hex"));
}
