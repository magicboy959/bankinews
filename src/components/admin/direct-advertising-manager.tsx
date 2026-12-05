"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { adPlacementLabels, sellableAdPlacements } from "@/lib/advertising";
import type { AdReportRange } from "@/lib/advertising-report";

type AdOrder = {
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

type ServedAd = { id: number; advertiserName: string; campaignName: string; placement: string; startDate: string; endDate: string; status: string; impressions: number; clicks: number; orderId: number | null; quoteAmount: number | string | null; quoteCurrency: string | null };
type PlacementRate = { placement: (typeof sellableAdPlacements)[number]; pricePerDay: number | string; currency: string; maxConcurrent: number; enabled: number | boolean };
type Action = Record<string, string | number | boolean>;

function displayDate(value: string) {
  return new Date(value).toLocaleDateString();
}

export function DirectAdvertisingManager({ orders, ads, rates, reportRange, canDeleteRequests }: { orders: AdOrder[]; ads: ServedAd[]; rates: PlacementRate[]; reportRange: AdReportRange; canDeleteRequests: boolean }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<number, { amount: string; currency: string; invoiceReference: string; paymentReference: string; paymentInstructions: string }>>({});
  const [rateValues, setRateValues] = useState<Record<string, { pricePerDay: string; currency: string; maxConcurrent: string; enabled: boolean }>>({});
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function value(order: AdOrder) {
    return values[order.id] ?? {
      amount: order.quoteAmount == null ? "" : String(order.quoteAmount),
      currency: order.quoteCurrency || "USD",
      invoiceReference: order.invoiceReference || `BN-AD-${order.id}`,
      paymentReference: order.paymentReference || "",
      paymentInstructions: order.paymentInstructions || "",
    };
  }

  function setField(order: AdOrder, field: keyof ReturnType<typeof value>, next: string) {
    setValues((current) => ({ ...current, [order.id]: { ...value(order), [field]: next } }));
  }

  function rateValue(rate: PlacementRate) {
    const key = `${rate.placement}:${rate.currency}`;
    return rateValues[key] ?? {
      pricePerDay: String(rate.pricePerDay),
      currency: rate.currency,
      maxConcurrent: String(rate.maxConcurrent),
      enabled: Boolean(rate.enabled),
    };
  }

  function setRateField(rate: PlacementRate, field: keyof ReturnType<typeof rateValue>, next: string | boolean) {
    const key = `${rate.placement}:${rate.currency}`;
    setRateValues((current) => ({ ...current, [key]: { ...rateValue(rate), [field]: next } }));
  }

  async function act(workKey: string, action: Action) {
    setWorkingId(workKey);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/advertising", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      const result = await response.json().catch(() => null) as { ok?: boolean; error?: { message?: string }; data?: { reminder?: string } } | null;
      if (!response.ok || !result?.ok) {
        setError(result?.error?.message || "Unable to update advertising order.");
        return;
      }
      setMessage(result.data?.reminder || "Advertising order updated.");
      router.refresh();
    } catch {
      setError("Connection failed. Please try again.");
    } finally {
      setWorkingId(null);
    }
  }

  const inputClass = "min-w-0 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm";

  return <div className="space-y-8">
    <header>
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-cyan-700">Direct sales · manual invoice</p>
      <h1 className="mt-1 text-2xl font-black text-[var(--foreground)]">Advertising campaigns</h1>
      <p className="mt-2 text-sm text-[var(--text-muted)]">Review requests, enter the final quote, invoice reference, and bank transfer instructions. Issuing the quote emails the invoice automatically. Confirm transfers manually before activating the banner.</p>
    </header>

    {error ? <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
    {message ? <p className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">{message}</p> : null}

    <section className="space-y-3">
      <div><h2 className="text-lg font-black">Rate card and capacity</h2><p className="text-xs text-[var(--text-muted)]">Set an optional daily estimate per currency. A zero rate still accepts booking requests; staff send the final price after review. Requests reserve one slot for up to 7 days while awaiting review or payment.</p></div>
      <div className="overflow-x-auto rounded-xl border border-[var(--border)]"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-[var(--surface-strong)]"><tr><th className="p-3">Placement</th><th className="p-3">Price per day</th><th className="p-3">Currency</th><th className="p-3">Concurrent campaigns</th><th className="p-3">Bookings open</th><th className="p-3">Save</th></tr></thead><tbody>{rates.map((rate) => {
        const fields = rateValue(rate);
        const key = `rate-${rate.placement}-${rate.currency}`;
        return <tr key={`${rate.placement}-${rate.currency}`} className="border-t border-[var(--border)]"><td className="p-3">{adPlacementLabels[rate.placement].en}</td><td className="p-3"><input className={`${inputClass} w-28`} type="number" min="0" step="0.01" inputMode="decimal" value={fields.pricePerDay} onChange={(event) => setRateField(rate, "pricePerDay", event.target.value)} /></td><td className="p-3 font-semibold">{rate.currency}</td><td className="p-3"><input className={`${inputClass} w-20`} type="number" min={1} max={100} value={fields.maxConcurrent} onChange={(event) => setRateField(rate, "maxConcurrent", event.target.value)} /></td><td className="p-3"><input type="checkbox" checked={fields.enabled} onChange={(event) => setRateField(rate, "enabled", event.target.checked)} aria-label={`Enable ${rate.placement} in ${rate.currency}`} /></td><td className="p-3"><button type="button" disabled={workingId === key} onClick={() => void act(key, { action: "save_rate", placement: rate.placement, pricePerDay: Number(fields.pricePerDay), currency: rate.currency, maxConcurrent: Number(fields.maxConcurrent), enabled: fields.enabled })} className="rounded border px-3 py-1.5 text-xs font-semibold disabled:opacity-60">{workingId === key ? "Saving…" : "Save rate"}</button></td></tr>;
      })}</tbody></table></div>
    </section>

    <section className="space-y-3">
      <div className="flex items-end justify-between"><h2 className="text-lg font-black">Incoming requests</h2><span className="text-xs text-[var(--text-subtle)]">{orders.length} requests</span></div>
      {!orders.length ? <p className="rounded border border-[var(--border)] p-4 text-sm text-[var(--text-subtle)]">No advertiser requests yet.</p> : orders.map((order) => {
        const fields = value(order);
        return <article key={order.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="font-bold">#{order.id} · {order.companyName} — {order.campaignName}</p><p className="mt-1 text-xs text-[var(--text-muted)]">{order.companyType.replaceAll("_", " ")} · {order.placement.replaceAll("_", " ")} · {displayDate(order.startDate)} – {displayDate(order.endDate)}</p><p className="mt-1 text-xs">{order.contactName} · <a className="underline" href={`mailto:${order.email}`}>{order.email}</a> · {order.phone}</p></div>
            <span className="rounded bg-slate-100 px-2 py-1 text-xs font-bold uppercase">{order.status.replaceAll("_", " ")}</span>
          </div>
          {order.note ? <p className="mt-3 rounded bg-[var(--surface-strong)] p-2 text-sm">{order.note}</p> : null}
          <div className="mt-3 flex flex-wrap gap-3 text-xs"><a href={order.imageUrl} target="_blank" rel="noreferrer" className="font-semibold underline">Review banner creative</a><a href={order.destinationUrl} target="_blank" rel="noreferrer" className="font-semibold underline">Review destination</a></div>
          {order.status === "pending_review" ? <div className="mt-4 flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-[11px] font-bold">Quote amount<input className={inputClass} type="number" min="0.01" step="0.01" inputMode="decimal" value={fields.amount} onChange={(event) => setField(order, "amount", event.target.value)} placeholder="Amount" /></label>
            <label className="grid gap-1 text-[11px] font-bold">Currency<input className={`${inputClass} w-20 uppercase`} maxLength={3} value={fields.currency} onChange={(event) => setField(order, "currency", event.target.value.toUpperCase())} /></label>
            <label className="grid gap-1 text-[11px] font-bold">Invoice reference<input className={inputClass} value={fields.invoiceReference} onChange={(event) => setField(order, "invoiceReference", event.target.value)} /></label>
            <label className="grid min-w-full gap-1 text-[11px] font-bold">Bank transfer instructions<textarea className={inputClass} rows={3} value={fields.paymentInstructions} onChange={(event) => setField(order, "paymentInstructions", event.target.value)} placeholder="Bank, beneficiary, account/IBAN, transfer reference..." /></label>
            <button type="button" disabled={workingId === `order-${order.id}`} onClick={() => void act(`order-${order.id}`, { action: "quote", orderId: order.id, amount: Number(fields.amount), currency: fields.currency, invoiceReference: fields.invoiceReference, paymentInstructions: fields.paymentInstructions })} className="rounded bg-[#0A2342] px-3 py-2 text-xs font-bold text-white disabled:opacity-60">{workingId === `order-${order.id}` ? "Sending…" : "Issue quote & email invoice"}</button>
            <button type="button" disabled={workingId === `order-${order.id}`} onClick={() => void act(`order-${order.id}`, { action: "reject", orderId: order.id })} className="rounded border border-red-200 px-3 py-2 text-xs font-bold text-red-700">Reject</button>
            {canDeleteRequests ? <button type="button" disabled={workingId === `order-${order.id}`} onClick={() => { if (window.confirm(`Delete submitted request #${order.id} from ${order.companyName}? This cannot be undone.`)) void act(`order-${order.id}`, { action: "delete_request", orderId: order.id }); }} className="rounded border border-red-700 px-3 py-2 text-xs font-bold text-red-900 disabled:opacity-60">Delete request</button> : null}
          </div> : null}
          {order.status === "awaiting_payment" ? <div className="mt-4 flex flex-wrap items-end gap-2">
            <p className="mr-2 text-sm font-bold">Invoice {order.invoiceReference} · {order.quoteAmount} {order.quoteCurrency} · Email {order.invoiceDeliveryStatus}{order.invoiceSentAt ? ` at ${new Date(order.invoiceSentAt).toLocaleString()}` : ""}</p>
            {order.invoiceDeliveryError ? <p className="w-full text-xs text-red-700">{order.invoiceDeliveryError}</p> : null}
            <button type="button" disabled={workingId === `order-${order.id}`} onClick={() => void act(`order-${order.id}`, { action: "resend_invoice", orderId: order.id })} className="rounded border px-3 py-2 text-xs font-bold">Resend invoice</button>
            <label className="grid gap-1 text-[11px] font-bold">Bank transfer reference<input className={inputClass} value={fields.paymentReference} onChange={(event) => setField(order, "paymentReference", event.target.value)} placeholder="Transaction reference" /></label>
            <button type="button" disabled={workingId === `order-${order.id}`} onClick={() => void act(`order-${order.id}`, { action: "mark_paid", orderId: order.id, paymentReference: fields.paymentReference })} className="rounded bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-60">Confirm payment & activate</button>
            <button type="button" disabled={workingId === `order-${order.id}`} onClick={() => void act(`order-${order.id}`, { action: "reject", orderId: order.id })} className="rounded border border-red-200 px-3 py-2 text-xs font-bold text-red-700">Reject</button>
          </div> : null}
          {order.advertisementId ? <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-emerald-700"><span>Serving ad #{order.advertisementId} · paid {order.paidAt ? displayDate(order.paidAt) : ""} · payment email {order.paymentNoticeStatus}{order.paymentNoticeError ? ` · ${order.paymentNoticeError}` : ""}</span>{order.paymentNoticeStatus !== "sent" ? <button type="button" disabled={workingId === `order-${order.id}`} onClick={() => void act(`order-${order.id}`, { action: "resend_payment_notice", orderId: order.id })} className="rounded border px-2 py-1 font-semibold">Resend confirmation</button> : null}<button type="button" disabled={workingId === `order-${order.id}`} onClick={() => { if (window.confirm("Revoke the current report link and email a replacement?")) void act(`order-${order.id}`, { action: "rotate_report_link", orderId: order.id }); }} className="rounded border px-2 py-1 font-semibold">Revoke report link & email new one</button><span className="text-[var(--text-muted)]">· end report {order.reportDeliveryStatus}{order.reportSentAt ? ` at ${new Date(order.reportSentAt).toLocaleString()}` : ""}{order.reportDeliveryError ? ` · ${order.reportDeliveryError}` : ""}</span></div> : null}
        </article>;
      })}
    </section>

    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-black">Campaign report</h2><p className="text-xs text-[var(--text-muted)]">Impressions and clicks recorded from {displayDate(reportRange.from)} through {displayDate(reportRange.to)}.</p></div><a className="rounded border px-3 py-2 text-sm font-semibold" href={`/api/admin/advertising/report.csv?from=${reportRange.from}&to=${reportRange.to}`}>Download CSV</a></div>
      <form className="flex flex-wrap items-end gap-3" action="/admin/advertising"><label className="grid gap-1 text-xs font-bold">From<input className={inputClass} name="from" type="date" required defaultValue={reportRange.from} /></label><label className="grid gap-1 text-xs font-bold">To<input className={inputClass} name="to" type="date" required defaultValue={reportRange.to} /></label><button className="rounded bg-[#0A2342] px-3 py-2 text-sm font-bold text-white">Update report</button></form>
      {!ads.length ? <p className="rounded border border-[var(--border)] p-4 text-sm text-[var(--text-subtle)]">No campaigns overlap this reporting period.</p> : <div className="overflow-x-auto rounded-xl border border-[var(--border)]"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-[var(--surface-strong)]"><tr><th className="p-3">Advertiser / campaign</th><th className="p-3">Placement</th><th className="p-3">Campaign dates</th><th className="p-3">Quote</th><th className="p-3">Impressions</th><th className="p-3">Clicks</th><th className="p-3">CTR</th><th className="p-3">Status</th><th className="p-3">Action</th></tr></thead><tbody>{ads.map((ad) => <tr key={ad.id} className="border-t border-[var(--border)]"><td className="p-3">{ad.advertiserName}<span className="block text-xs text-[var(--text-muted)]">{ad.campaignName}</span></td><td className="p-3">{ad.placement.replaceAll("_", " ")}</td><td className="p-3">{displayDate(ad.startDate)} – {displayDate(ad.endDate)}</td><td className="p-3">{ad.quoteAmount == null ? "—" : `${ad.quoteAmount} ${ad.quoteCurrency ?? ""}`}</td><td className="p-3">{ad.impressions}</td><td className="p-3">{ad.clicks}</td><td className="p-3">{ad.impressions ? `${((ad.clicks / ad.impressions) * 100).toFixed(2)}%` : "—"}</td><td className="p-3">{ad.status}</td><td className="p-3">{ad.status === "active" || ad.status === "scheduled" || ad.status === "paused" ? <button type="button" disabled={workingId === `ad-${ad.id}`} onClick={() => void act(`ad-${ad.id}`, { action: ad.status === "paused" ? "resume" : "pause", adId: ad.id })} className="rounded border px-2 py-1 text-xs font-semibold">{ad.status === "paused" ? "Resume" : "Pause"}</button> : "—"}</td></tr>)}</tbody></table></div>}
    </section>
  </div>;
}
