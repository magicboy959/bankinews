import { dbQuery } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { verifyAdvertisingReportToken } from "@/lib/advertising-report-access";

type CampaignRow = DbRow & { startDate: string; endDate: string };
type DailyMetric = DbRow & { day: string; impressions: number; clicks: number };

function csvCell(value: unknown) {
  let text = value == null ? "" : String(value);
  if (/^[\s]*[=+@\-]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const verified = verifyAdvertisingReportToken(token);
  if (!verified) return new Response("Not found", { status: 404 });
  try {
    const [campaign] = await dbQuery<CampaignRow[]>(
      `SELECT DATE_FORMAT(a.start_date, '%Y-%m-%d') AS startDate,
              DATE_FORMAT(a.end_date, '%Y-%m-%d') AS endDate
       FROM advertising_orders o INNER JOIN advertisements a ON a.id = o.advertisement_id
       WHERE o.id = ? AND o.report_access_version = ? AND o.status IN ('paid','active','completed') LIMIT 1`,
      [verified.orderId, verified.version]
    );
    if (!campaign) return new Response("Not found", { status: 404 });
    const dailyMetrics = await dbQuery<DailyMetric[]>(
      `SELECT DATE_FORMAT(ev.created_at, '%Y-%m-%d') AS day,
              SUM(ev.event_type = 'impression') AS impressions,
              SUM(ev.event_type = 'click') AS clicks
       FROM advertisement_events ev
       INNER JOIN advertisements ad ON ad.id = ev.advertisement_id
       INNER JOIN advertising_orders o ON o.advertisement_id = ad.id
       WHERE o.id = ? AND ev.created_at >= ad.start_date
         AND ev.created_at < DATE_ADD(ad.end_date, INTERVAL 1 DAY)
       GROUP BY DATE(ev.created_at) ORDER BY day LIMIT 180`,
      [verified.orderId]
    );
    const metricsByDay = new Map(dailyMetrics.map((row) => [row.day, { impressions: Number(row.impressions), clicks: Number(row.clicks) }]));
    const rows: unknown[][] = [["Date", "Impressions", "Clicks", "CTR"]];
    const start = new Date(`${campaign.startDate.slice(0, 10)}T00:00:00Z`);
    const end = new Date(`${campaign.endDate.slice(0, 10)}T00:00:00Z`);
    for (const cursor = start; cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      const day = cursor.toISOString().slice(0, 10);
      const { impressions, clicks } = metricsByDay.get(day) ?? { impressions: 0, clicks: 0 };
      rows.push([day, impressions, clicks, impressions ? `${((clicks / impressions) * 100).toFixed(2)}%` : "0.00%"]);
    }
    const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="bankinews-campaign-report-${campaign.startDate}-to-${campaign.endDate}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return new Response("Unable to export report", { status: 500 });
  }
}
