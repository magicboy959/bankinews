import { serviceTokenHashMatches } from "@/lib/auth/service-account-crypto";
import type { ServicePermission } from "@/lib/auth/service-account-permissions";

export function evaluateServiceCredential(input: {
  accountActive: boolean;
  providedTokenHash: string;
  storedTokenHash: string;
  revokedAt: Date | string | null;
  expiresAt: Date | string | null;
  requiredPermission?: ServicePermission;
  granted?: boolean;
  nowMs?: number;
}): "authorized" | "unauthorized" | "forbidden" {
  const nowMs = input.nowMs ?? Date.now();
  if (!input.accountActive || input.revokedAt ||
      (input.expiresAt !== null && new Date(input.expiresAt).getTime() <= nowMs) ||
      !serviceTokenHashMatches(input.providedTokenHash, input.storedTokenHash)) return "unauthorized";
  if (input.requiredPermission && !input.granted) return "forbidden";
  return "authorized";
}

export function isWithinServiceRateLimit(requestCount: number, limit = 60): boolean {
  return Number.isSafeInteger(requestCount) && requestCount >= 0 && requestCount <= limit;
}
