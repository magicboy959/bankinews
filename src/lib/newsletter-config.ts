import { dbQuery } from "@/lib/db/query";

export type NewsletterConfig = {
  timeZone: string;
  dailySendTime: string;
  weeklyDay: number;
  weeklySendTime: string;
  automaticGeneration: boolean;
  automaticSending: false;
  maxRecipientsPerCampaign: number;
};

export const DEFAULT_NEWSLETTER_CONFIG: NewsletterConfig = {
  timeZone: "Africa/Khartoum",
  dailySendTime: "07:00",
  weeklyDay: 1,
  weeklySendTime: "07:00",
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
  return {
    timeZone,
    dailySendTime: time(value.dailySendTime, DEFAULT_NEWSLETTER_CONFIG.dailySendTime),
    weeklyDay: Number.isInteger(weeklyDay) && weeklyDay >= 0 && weeklyDay <= 6 ? weeklyDay : DEFAULT_NEWSLETTER_CONFIG.weeklyDay,
    weeklySendTime: time(value.weeklySendTime, DEFAULT_NEWSLETTER_CONFIG.weeklySendTime),
    automaticGeneration: value.automaticGeneration === true,
    // Delivery automation stays off until campaigns have a human approval.
    automaticSending: false,
    maxRecipientsPerCampaign: Number.isInteger(recipientCap) && recipientCap > 0 ? Math.min(recipientCap, 100_000) : DEFAULT_NEWSLETTER_CONFIG.maxRecipientsPerCampaign,
  };
}

export async function getNewsletterConfig() {
  const rows = await dbQuery<{ settingValue: unknown }[]>(`SELECT setting_value AS settingValue FROM settings WHERE setting_key = 'newsletter' LIMIT 1`);
  return parseNewsletterConfig(rows[0]?.settingValue);
}
