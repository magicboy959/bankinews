import { z } from "zod";
import { dbTransaction } from "@/lib/db/query";
import { badRequest, notFound, ok, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";

const updateSchema = z.object({
  isEnabled: z.literal(false).optional(),
  pollingIntervalMinutes: z.number().int().min(15).max(1440).optional(),
}).refine((value) => Object.keys(value).length > 0, "At least one supported field is required.");

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "sources:manage"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  const { id } = await context.params;
  if (!/^\d{1,20}$/.test(id)) return badRequest("Invalid source id.");
  try {
    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) return badRequest("Invalid source update.", parsed.error.flatten());
    return await withServiceIdempotency(actor, request, { id, ...parsed.data }, async () => {
      const changed = await dbTransaction(async ({ query, execute }) => {
        const rows = await query<{ id: number }[]>(`SELECT id FROM ai_sources WHERE id = ? LIMIT 1 FOR UPDATE`, [id]);
        if (!rows[0]) return false;
        const fields: string[] = [];
        const values: Array<string | number> = [];
        if (parsed.data.isEnabled === false) fields.push("is_enabled = 0");
        if (parsed.data.pollingIntervalMinutes !== undefined) {
          fields.push("polling_interval_minutes = ?");
          values.push(parsed.data.pollingIntervalMinutes);
        }
        if (fields.length) await execute(`UPDATE ai_sources SET ${fields.join(", ")}, updated_at = NOW() WHERE id = ?`, [...values, id]);
        return true;
      });
      if (!changed) return notFound("Source not found.");
      await logServiceAccountEvent(actor, "source_operational_settings_updated", {
        entityType: "ai_sources", entityId: Number(id), metadata: { fields: Object.keys(parsed.data) },
      });
      return ok({ sourceId: Number(id), updated: Object.keys(parsed.data) });
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Unable to update source.");
  }
}
