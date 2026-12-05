import { dbQuery } from "@/lib/db/query";

export type BankiAiSettings = {
  shadowMode: boolean;
  autoPublishEnabled: boolean;
  dailyBudgetUsd: number;
  monthlyBudgetUsd: number;
  perStoryCostLimitUsd: number;
  maxCallsPerStory: number;
  pauseWhenBudgetExceeded: boolean;
  maxStoriesPerRun: number;
  discoveryModel: string;
  researchModel: string;
  draftingModel: string;
  translateModel: string;
  schedules: { discoveryCron: string; workerCron: string };
};

export const DEFAULT_AI_SETTINGS: BankiAiSettings = {
  shadowMode: true,
  autoPublishEnabled: false,
  dailyBudgetUsd: 2,
  monthlyBudgetUsd: 30,
  perStoryCostLimitUsd: 0.4,
  maxCallsPerStory: 12,
  pauseWhenBudgetExceeded: true,
  maxStoriesPerRun: 8,
  discoveryModel: "gpt-4o-mini",
  researchModel: "gpt-4o",
  draftingModel: "gpt-4o-mini",
  translateModel: "gpt-4o-mini",
  schedules: { discoveryCron: "*/30 * * * *", workerCron: "*/5 * * * *" },
};

const SETTING_KEY = "banki_ai";

function num(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function bool(value: unknown, fallback: boolean) {
  return typeof value === "boolean" ? value : fallback;
}
function str(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export function parseAiSettings(raw: unknown): BankiAiSettings {
  const value = (raw ?? {}) as Record<string, unknown>;
  const schedulesRaw = (value.schedules ?? {}) as Record<string, unknown>;
  return {
    shadowMode: bool(value.shadowMode, true),
    autoPublishEnabled: bool(value.autoPublishEnabled, false),
    dailyBudgetUsd: num(value.dailyBudgetUsd, 2),
    monthlyBudgetUsd: num(value.monthlyBudgetUsd, 30),
    perStoryCostLimitUsd: num(value.perStoryCostLimitUsd, 0.4),
    maxCallsPerStory: num(value.maxCallsPerStory, 12),
    pauseWhenBudgetExceeded: bool(value.pauseWhenBudgetExceeded, true),
    maxStoriesPerRun: num(value.maxStoriesPerRun, 8),
    discoveryModel: str(value.discoveryModel, "gpt-4o-mini"),
    researchModel: str(value.researchModel, "gpt-4o"),
    draftingModel: str(value.draftingModel, "gpt-4o-mini"),
    translateModel: str(value.translateModel, "gpt-4o-mini"),
    schedules: {
      discoveryCron: str(schedulesRaw.discoveryCron, "*/30 * * * *"),
      workerCron: str(schedulesRaw.workerCron, "*/5 * * * *"),
    },
  };
}

export async function getAiSettings(): Promise<BankiAiSettings> {
  try {
    const rows = await dbQuery<{ settingValue: unknown }[]>(
      `SELECT setting_value AS settingValue FROM settings WHERE setting_key = ? LIMIT 1`,
      [SETTING_KEY]
    );
    return parseAiSettings(rows[0]?.settingValue ?? {});
  } catch {
    return DEFAULT_AI_SETTINGS;
  }
}

export function isOpenAiConfigured(): boolean {
  const key = process.env.OPENAI_API_KEY?.trim() ?? "";
  return Boolean(key && key !== "replace_me");
}
