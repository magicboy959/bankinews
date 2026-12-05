import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NewsletterForm } from "@/components/ui/newsletter-form";
import { isLocale } from "@/lib/i18n/config";

export const metadata: Metadata = {
  title: "Banki Daily | Banki News",
  description: "Subscribe to Banki Daily, the bilingual banking and financial briefing from Banki News.",
};

export default async function NewsletterLandingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  return (
    <section className="mx-auto max-w-3xl rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-6 shadow-sm md:p-10">
      <p className="text-xs font-black uppercase tracking-[0.2em] text-[var(--accent)]">BANKI DAILY</p>
      <h1 className="mt-3 text-3xl font-black text-[var(--foreground)]">{ar ? "اشترك في الخلاصة المصرفية" : "Subscribe to Banki Daily"}</h1>
      <p className="mt-3 leading-8 text-[var(--text-muted)]">{ar ? "احصل على أهم الأخبار المصرفية والاقتصادية مباشرة إلى بريدك الإلكتروني." : "Get the most important banking and economic news in your inbox."}</p>
      <div className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 md:p-6">
        <NewsletterForm locale={locale} tone="surface" showName />
      </div>
      <p className="mt-4 text-xs leading-6 text-[var(--text-subtle)]">{ar ? "سيصلك رابط لتأكيد اشتراكك. يمكنك إلغاء الاشتراك في أي وقت." : "We will email a confirmation link. You can unsubscribe at any time."}</p>
    </section>
  );
}
