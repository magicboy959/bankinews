import { dbTransaction } from "@/lib/db/query";
import { exchangeRateSchema } from "@/lib/validation/schemas";
import { badRequest, notFound, ok, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse } from "@/lib/auth/service-account";

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "exchange_rates:manage"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  const { id } = await context.params;
  if (!/^\d{1,20}$/.test(id)) return badRequest("Invalid rate ID.");
  try {
    const parsed = exchangeRateSchema.safeParse(await request.json());
    if (!parsed.success) return badRequest("Invalid rate observation.", parsed.error.flatten());
    const d = parsed.data;
    const updated = await dbTransaction(async ({ execute }) => {
      const result = await execute(
        `UPDATE exchange_rates SET currency_name = ?, currency_code = ?, official_buy = ?, official_sell = ?,
           parallel_buy = ?, parallel_sell = ?, rate_date = ?, source = ?, notes = ?, updated_at = NOW()
         WHERE id = ? AND deleted_at IS NULL`,
        [d.currencyName, d.currencyCode, d.officialBuy ?? null, d.officialSell ?? null,
          d.parallelBuy ?? null, d.parallelSell ?? null, d.rateDate, d.source, d.notes ?? null, id],
      );
      return result.affectedRows > 0;
    });
    if (!updated) return notFound("Rate observation not found.");
    await logServiceAccountEvent(actor, "exchange_rate_updated", { entityType: "exchange_rate", entityId: Number(id) });
    return ok({ id: Number(id) });
  } catch { return serverError("Unable to update exchange-rate observation."); }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "exchange_rates:manage"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  const { id } = await context.params;
  if (!/^\d{1,20}$/.test(id)) return badRequest("Invalid rate ID.");
  try {
    const deleted = await dbTransaction(async ({ execute }) => {
      const result = await execute(`UPDATE exchange_rates SET deleted_at = NOW(), updated_at = NOW() WHERE id = ? AND deleted_at IS NULL`, [id]);
      return result.affectedRows > 0;
    });
    if (!deleted) return notFound("Rate observation not found.");
    await logServiceAccountEvent(actor, "exchange_rate_deleted", { entityType: "exchange_rate", entityId: Number(id) });
    return ok({ id: Number(id), deleted: true });
  } catch { return serverError("Unable to delete exchange-rate observation."); }
}
