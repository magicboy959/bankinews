import { requireRole } from "@/lib/auth/guard";
import { dbQuery } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { forbidden, badRequest, serverError } from "@/lib/http";
import { getAdReportRange } from "@/lib/advertising-report";

type ReportRow = DbRow & {
  advertiserName: string;
  campaignName: string;
  placement: string;
  startDate: string;
  endDate: string;
  status: string;
  impressions: number;
  clicks: number;
  quoteAmount: string | number | null;
  quoteCurrency: string | null;
};

function csvCell(value: unknown) {
  let text = value == null ? "" : String(value);
  if (/^[\s]*[=+@\-]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export async function GET(request: Request) {
  const user = await requireRole("editor");
  if (!user) return forbidden();
  const params = new URL(request.url).searchParams;
  const range = getAdReportRange(params.get("from") ?? undefined, params.get("to") ?? undefined);
  if (!range) return badRequest("Choose a valid report period of up to 366 days.");
  try {
    const ads = await dbQuery<ReportRow[]>(
      `SELECT a.advertiser_name AS advertiserName, COALESCE(o.campaign_name, a.advertiser_name) AS campaignName,
              a.placement, DATE_FORMAT(a.start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(a.end_date, '%Y-%m-%d') AS endDate,
              CASE WHEN a.status = 'active' AND a.end_date < CURDATE() THEN 'expired'
                   WHEN a.status = 'active' AND a.start_date > CURDATE() THEN 'scheduled' ELSE a.status END AS status,
              COALESCE(e.impressions, 0) AS impressions, COALESCE(e.clicks, 0) AS clicks,
              o.quote_amount AS quoteAmount, o.quote_currency AS quoteCurrency
       FROM advertisements a
       LEFT JOIN advertising_orders o ON o.advertisement_id = a.id
       LEFT JOIN (
         SELECT advertisement_id, SUM(event_type = 'impression') AS impressions, SUM(event_type = 'click') AS clicks
         FROM advertisement_events WHERE created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY advertisement_id
       ) e ON e.advertisement_id = a.id
       WHERE a.start_date <= ? AND a.end_date >= ?
       ORDER BY a.created_at DESC LIMIT 200`,
      [range.from, range.to, range.to, range.from]
    );
    const rows = [
      ["Advertiser", "Campaign", "Placement", "Campaign start", "Campaign end", "Status", "Impressions", "Clicks", "CTR", "Quote amount", "Currency"],
      ...ads.map((ad) => [ad.advertiserName, ad.campaignName, ad.placement, ad.startDate, ad.endDate, ad.status, ad.impressions, ad.clicks, ad.impressions ? `${((ad.clicks / ad.impressions) * 100).toFixed(2)}%` : "0.00%", ad.quoteAmount, ad.quoteCurrency]),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="bankinews-ads-${range.from}-to-${range.to}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return serverError("Unable to export the advertising report.");
  }
}
