import { z } from "zod";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";
import { parseOperationalSettingUpdate } from "@/lib/auth/service-operations-policy";
import { dbQuery, dbTransaction } from "@/lib/db/query";
import { badRequest, notFound, ok, serverError } from "@/lib/http";

function record(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try { const parsed: unknown = JSON.parse(value); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}; }
    catch { return {}; }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function safeSetting(key: string, value: unknown) {
  const config = record(value);
  if (key === "banki_ai") {
    const schedules = record(config.schedules);
    return { maxStoriesPerRun: config.maxStoriesPerRun, schedules: { discoveryCron: schedules.discoveryCron, workerCron: schedules.workerCron } };
  }
  const timeZone = "Asia/Dubai";
  return {
    timeZone,
    dailyGenerationTime: config.dailyGenerationTime ?? "08:00",
    dailyDeliveryTime: config.dailyDeliveryTime ?? "09:00",
    weeklyDay: config.weeklyDay,
    weeklyGenerationTime: config.weeklyGenerationTime,
  };
}

export async function GET(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "settings:manage"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  try {
    const rows = await dbQuery<{ settingKey: string; settingValue: unknown }[]>(
      `SELECT setting_key AS settingKey, setting_value AS settingValue FROM settings
       WHERE setting_key IN ('banki_ai', 'newsletter') ORDER BY setting_key`,
    );
    const data = Object.fromEntries(rows.map((row) => [row.settingKey, safeSetting(row.settingKey, row.settingValue)]));
    await logServiceAccountEvent(actor, "operational_settings_read", { metadata: { keys: Object.keys(data) } });
    return ok(data);
  } catch { return serverError("Unable to read approved operational settings."); }
}

export async function PUT(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "settings:manage"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  try {
    const body = z.object({ settingKey: z.string().max(160), settingValue: z.unknown() }).safeParse(await request.json());
    if (!body.success) return badRequest("Invalid operational setting request.");
    const update = parseOperationalSettingUpdate(body.data.settingKey, body.data.settingValue);
    if (!update) return badRequest("Setting key or fields are outside the service-account allowlist.");
    return await withServiceIdempotency(actor, request, update, async () => {
      const saved = await dbTransaction(async ({ query, execute }) => {
        const rows = await query<{ settingValue: unknown }[]>(
          `SELECT setting_value AS settingValue FROM settings WHERE setting_key = ? LIMIT 1 FOR UPDATE`, [update.key],
        );
        if (!rows[0]) return false;
        const current = record(rows[0].settingValue);
        let merged: Record<string, unknown>;
        if (update.key === "banki_ai") {
          const currentSchedules = record(current.schedules);
          const next = update.value;
          merged = { ...current };
          if (next.maxStoriesPerRun !== undefined) merged.maxStoriesPerRun = next.maxStoriesPerRun;
          if (next.schedules) merged.schedules = { ...currentSchedules, ...next.schedules };
        } else {
          merged = { ...current, ...update.value, timeZone: "Asia/Dubai" };
        }
        await execute(`UPDATE settings SET setting_value = CAST(? AS JSON), updated_at = NOW() WHERE setting_key = ?`, [JSON.stringify(merged), update.key]);
        return true;
      });
      if (!saved) return notFound("Operational setting record is not configured.");
      await logServiceAccountEvent(actor, "operational_settings_updated", {
        entityType: "settings", metadata: { key: update.key, fields: Object.keys(update.value) },
      });
      return ok({ updated: true, settingKey: update.key, fields: Object.keys(update.value) });
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Unable to update approved operational settings.");
  }
}
