import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { dbQuery } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { isLocale } from "@/lib/i18n/config";
import { verifyAdvertisingReportToken } from "@/lib/advertising-report-access";

export const metadata: Metadata = {
  title: "Private advertising campaign report | Banki News",
  robots: { index: false, follow: false },
};

type Report = DbRow & {
  advertiserName: string;
  campaignName: string;
  placement: string;
  startDate: string;
  endDate: string;
  status: string;
  impressions: number;
  clicks: number;
};
type DailyMetric = DbRow & { day: string; impressions: number; clicks: number };

function dateLabel(value: string, locale: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString(locale === "ar" ? "ar" : "en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
}

export default async function AdvertiserReportPage({ params }: { params: Promise<{ locale: string; token: string }> }) {
  await connection();
  const { locale, token } = await params;
  if (!isLocale(locale)) notFound();
  const verified = verifyAdvertisingReportToken(token);
  if (!verified) notFound();
  const [report] = await dbQuery<Report[]>(
    `SELECT a.advertiser_name AS advertiserName, o.campaign_name AS campaignName,
            a.placement, DATE_FORMAT(a.start_date, '%Y-%m-%d') AS startDate,
            DATE_FORMAT(a.end_date, '%Y-%m-%d') AS endDate,
            CASE WHEN a.status = 'active' AND a.end_date < CURDATE() THEN 'completed'
                 WHEN a.status = 'active' AND a.start_date > CURDATE() THEN 'scheduled' ELSE a.status END AS status,
            COALESCE(e.impressions, 0) AS impressions, COALESCE(e.clicks, 0) AS clicks
     FROM advertising_orders o
     INNER JOIN advertisements a ON a.id = o.advertisement_id
     LEFT JOIN (
       SELECT ev.advertisement_id, SUM(ev.event_type = 'impression') AS impressions,
              SUM(ev.event_type = 'click') AS clicks
       FROM advertisement_events ev
       INNER JOIN advertisements ad ON ad.id = ev.advertisement_id
       WHERE ev.created_at >= ad.start_date AND ev.created_at < DATE_ADD(ad.end_date, INTERVAL 1 DAY)
       GROUP BY ev.advertisement_id
     ) e ON e.advertisement_id = a.id
     WHERE o.id = ? AND o.report_access_version = ? AND o.status IN ('paid','active','completed') LIMIT 1`,
    [verified.orderId, verified.version]
  );
  if (!report) notFound();
  const dailyMetrics = await dbQuery<DailyMetric[]>(
    `SELECT DATE_FORMAT(ev.created_at, '%Y-%m-%d') AS day,
            SUM(ev.event_type = 'impression') AS impressions,
            SUM(ev.event_type = 'click') AS clicks
     FROM advertisement_events ev
     INNER JOIN advertisements ad ON ad.id = ev.advertisement_id
     INNER JOIN advertising_orders o ON o.advertisement_id = ad.id
     WHERE o.id = ? AND ev.created_at >= ad.start_date
       AND ev.created_at < DATE_ADD(ad.end_date, INTERVAL 1 DAY)
     GROUP BY DATE(ev.created_at) ORDER BY day DESC LIMIT 180`,
    [verified.orderId]
  );
  const ar = locale === "ar";
  const impressions = Number(report.impressions);
  const clicks = Number(report.clicks);
  const ctr = impressions ? `${((clicks / impressions) * 100).toFixed(2)}%` : "0.00%";
  const statLabels = ar ? ["مرات الظهور", "النقرات", "معدل النقر"] : ["Impressions", "Clicks", "Click-through rate"];
  const dayLabels = new Map(dailyMetrics.map((row) => [row.day, { impressions: Number(row.impressions), clicks: Number(row.clicks) }]));
  const campaignDays: Array<{ day: string; impressions: number; clicks: number }> = [];
  const firstDay = new Date(`${report.startDate.slice(0, 10)}T00:00:00Z`);
  const lastDay = new Date(`${report.endDate.slice(0, 10)}T00:00:00Z`);
  for (const cursor = new Date(firstDay); cursor <= lastDay; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const day = cursor.toISOString().slice(0, 10);
    const metrics = dayLabels.get(day);
    campaignDays.push({ day, impressions: metrics?.impressions ?? 0, clicks: metrics?.clicks ?? 0 });
  }
  const maxDailyImpressions = Math.max(1, ...campaignDays.map((row) => row.impressions));

  return <article dir={ar ? "rtl" : "ltr"} className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-6 shadow-sm md:p-8">
    <header className="border-b border-[var(--border)] pb-5">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-cyan-700">Banki News · {ar ? "تقرير خاص" : "Private report"}</p>
      <h1 className="mt-2 text-2xl font-black text-[var(--foreground)]">{ar ? "تقرير أداء الحملة الإعلانية" : "Advertising campaign report"}</h1>
      <p className="mt-2 text-sm text-[var(--text-muted)]">{report.campaignName} · {report.advertiserName}</p>
      <p className="mt-1 text-sm text-[var(--text-muted)]">{dateLabel(report.startDate, locale)} – {dateLabel(report.endDate, locale)} · {report.placement.replaceAll("_", " ")} · {report.status}</p>
    </header>
    <div className="grid gap-3 sm:grid-cols-3">
      {[impressions.toLocaleString(locale), clicks.toLocaleString(locale), ctr].map((value, index) => <section key={statLabels[index]} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"><p className="text-xs font-semibold text-[var(--text-muted)]">{statLabels[index]}</p><p className="mt-2 text-2xl font-black text-[var(--foreground)]">{value}</p></section>)}
    </div>
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-black">{ar ? "الأداء اليومي" : "Daily performance"}</h2><p className="text-xs text-[var(--text-muted)]">{ar ? "مرات الظهور والنقرات المسجلة لكل يوم من الحملة." : "Recorded impressions and clicks for each campaign day."}</p></div><a className="rounded border border-[var(--border)] px-3 py-2 text-sm font-semibold text-[var(--foreground)]" href={`/api/advertising/report/${token}/csv`}>{ar ? "تنزيل CSV" : "Download CSV"}</a></div>
      <div className="max-h-[28rem] overflow-auto rounded-xl border border-[var(--border)]">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="sticky top-0 bg-[var(--surface-strong)] text-left"><tr><th className="p-3">{ar ? "التاريخ" : "Date"}</th><th className="p-3">{ar ? "مرات الظهور" : "Impressions"}</th><th className="p-3">{ar ? "النقرات" : "Clicks"}</th><th className="p-3">CTR</th><th className="p-3">{ar ? "المخطط" : "Trend"}</th></tr></thead>
          <tbody>{campaignDays.map((row) => <tr key={row.day} className="border-t border-[var(--border)]"><td className="p-3">{dateLabel(row.day, locale)}</td><td className="p-3">{row.impressions.toLocaleString(locale)}</td><td className="p-3">{row.clicks.toLocaleString(locale)}</td><td className="p-3">{row.impressions ? `${((row.clicks / row.impressions) * 100).toFixed(2)}%` : "0.00%"}</td><td className="p-3"><div className="h-2 w-40 overflow-hidden rounded-full bg-[var(--surface-strong)]" aria-label={`${row.impressions} impressions`}><div className="h-full rounded-full bg-cyan-700" style={{ width: `${(row.impressions / maxDailyImpressions) * 100}%` }} /></div></td></tr>)}</tbody>
        </table>
      </div>
    </section>
    <p className="text-xs leading-5 text-[var(--text-muted)]">{ar ? "يتم تحديث الأرقام مع تسجيل مرات الظهور والنقرات. هذا الرابط خاص ويمكن مشاركته فقط مع فريق حملتك." : "Figures update as impressions and clicks are recorded. This report link is private; share it only with your campaign team."}</p>
  </article>;
}
