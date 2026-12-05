import { notFound } from "next/navigation";
import { AdvertiserOrderForm } from "@/components/ads/advertiser-order-form";
import { isLocale } from "@/lib/i18n/config";
import { dbQuery } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { sellableAdPlacements, supportedAdCurrencies } from "@/lib/advertising";

type PlacementRate = DbRow & { placement: (typeof sellableAdPlacements)[number]; pricePerDay: number | string; currency: string; maxConcurrent: number };

export default async function AdvertisePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const rates = await dbQuery<PlacementRate[]>(
    `SELECT placement, price_per_day AS pricePerDay, currency, max_concurrent_campaigns AS maxConcurrent
     FROM ad_placement_rates
     WHERE enabled = 1
       AND placement IN (${sellableAdPlacements.map(() => "?").join(",")})
       AND currency IN (${supportedAdCurrencies.map(() => "?").join(",")})
     ORDER BY FIELD(placement, ${sellableAdPlacements.map(() => "?").join(",")}),
              FIELD(currency, ${supportedAdCurrencies.map(() => "?").join(",")})`,
    [...sellableAdPlacements, ...supportedAdCurrencies, ...sellableAdPlacements, ...supportedAdCurrencies]
  );

  return <div className="mx-auto max-w-4xl space-y-6">
    <header className="rounded-2xl bg-[#0A2342] p-6 text-white md:p-8">
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-200">{ar ? "إعلانات مباشرة" : "Direct advertising"}</p>
      <h1 className="mt-2 text-3xl font-black">{ar ? "اعرض خدماتك المالية على جمهور بنكي نيوز" : "Reach Banki News readers"}</h1>
      <p className="mt-3 max-w-2xl text-sm leading-7 text-white/80">{ar ? "نقبل طلبات البنوك وشركات التقنية المالية وخدمات تحويل الأموال. اختر موضعا ومدة الحملة؛ سيراجع فريقنا المواد ويرسل عرض سعر وفاتورة وتعليمات التحويل البنكي." : "Banks, fintech companies, and money-transfer services can request banner placements. Choose a placement and flight dates; our team will review the creative and email a quote, invoice, and bank-transfer instructions."}</p>
    </header>
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-5 md:p-7">
      <h2 className="mb-4 text-xl font-black text-[var(--foreground)]">{ar ? "طلب حملة إعلانية" : "Request an advertising campaign"}</h2>
      {rates.length ? <AdvertiserOrderForm locale={locale} rates={rates} /> : <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">{ar ? "نجهز حاليا باقات الإعلانات. تواصل معنا عبر صفحة التواصل لطلب عرض سعر." : "We’re setting up the advertising rate card. Contact us to request a quote."} <a className="font-bold underline" href={`/${locale}/contact`}>{ar ? "التواصل" : "Contact us"}</a></p>}
    </section>
    <p className="text-xs leading-5 text-[var(--text-subtle)]">{ar ? "تخضع الإعلانات لمراجعة تحريرية ومعايير سياسة الإعلانات. لا تؤثر الإعلانات على قرارات التغطية الصحفية." : "All ads are subject to editorial review and the advertising policy. Advertising does not influence newsroom coverage."} <a className="font-semibold underline" href={`/${locale}/advertising-policy`}>{ar ? "اقرأ السياسة" : "Read the policy"}</a></p>
  </div>;
}
