import { getNewsletterConfig } from "@/lib/newsletter-config";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { badRequest, ok, unauthorized } from "@/lib/http";
import { generateNewsletterDraft } from "@/lib/newsletter-digests";

const weekDays: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function localClock(timeZone: string, now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    weekday: "short", hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
    weekday: weekDays[values.weekday] ?? -1,
  };
}

function isDue(now: string, configured: string) {
  const [nowHour, nowMinute] = now.split(":").map(Number);
  const [targetHour, targetMinute] = configured.split(":").map(Number);
  const currentMinutes = nowHour * 60 + nowMinute;
  const targetMinutes = targetHour * 60 + targetMinute;
  return currentMinutes >= targetMinutes && currentMinutes < targetMinutes + 30;
}

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get("authorization"), process.env.CRON_SECRET)) return unauthorized();
  const task = new URL(request.url).searchParams.get("task") ?? "scheduled-generation";
  if (task !== "scheduled-generation") return badRequest("Unknown newsletter cron task.");
  const config = await getNewsletterConfig();
  if (!config.automaticGeneration) return ok({ skipped: true, reason: "automatic_generation_disabled" });

  const now = new Date();
  const local = localClock(config.timeZone, now);
  const dailyDue = isDue(local.time, config.dailyGenerationTime);
  const weeklyDue = local.weekday === config.weeklyDay && isDue(local.time, config.weeklyGenerationTime);
  const editions: Array<"daily_digest" | "weekly_report"> = [];
  if (dailyDue) editions.push("daily_digest");
  if (weeklyDue) editions.push("weekly_report");
  const results: Array<{ campaignType: string; locale: string; status: string; campaignId?: number; error?: string }> = [];
  for (const campaignType of editions) {
    for (const locale of ["ar", "en"] as const) {
      try {
        const draft = await generateNewsletterDraft({ campaignType, locale, editionDate: local.date, createdBy: null });
        results.push({ campaignType, locale, status: draft.status, campaignId: draft.campaignId });
      } catch (error) {
        const message = error instanceof Error ? error.message : "generation_failed";
        results.push({ campaignType, locale, status: "failed", error: message.slice(0, 300) });
      }
    }
  }
  return ok({ localDate: local.date, timeZone: config.timeZone, generated: results.length, results });
}
