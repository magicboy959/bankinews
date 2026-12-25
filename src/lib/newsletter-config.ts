import { dbQuery } from "@/lib/db/query";

export type NewsletterConfig = {
  timeZone: string;
  dailyGenerationTime: string;
  dailyDeliveryTime: string;
  weeklyDay: number;
  weeklyGenerationTime: string;
  automaticGeneration: boolean;
  automaticSending: boolean;
  maxRecipientsPerCampaign: number;
};

export const DEFAULT_NEWSLETTER_CONFIG: NewsletterConfig = {
  timeZone: "Asia/Dubai",
  dailyGenerationTime: "08:00",
  dailyDeliveryTime: "09:00",
  weeklyDay: 1,
  weeklyGenerationTime: "07:00",
  automaticGeneration: false,
  automaticSending: false,
  maxRecipientsPerCampaign: 2000,
};

export function parseNewsletterConfig(raw: unknown): NewsletterConfig {
  let value: Record<string, unknown> = {};
  if (typeof raw === "string") {
    try { value = JSON.parse(raw) as Record<string, unknown>; } catch { value = {}; }
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    value = raw as Record<string, unknown>;
  }
  const timeZone = typeof value.timeZone === "string" && value.timeZone.trim() ? value.timeZone.trim() : DEFAULT_NEWSLETTER_CONFIG.timeZone;
  const time = (input: unknown, fallback: string) => typeof input === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(input) ? input : fallback;
  const weeklyDay = Number(value.weeklyDay);
  const recipientCap = Number(value.maxRecipientsPerCampaign);
  // Read legacy settings during rollout; the old dailySendTime controlled generation only.
  const legacyDailyTime = value.dailySendTime;
  const legacyWeeklyTime = value.weeklySendTime;
  return {
    timeZone,
    dailyGenerationTime: time(value.dailyGenerationTime, time(legacyDailyTime, DEFAULT_NEWSLETTER_CONFIG.dailyGenerationTime)),
    dailyDeliveryTime: time(value.dailyDeliveryTime, DEFAULT_NEWSLETTER_CONFIG.dailyDeliveryTime),
    weeklyDay: Number.isInteger(weeklyDay) && weeklyDay >= 0 && weeklyDay <= 6 ? weeklyDay : DEFAULT_NEWSLETTER_CONFIG.weeklyDay,
    weeklyGenerationTime: time(value.weeklyGenerationTime, time(legacyWeeklyTime, DEFAULT_NEWSLETTER_CONFIG.weeklyGenerationTime)),
    automaticGeneration: value.automaticGeneration === true,
    automaticSending: value.automaticSending === true,
    maxRecipientsPerCampaign: Number.isInteger(recipientCap) && recipientCap > 0 ? Math.min(recipientCap, 100_000) : DEFAULT_NEWSLETTER_CONFIG.maxRecipientsPerCampaign,
  };
}

export async function getNewsletterConfig() {
  const rows = await dbQuery<{ settingValue: unknown }[]>(`SELECT setting_value AS settingValue FROM settings WHERE setting_key = 'newsletter' LIMIT 1`);
  return parseNewsletterConfig(rows[0]?.settingValue);
}
