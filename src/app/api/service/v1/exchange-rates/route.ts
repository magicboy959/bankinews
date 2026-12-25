import { dbQuery, dbTransaction } from "@/lib/db/query";
import { exchangeRateSchema } from "@/lib/validation/schemas";
import { badRequest, created, ok, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";

export async function GET(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "exchange_rates:read"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  try {
    const rows = await dbQuery(
      `SELECT id, currency_name AS currencyName, currency_code AS currencyCode,
              official_buy AS officialBuy, official_sell AS officialSell,
              parallel_buy AS parallelBuy, parallel_sell AS parallelSell,
              rate_date AS rateDate, source, notes
       FROM exchange_rates WHERE deleted_at IS NULL
       ORDER BY rate_date DESC, id DESC LIMIT 365`,
    );
    await logServiceAccountEvent(actor, "exchange_rates_read", { metadata: { count: rows.length } });
    return ok(rows);
  } catch { return serverError("Unable to read exchange rates."); }
}

export async function POST(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "exchange_rates:manage"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  try {
    const parsed = exchangeRateSchema.safeParse(await request.json());
    if (!parsed.success) return badRequest("Invalid rate observation.", parsed.error.flatten());
    const d = parsed.data;
    return await withServiceIdempotency(actor, request, d, async () => {
      const id = await dbTransaction(async ({ execute }) => {
        const result = await execute(
          `INSERT INTO exchange_rates
             (currency_name, currency_code, official_buy, official_sell, parallel_buy, parallel_sell,
              rate_date, source, notes, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NOW(), NOW())`,
          [d.currencyName, d.currencyCode, d.officialBuy ?? null, d.officialSell ?? null,
            d.parallelBuy ?? null, d.parallelSell ?? null, d.rateDate, d.source, d.notes ?? null],
        );
        return Number(result.insertId);
      });
      await logServiceAccountEvent(actor, "exchange_rate_created", { entityType: "exchange_rate", entityId: id });
      return created({ id });
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Unable to create exchange-rate observation.");
  }
}
