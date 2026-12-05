import { adPlacementLabels, type SellableAdPlacement } from "@/lib/advertising";
import { sendSmtpEmail } from "@/lib/email/smtp";
import { buildAdvertisingReportToken } from "@/lib/advertising-report-access";

export type AdvertisingEmailOrder = {
  id: number;
  companyName: string;
  contactName: string;
  email: string;
  campaignName: string;
  placement: SellableAdPlacement;
  destinationUrl: string;
  startDate: string;
  endDate: string;
  quoteAmount: number | string;
  quoteCurrency: string;
  invoiceReference: string;
  paymentReference: string | null;
  paymentInstructions: string | null;
  reportAccessVersion: number;
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function dateLabel(value: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
}

function invoiceContent(order: AdvertisingEmailOrder) {
  const amount = Number(order.quoteAmount).toFixed(2);
  const placement = adPlacementLabels[order.placement].en;
  const instructionsHtml = escapeHtml(order.paymentInstructions || "").replace(/\r?\n/g, "<br>");
  const html = `
    <div style="margin:0;background:#f1f5f9;padding:24px;font-family:Arial,sans-serif;color:#0f172a">
      <div style="max-width:680px;margin:0 auto;background:#fff;border:1px solid #dbe3ee;border-radius:12px;overflow:hidden">
        <div style="background:#0A2342;padding:22px 26px;color:#fff"><div style="font-size:11px;letter-spacing:2px;color:#a5f3fc">BANKI NEWS · DIRECT ADVERTISING</div><h1 style="margin:8px 0 0;font-size:24px">Advertising invoice</h1></div>
        <div style="padding:24px 26px;line-height:1.6">
          <p>Hello ${escapeHtml(order.contactName)},</p>
          <p>Thank you for booking with Banki News. Please use the invoice details below to pay by bank transfer. Your banner will run after payment is confirmed.</p>
          <table style="width:100%;border-collapse:collapse;margin:20px 0">
            ${invoiceRow("Invoice reference", order.invoiceReference)}
            ${invoiceRow("Advertiser", order.companyName)}
            ${invoiceRow("Campaign", order.campaignName)}
            ${invoiceRow("Placement", placement)}
            ${invoiceRow("Campaign dates", `${dateLabel(order.startDate)} – ${dateLabel(order.endDate)}`)}
            ${invoiceRow("Destination", order.destinationUrl, true)}
          </table>
          <div style="padding:16px;background:#eff6ff;border-radius:8px"><span style="font-size:12px;color:#475569">AMOUNT DUE</span><div style="font-size:26px;font-weight:700;color:#0A2342">${escapeHtml(order.quoteCurrency)} ${escapeHtml(amount)}</div></div>
          <h2 style="margin:24px 0 8px;font-size:16px">Bank transfer instructions</h2>
          <div style="padding:14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;white-space:normal">${instructionsHtml}</div>
          <p style="margin-top:22px;font-size:12px;color:#64748b">Please reply to this email with the transfer reference after payment. This invoice is for the campaign listed above and does not guarantee delivery until payment is confirmed.</p>
          <p style="margin-top:24px">Regards,<br><strong>Banki News Advertising Team</strong></p>
        </div>
      </div>
    </div>`;
  const text = [
    "BANKI NEWS — ADVERTISING INVOICE",
    `Invoice reference: ${order.invoiceReference}`,
    `Advertiser: ${order.companyName}`,
    `Campaign: ${order.campaignName}`,
    `Placement: ${placement}`,
    `Dates: ${dateLabel(order.startDate)} – ${dateLabel(order.endDate)}`,
    `Destination: ${order.destinationUrl}`,
    `Amount due: ${order.quoteCurrency} ${amount}`,
    "",
    "Bank transfer instructions:",
    order.paymentInstructions || "",
    "",
    "Please reply to this email with the transfer reference after payment.",
    "Banki News Advertising Team",
  ].join("\n");
  return { subject: `Banki News advertising invoice ${order.invoiceReference}`, html, text };
}

function invoiceRow(label: string, value: string, isLink = false) {
  const safe = escapeHtml(value);
  const content = isLink ? `<a href="${safe}" style="color:#0369a1">${safe}</a>` : safe;
  return `<tr><td style="padding:9px 0;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:13px">${label}</td><td style="padding:9px 0;border-bottom:1px solid #e2e8f0;text-align:right;font-size:13px">${content}</td></tr>`;
}

export async function sendAdvertisingInvoice(order: AdvertisingEmailOrder) {
  const content = invoiceContent(order);
  return sendSmtpEmail({ to: order.email, ...content });
}

export async function sendAdvertisingPaymentConfirmation(order: AdvertisingEmailOrder) {
  const placement = adPlacementLabels[order.placement].en;
  const amount = Number(order.quoteAmount).toFixed(2);
  const reportUrl = advertisingReportUrl(order);
  const subject = `Banki News payment confirmed — ${order.invoiceReference}`;
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.7;color:#0f172a;max-width:640px;margin:24px auto;border:1px solid #dbe3ee;border-radius:12px;overflow:hidden"><div style="background:#0A2342;color:#fff;padding:22px"><strong>BANKI NEWS</strong><h1 style="font-size:22px;margin:8px 0 0">Payment confirmed</h1></div><div style="padding:24px"><p>Hello ${escapeHtml(order.contactName)},</p><p>We confirmed your bank transfer and activated your advertising campaign.</p><ul><li>Invoice: ${escapeHtml(order.invoiceReference)}</li><li>Campaign: ${escapeHtml(order.campaignName)}</li><li>Placement: ${placement}</li><li>Dates: ${dateLabel(order.startDate)} – ${dateLabel(order.endDate)}</li><li>Amount received: ${escapeHtml(order.quoteCurrency)} ${escapeHtml(amount)}</li><li>Transfer reference: ${escapeHtml(order.paymentReference || "Not provided")}</li></ul><p>Track campaign impressions and clicks on your <a href="${escapeHtml(reportUrl)}" style="color:#0369a1;font-weight:700">private campaign report</a>. The figures update during the campaign.</p><p>Regards,<br><strong>Banki News Advertising Team</strong></p></div></div>`;
  const text = [
    "BANKI NEWS — PAYMENT CONFIRMED",
    `Invoice: ${order.invoiceReference}`,
    `Campaign: ${order.campaignName}`,
    `Placement: ${placement}`,
    `Dates: ${dateLabel(order.startDate)} – ${dateLabel(order.endDate)}`,
    `Amount received: ${order.quoteCurrency} ${amount}`,
    `Transfer reference: ${order.paymentReference || "Not provided"}`,
    "Your campaign is activated.",
    `Private campaign report: ${reportUrl}`,
  ].join("\n");
  return sendSmtpEmail({ to: order.email, subject, html, text });
}

export async function sendAdvertisingCampaignReport(order: AdvertisingEmailOrder, metrics: { impressions: number; clicks: number }) {
  const placement = adPlacementLabels[order.placement].en;
  const ctr = metrics.impressions ? `${((metrics.clicks / metrics.impressions) * 100).toFixed(2)}%` : "0.00%";
  const reportUrl = advertisingReportUrl(order);
  const subject = `Banki News campaign report — ${order.campaignName}`;
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.7;color:#0f172a;max-width:640px;margin:24px auto;border:1px solid #dbe3ee;border-radius:12px;overflow:hidden"><div style="background:#0A2342;color:#fff;padding:22px"><strong>BANKI NEWS</strong><h1 style="font-size:22px;margin:8px 0 0">Campaign performance report</h1></div><div style="padding:24px"><p>Hello ${escapeHtml(order.contactName)},</p><p>Your Banki News advertising campaign has ended. Here is its delivery summary:</p><ul><li>Campaign: ${escapeHtml(order.campaignName)}</li><li>Placement: ${escapeHtml(placement)}</li><li>Dates: ${dateLabel(order.startDate)} – ${dateLabel(order.endDate)}</li><li>Impressions: ${metrics.impressions.toLocaleString("en-US")}</li><li>Clicks: ${metrics.clicks.toLocaleString("en-US")}</li><li>Click-through rate: ${ctr}</li></ul><p>View the complete <a href="${escapeHtml(reportUrl)}" style="color:#0369a1;font-weight:700">private campaign report</a>.</p><p>Thank you for advertising with Banki News.</p><p>Regards,<br><strong>Banki News Advertising Team</strong></p></div></div>`;
  const text = [
    "BANKI NEWS — CAMPAIGN PERFORMANCE REPORT",
    `Campaign: ${order.campaignName}`,
    `Placement: ${placement}`,
    `Dates: ${dateLabel(order.startDate)} – ${dateLabel(order.endDate)}`,
    `Impressions: ${metrics.impressions}`,
    `Clicks: ${metrics.clicks}`,
    `Click-through rate: ${ctr}`,
    `Private campaign report: ${reportUrl}`,
    "Thank you for advertising with Banki News.",
  ].join("\n");
  return sendSmtpEmail({ to: order.email, subject, html, text });
}

function advertisingReportUrl(order: AdvertisingEmailOrder) {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://www.bankinews.com").replace(/\/$/, "");
  const token = buildAdvertisingReportToken(order);
  return `${baseUrl}/en/advertise/report/${token}`;
}
