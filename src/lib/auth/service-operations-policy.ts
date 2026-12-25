export type ServiceSideEffect = "article_publish" | "newsletter_send";

const SIDE_EFFECT_FLAGS: Record<ServiceSideEffect, string> = {
  article_publish: "BANKINEWS_SERVICE_ARTICLE_PUBLISH_ENABLED",
  newsletter_send: "BANKINEWS_SERVICE_NEWSLETTER_SEND_ENABLED",
};

/** Side-effectful service operations are disabled unless an operator explicitly opts in. */
export function isServiceSideEffectEnabled(
  operation: ServiceSideEffect,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env[SIDE_EFFECT_FLAGS[operation]]?.trim().toLowerCase() === "true";
}

export function serviceNewsletterBatchSize(env: Record<string, string | undefined> = process.env): number {
  const parsed = Number(env.BANKINEWS_SERVICE_NEWSLETTER_BATCH_SIZE ?? 10);
  if (!Number.isInteger(parsed) || parsed < 1) return 10;
  return Math.min(parsed, 25);
}

export type OperationalSettingUpdate =
  | { key: "banki_ai"; value: { maxStoriesPerRun?: number; schedules?: { discoveryCron?: string; workerCron?: string } } }
  | { key: "newsletter"; value: { dailyGenerationTime?: string; dailyDeliveryTime?: string; weeklyDay?: number; weeklyGenerationTime?: string } };

const cronPattern = /^(?:\*|[0-5]?\d)(?:-(?:[0-5]?\d))?(?:\/[1-9]\d?)?(?:,(?:\*|[0-5]?\d)(?:-(?:[0-5]?\d))?(?:\/[1-9]\d?)?)*\s+(?:\*|[01]?\d|2[0-3])(?:-(?:[01]?\d|2[0-3]))?(?:\/[1-9]\d?)?(?:,(?:\*|[01]?\d|2[0-3])(?:-(?:[01]?\d|2[0-3]))?(?:\/[1-9]\d?)?)*\s+(?:\*|[1-3]?\d|\*)(?:-(?:[1-3]?\d))?(?:\/[1-9]\d?)?\s+(?:\*|[1-9]|1[0-2])(?:-(?:[1-9]|1[0-2]))?(?:\/[1-9]\d?)?\s+(?:\*|[0-7])(?:-(?:[0-7]))?(?:\/[1-9]\d?)?$/;
const clockPattern = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Reject unknown keys and security/credential settings instead of silently passing them through. */
export function parseOperationalSettingUpdate(key: unknown, value: unknown): OperationalSettingUpdate | null {
  if (!isRecord(value)) return null;
  if (key === "banki_ai") {
    const result: Extract<OperationalSettingUpdate, { key: "banki_ai" }> = { key: "banki_ai", value: {} };
    if (Object.keys(value).some((field) => !["maxStoriesPerRun", "schedules"].includes(field))) return null;
    if ("maxStoriesPerRun" in value) {
      if (!Number.isInteger(value.maxStoriesPerRun) || Number(value.maxStoriesPerRun) < 1 || Number(value.maxStoriesPerRun) > 8) return null;
      result.value.maxStoriesPerRun = Number(value.maxStoriesPerRun);
    }
    if ("schedules" in value) {
      if (!isRecord(value.schedules) || Object.keys(value.schedules).some((field) => !["discoveryCron", "workerCron"].includes(field))) return null;
      const schedules: NonNullable<typeof result.value.schedules> = {};
      for (const field of ["discoveryCron", "workerCron"] as const) {
        if (!(field in value.schedules)) continue;
        const schedule = value.schedules[field];
        if (typeof schedule !== "string" || schedule.length > 100 || !cronPattern.test(schedule)) return null;
        schedules[field] = schedule;
      }
      if (Object.keys(schedules).length === 0) return null;
      result.value.schedules = schedules;
    }
    return Object.keys(result.value).length ? result : null;
  }
  if (key === "newsletter") {
    const result: Extract<OperationalSettingUpdate, { key: "newsletter" }> = { key: "newsletter", value: {} };
    const allowed = ["dailyGenerationTime", "dailyDeliveryTime", "weeklyDay", "weeklyGenerationTime"];
    if (Object.keys(value).some((field) => !allowed.includes(field))) return null;
    for (const field of ["dailyGenerationTime", "dailyDeliveryTime", "weeklyGenerationTime"] as const) {
      if (!(field in value)) continue;
      if (typeof value[field] !== "string" || !clockPattern.test(value[field] as string)) return null;
      result.value[field] = value[field] as string;
    }
    if ("weeklyDay" in value) {
      if (!Number.isInteger(value.weeklyDay) || Number(value.weeklyDay) < 0 || Number(value.weeklyDay) > 6) return null;
      result.value.weeklyDay = Number(value.weeklyDay);
    }
    return Object.keys(result.value).length ? result : null;
  }
  return null;
}
