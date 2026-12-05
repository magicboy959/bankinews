import type { DbRow } from "@/lib/db/pool";

type QueryFn = <T = DbRow[]>(sql: string, params?: Array<string | number | boolean | Date | Buffer | null>) => Promise<T>;
type RateRow = DbRow & { pricePerDay: number | string; currency: string; maxConcurrent: number; enabled: number | boolean };
type CountRow = DbRow & { count: number | string };

export async function getAdPlacementCapacity(
  query: QueryFn,
  placement: string,
  startDate: string,
  endDate: string,
  excludeOrderId = 0,
  currency = "USD"
) {
  const rates = await query<RateRow[]>(
    `SELECT price_per_day AS pricePerDay, currency, max_concurrent_campaigns AS maxConcurrent, enabled
     FROM ad_placement_rates WHERE placement = ? AND currency = ? LIMIT 1 FOR UPDATE`,
    [placement, currency]
  );
  const rate = rates[0];
  if (!rate || !rate.enabled) {
    return { available: false, configured: false, concurrent: 0, maxConcurrent: 0, pricePerDay: 0, currency: "USD" };
  }

  const orders = await query<CountRow[]>(
    `SELECT COUNT(*) AS count FROM advertising_orders
     WHERE placement = ? AND id <> ? AND start_date <= ? AND end_date >= ?
       AND (status = 'active' OR (status IN ('pending_review','awaiting_payment') AND updated_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)))`,
    [placement, excludeOrderId, endDate, startDate]
  );
  const legacyAds = await query<CountRow[]>(
    `SELECT COUNT(*) AS count FROM advertisements
     WHERE placement = ? AND order_id IS NULL AND status = 'active' AND start_date <= ? AND end_date >= ?`,
    [placement, endDate, startDate]
  );
  const concurrent = Number(orders[0]?.count ?? 0) + Number(legacyAds[0]?.count ?? 0);
  const maxConcurrent = Number(rate.maxConcurrent);
  return {
    available: concurrent < maxConcurrent,
    configured: true,
    concurrent,
    maxConcurrent,
    pricePerDay: Number(rate.pricePerDay),
    currency: rate.currency,
  };
}
