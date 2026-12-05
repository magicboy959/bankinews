/** Duplicate detection for discovered stories. Pure functions — unit tested. */
export function normalizeUrlForHash(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return url.trim().toLowerCase();
  }
  parsed.hash = "";
  // Strip common tracking params.
  const params = [...parsed.searchParams.keys()];
  for (const key of params) {
    if (/^(utm_|fbclid|gclid|ref|source)/i.test(key)) {
      parsed.searchParams.delete(key);
    }
  }
  let pathname = parsed.pathname.replace(/\/+$/, "");
  if (pathname === "") pathname = "/";
  let host = parsed.hostname.toLowerCase();
  if (host.startsWith("www.")) host = host.slice(4);
  return `${host}${pathname}${parsed.searchParams.size ? `?${parsed.searchParams.toString()}` : ""}`;
}

import { createHash } from "node:crypto";
export function hashUrl(url: string): string {
  return createHash("sha256").update(normalizeUrlForHash(url)).digest("hex");
}

/** Shingle-based Jaccard similarity on normalized tokens (works for Arabic & English). */
export function titleSimilarity(a: string, b: string): number {
  const tokens = (s: string) =>
    s
      .toLowerCase()
      .replace(/[\u064B-\u0652\u0640]/g, "") // Arabic diacritics/tatweel
      .split(/[^\p{L}\p{N}]+/u)
      .filter((t) => t.length > 2);
  const setA = new Set(tokens(a));
  const setB = new Set(tokens(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) if (setB.has(t)) intersection += 1;
  return intersection / (setA.size + setB.size - intersection);
}

export const DUPLICATE_SIMILARITY_THRESHOLD = 0.72;

export function isLikelyDuplicate(titleA: string, titleB: string): boolean {
  return titleSimilarity(titleA, titleB) >= DUPLICATE_SIMILARITY_THRESHOLD;
}
