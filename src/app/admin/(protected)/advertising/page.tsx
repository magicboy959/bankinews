import { dbQuery } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { DirectAdvertisingManager } from "@/components/admin/direct-advertising-manager";
import { sellableAdPlacements, supportedAdCurrencies } from "@/lib/advertising";
import { getAdReportRange } from "@/lib/advertising-report";
import { requireRole } from "@/lib/auth/guard";

type OrderRow = DbRow & {
  id: number;
  companyName: string;
  companyType: string;
  contactName: string;
  email: string;
  phone: string;
  campaignName: string;
  placement: string;
  imageUrl: string;
  destinationUrl: string;
  startDate: string;
  endDate: string;
  note: string | null;
  quoteAmount: string | number | null;
  quoteCurrency: string;
  invoiceReference: string | null;
  paymentReference: string | null;
  paymentInstructions: string | null;
  invoiceDeliveryStatus: "not_sent" | "sent" | "failed";
  invoiceSentAt: string | null;
  invoiceDeliveryError: string | null;
  paymentNoticeStatus: "not_sent" | "sent" | "failed";
  paymentNoticeSentAt: string | null;
  paymentNoticeError: string | null;
  status: string;
  advertisementId: number | null;
  createdAt: string;
  paidAt: string | null;
  reportDeliveryStatus: "pending" | "sending" | "sent" | "failed";
  reportSentAt: string | null;
  reportDeliveryError: string | null;
  reportAccessVersion: number;
};

type AdRow = DbRow & {
  id: number;
  advertiserName: string;
  campaignName: string;
  placement: string;
  startDate: string;
  endDate: string;
  status: string;
  impressions: number;
  clicks: number;
  orderId: number | null;
  quoteAmount: string | number | null;
  quoteCurrency: string | null;
};

type RateRow = DbRow & {
  placement: (typeof sellableAdPlacements)[number];
  pricePerDay: number | string;
  currency: string;
  maxConcurrent: number;
  enabled: number | boolean;
};

export default async function AdvertisingAdminPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const params = await searchParams;
  const reportRange = getAdReportRange(params.from, params.to) ?? getAdReportRange()!;
  const admin = await requireRole("administrator");
  const [orders, ads, rates] = await Promise.all([
    dbQuery<OrderRow[]>(
      `SELECT id, company_name AS companyName, company_type AS companyType, contact_name AS contactName,
              email, phone, campaign_name AS campaignName, placement, image_url AS imageUrl,
              destination_url AS destinationUrl, DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate,
              advertiser_note AS note, quote_amount AS quoteAmount, quote_currency AS quoteCurrency,
              invoice_reference AS invoiceReference, payment_reference AS paymentReference,
              payment_instructions AS paymentInstructions, invoice_delivery_status AS invoiceDeliveryStatus,
              invoice_sent_at AS invoiceSentAt, invoice_delivery_error AS invoiceDeliveryError,
              payment_notice_status AS paymentNoticeStatus, payment_notice_sent_at AS paymentNoticeSentAt,
              payment_notice_error AS paymentNoticeError,
              status, advertisement_id AS advertisementId, created_at AS createdAt, paid_at AS paidAt,
              report_delivery_status AS reportDeliveryStatus, report_sent_at AS reportSentAt,
              report_delivery_error AS reportDeliveryError, report_access_version AS reportAccessVersion
       FROM advertising_orders ORDER BY created_at DESC LIMIT 200`
    ),
    dbQuery<AdRow[]>(
      `SELECT a.id, a.advertiser_name AS advertiserName, COALESCE(o.campaign_name, a.advertiser_name) AS campaignName,
              a.placement, DATE_FORMAT(a.start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(a.end_date, '%Y-%m-%d') AS endDate,
              CASE WHEN a.status = 'active' AND a.end_date < CURDATE() THEN 'expired'
                   WHEN a.status = 'active' AND a.start_date > CURDATE() THEN 'scheduled' ELSE a.status END AS status,
              COALESCE(e.impressions, 0) AS impressions, COALESCE(e.clicks, 0) AS clicks,
              a.order_id AS orderId, o.quote_amount AS quoteAmount, o.quote_currency AS quoteCurrency
       FROM advertisements a
       LEFT JOIN advertising_orders o ON o.advertisement_id = a.id
       LEFT JOIN (
         SELECT advertisement_id,
                SUM(event_type = 'impression') AS impressions,
                SUM(event_type = 'click') AS clicks
         FROM advertisement_events
         WHERE created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY advertisement_id
       ) e ON e.advertisement_id = a.id
       WHERE a.start_date <= ? AND a.end_date >= ?
       ORDER BY a.created_at DESC LIMIT 200`,
      [reportRange.from, reportRange.to, reportRange.to, reportRange.from]
    ),
    dbQuery<RateRow[]>(
      `SELECT placement, price_per_day AS pricePerDay, currency,
              max_concurrent_campaigns AS maxConcurrent, enabled
       FROM ad_placement_rates
       WHERE placement IN (${sellableAdPlacements.map(() => "?").join(",")})
         AND currency IN (${supportedAdCurrencies.map(() => "?").join(",")})
       ORDER BY FIELD(placement, ${sellableAdPlacements.map(() => "?").join(",")}),
                FIELD(currency, ${supportedAdCurrencies.map(() => "?").join(",")})`,
      [...sellableAdPlacements, ...supportedAdCurrencies, ...sellableAdPlacements, ...supportedAdCurrencies]
    ),
  ]);
  return <DirectAdvertisingManager orders={orders} ads={ads} rates={rates} reportRange={reportRange} canDeleteRequests={Boolean(admin)} />;
}
