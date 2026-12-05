"use client";

import { useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import type { Locale } from "@/lib/i18n/config";
import { adPlacementLabels, sellableAdPlacements, supportedAdCurrencies } from "@/lib/advertising";

type PlacementRate = { placement: (typeof sellableAdPlacements)[number]; pricePerDay: number | string; currency: string; maxConcurrent: number };
type ApiResult = { ok: true; data: { orderId: number; estimate: number | null; currency: string } } | { ok: false; error?: { message?: string } };

export function AdvertiserOrderForm({ locale, rates }: { locale: Locale; rates: PlacementRate[] }) {
  const isArabic = locale === "ar";
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [orderId, setOrderId] = useState<number | null>(null);
  const [estimate, setEstimate] = useState<number | null>(null);
  const [currency, setCurrency] = useState("USD");
  const [previewEstimate, setPreviewEstimate] = useState<{ amount: number; currency: string } | null>(null);

  function updateEstimate(event: ChangeEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    const placement = String(form.get("placement"));
    const selectedCurrency = String(form.get("currency") || "USD");
    const startDate = String(form.get("startDate"));
    const endDate = String(form.get("endDate"));
    const rate = rates.find((item) => item.placement === placement && item.currency === selectedCurrency);
    if (!rate || !startDate || !endDate) return setPreviewEstimate(null);
    const days = Math.floor((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000) + 1;
    if (days < 1 || days > 180) return setPreviewEstimate(null);
    setCurrency(selectedCurrency);
    if (Number(rate.pricePerDay) <= 0) return setPreviewEstimate(null);
    setPreviewEstimate({ amount: Math.round(Number(rate.pricePerDay) * days * 100) / 100, currency: rate.currency });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/advertising/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: form.get("companyName"),
          companyType: form.get("companyType"),
          contactName: form.get("contactName"),
          email: form.get("email"),
          phone: form.get("phone"),
          campaignName: form.get("campaignName"),
          placement: form.get("placement"),
          currency: form.get("currency") || "USD",
          imageUrl: form.get("imageUrl"),
          destinationUrl: form.get("destinationUrl"),
          startDate: form.get("startDate"),
          endDate: form.get("endDate"),
          note: form.get("note"),
          website: form.get("website"),
          consent: form.get("consent") === "on",
        }),
      });
      const result = await response.json().catch(() => null) as ApiResult | null;
      if (!response.ok || !result?.ok) {
        setError(result && !result.ok ? result.error?.message || (isArabic ? "تعذر إرسال الطلب." : "Unable to submit your request.") : (isArabic ? "تعذر إرسال الطلب." : "Unable to submit your request."));
        return;
      }
      setOrderId(result.data.orderId);
      setEstimate(result.data.estimate);
      setCurrency(result.data.currency);
    } catch {
      setError(isArabic ? "تعذر الاتصال. حاول مرة أخرى." : "Connection failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const inputClass = "w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)]";
  const fieldLabel = "mb-1 block text-xs font-bold text-[var(--text-muted)]";

  if (orderId) {
    return <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-5 text-emerald-900" role="status">
      <h2 className="text-lg font-black">{isArabic ? "تم استلام طلبك" : "Request received"}</h2>
      <p className="mt-2 text-sm leading-6">{isArabic ? `رقم الطلب: ${orderId}. ${estimate === null ? `سيعد فريقنا تقدير السعر بعملة ${currency} بعد مراجعة الطلب.` : `التقدير المبدئي ${estimate} ${currency}.`} سيراجع فريقنا الحملة ويرسل عرض السعر النهائي وتعليمات التحويل إلى بريدك الإلكتروني. لن يظهر الإعلان قبل الموافقة وتأكيد الدفع.` : `Request #${orderId}. ${estimate === null ? `Our team will prepare a ${currency} price estimate after reviewing your request.` : `Estimated total: ${currency} ${estimate}.`} We’ll email the final quote and bank-transfer instructions. The banner runs after approval and payment confirmation.`}</p>
    </div>;
  }

  return <form onSubmit={submit} onChange={updateEstimate} className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-2">
      <label><span className={fieldLabel}>{isArabic ? "اسم المؤسسة" : "Company name"}</span><input name="companyName" required maxLength={255} className={inputClass} /></label>
      <label><span className={fieldLabel}>{isArabic ? "نوع المؤسسة" : "Organization type"}</span><select name="companyType" className={inputClass}><option value="bank">{isArabic ? "بنك" : "Bank"}</option><option value="fintech">{isArabic ? "تقنية مالية" : "Fintech"}</option><option value="money_transfer">{isArabic ? "تحويل أموال" : "Money transfer"}</option><option value="other">{isArabic ? "أخرى" : "Other"}</option></select></label>
      <label><span className={fieldLabel}>{isArabic ? "اسم مسؤول التواصل" : "Contact name"}</span><input name="contactName" required maxLength={160} className={inputClass} /></label>
      <label><span className={fieldLabel}>{isArabic ? "البريد الإلكتروني" : "Email"}</span><input name="email" type="email" required maxLength={255} className={inputClass} /></label>
      <label><span className={fieldLabel}>{isArabic ? "رقم الهاتف" : "Phone"}</span><input name="phone" type="tel" required maxLength={50} className={inputClass} /></label>
      <label><span className={fieldLabel}>{isArabic ? "اسم الحملة" : "Campaign name"}</span><input name="campaignName" required maxLength={255} className={inputClass} /></label>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label><span className={fieldLabel}>{isArabic ? "موضع الإعلان" : "Placement"}</span><select name="placement" className={inputClass}>{sellableAdPlacements.filter((placement) => rates.some((rate) => rate.placement === placement)).map((placement) => <option key={placement} value={placement}>{isArabic ? adPlacementLabels[placement].ar : adPlacementLabels[placement].en}</option>)}</select></label>
      <label><span className={fieldLabel}>{isArabic ? "العملة" : "Currency"}</span><select name="currency" value={currency} onChange={(event) => setCurrency(event.target.value)} className={inputClass}>{supportedAdCurrencies.map((code) => <option key={code} value={code}>{code}</option>)}</select></label>
      <label><span className={fieldLabel}>{isArabic ? "رابط صورة الإعلان" : "Banner image URL"}</span><input name="imageUrl" type="url" required placeholder="https://..." className={inputClass} /></label>
      <label><span className={fieldLabel}>{isArabic ? "الرابط عند النقر" : "Destination URL"}</span><input name="destinationUrl" type="url" required placeholder="https://..." className={inputClass} /></label>
      <label><span className={fieldLabel}>{isArabic ? "تاريخ البدء المطلوب" : "Requested start date"}</span><input name="startDate" type="date" required min={new Date().toISOString().slice(0, 10)} className={inputClass} /></label>
      <label><span className={fieldLabel}>{isArabic ? "تاريخ الانتهاء المطلوب" : "Requested end date"}</span><input name="endDate" type="date" required min={new Date().toISOString().slice(0, 10)} className={inputClass} /></label>
      <label className="sm:col-span-2"><span className={fieldLabel}>{isArabic ? "ملاحظات" : "Campaign notes"}</span><textarea name="note" rows={3} maxLength={2000} className={inputClass} /></label>
    </div>
    <label className="hidden" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
    <label className="flex items-start gap-2 text-xs leading-5 text-[var(--text-muted)]"><input name="consent" type="checkbox" required className="mt-1" /><span>{isArabic ? "أؤكد أن لدي الحق في استخدام المواد الإعلانية والرابط المقدم، وأوافق على سياسة الإعلانات." : "I confirm I have the right to use the submitted creative and link, and agree to the advertising policy."}</span></label>
    {previewEstimate ? <p className="rounded-lg bg-[var(--surface-strong)] px-3 py-2 text-sm font-bold text-[var(--foreground)]">{isArabic ? "التقدير المبدئي" : "Estimated total"}: {previewEstimate.currency} {previewEstimate.amount.toFixed(2)} · {isArabic ? "قابل للتغيير بعد المراجعة" : "subject to review"}</p> : <p className="rounded-lg bg-[var(--surface-strong)] px-3 py-2 text-sm text-[var(--text-muted)]">{isArabic ? `سيتم إرسال تقدير السعر بعملة ${currency} بعد مراجعة الطلب.` : `A ${currency} estimate will be included in the quote after review.`}</p>}
    {error ? <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
    <button type="submit" disabled={submitting} className="rounded-lg bg-[#0A2342] px-5 py-3 text-sm font-bold text-white disabled:opacity-60">{submitting ? (isArabic ? "جارٍ الإرسال..." : "Submitting...") : (isArabic ? "اطلب عرض سعر" : "Request a quote")}</button>
    <p className="text-xs leading-5 text-[var(--text-subtle)]">{isArabic ? "سيتم احتساب تقدير مبدئي من السعر اليومي والمدة. الطلب يحجز السعة لمدة 7 أيام أثناء المراجعة، ولا يتم الخصم إلكترونيا. الدفع بتحويل بنكي بعد الموافقة وإصدار فاتورة." : "An initial estimate uses the daily rate and campaign duration. The request reserves capacity for 7 days during review. No online payment is collected; bank transfer follows approval and invoice."}</p>
  </form>;
}
