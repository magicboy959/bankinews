"use client";

import { useEffect, useState } from "react";
import type { Locale } from "@/lib/i18n/config";

type NewsletterFormProps = {
  locale: Locale;
  tone?: "footer" | "surface";
  showName?: boolean;
  buttonLabel?: string;
  emailPlaceholder?: string;
  onSuccess?: () => void;
};

type CategoryOption = { id: number; slug: string; name: string };

export function NewsletterForm({
  locale,
  tone = "footer",
  showName = true,
  buttonLabel,
  emailPlaceholder,
  onSuccess,
}: NewsletterFormProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [preferredLanguage, setPreferredLanguage] = useState<Locale>(locale);
  const [consent, setConsent] = useState(false);
  const [frequency, setFrequency] = useState<"daily" | "weekly">("daily");
  const [categoryIds, setCategoryIds] = useState<number[]>([]);
  const [breakingAlertsEnabled, setBreakingAlertsEnabled] = useState(false);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const isFooter = tone === "footer";

  const inputClass = isFooter
    ? "w-full rounded-md border border-slate-600 bg-slate-900/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400 focus:border-cyan-400 focus:outline-none"
    : "w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--text-subtle)] focus:border-[color:var(--accent)] focus:outline-none";
  const consentClass = isFooter ? "flex items-center gap-2 text-xs text-slate-300" : "flex items-center gap-2 text-xs text-[var(--text-muted)]";
  const successClass = isFooter ? "text-xs text-emerald-300" : "text-xs text-emerald-700 dark:text-emerald-300";
  const errorClass = isFooter ? "text-xs text-red-300" : "text-xs text-red-700 dark:text-red-300";

  useEffect(() => {
    let active = true;
    void fetch(`/api/newsletter?locale=${preferredLanguage}`)
      .then((response) => response.json())
      .then((result: { ok?: boolean; data?: { categories?: CategoryOption[] } }) => {
        if (active && result.ok) setCategories(result.data?.categories ?? []);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [preferredLanguage]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("loading");

    const response = await fetch("/api/newsletter", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name || undefined, email, preferredLanguage, frequency, categoryIds, breakingAlertsEnabled, consent }),
    }).catch(() => null);

    if (!response?.ok) {
      setStatus("error");
      return;
    }

    setStatus("success");
    setEmail("");
    setName("");
    setPreferredLanguage(locale);
    setConsent(false);
    setFrequency("daily");
    setCategoryIds([]);
    setBreakingAlertsEnabled(false);
    onSuccess?.();
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-2">
      {showName ? (
        <input
          type="text"
          placeholder={locale === "ar" ? "الاسم (اختياري)" : "Name (optional)"}
          className={inputClass}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      ) : null}
      <input
        type="email"
        placeholder={emailPlaceholder ?? (locale === "ar" ? "البريد الإلكتروني" : "Email address")}
        className={inputClass}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
      />
      <label className={consentClass}>
        <span>{locale === "ar" ? "لغة النشرة" : "Newsletter language"}</span>
        <select value={preferredLanguage} onChange={(event) => setPreferredLanguage(event.target.value as Locale)} className="rounded border border-current/20 bg-transparent px-2 py-1">
          <option value="ar">العربية</option><option value="en">English</option>
        </select>
      </label>
      <label className={consentClass}>
        <span>{locale === "ar" ? "تكرار الإرسال" : "Delivery frequency"}</span>
        <select value={frequency} onChange={(event) => setFrequency(event.target.value as "daily" | "weekly")} className="rounded border border-current/20 bg-transparent px-2 py-1">
          <option value="daily">{locale === "ar" ? "يومي" : "Daily"}</option>
          <option value="weekly">{locale === "ar" ? "أسبوعي" : "Weekly"}</option>
        </select>
      </label>
      {categories.length ? <fieldset className="space-y-1">
        <legend className={locale === "ar" ? "text-xs font-semibold text-slate-300" : "text-xs font-semibold text-slate-600"}>{locale === "ar" ? "المواضيع المفضلة (اختياري)" : "Topics (optional)"}</legend>
        <div className="grid gap-1 sm:grid-cols-2">
          {categories.map((category) => <label key={category.id} className={consentClass}>
            <input type="checkbox" checked={categoryIds.includes(category.id)} onChange={(event) => setCategoryIds((current) => event.target.checked ? [...current, category.id] : current.filter((id) => id !== category.id))} />
            <span>{category.name}</span>
          </label>)}
        </div>
      </fieldset> : null}
      <label className={consentClass}>
        <input type="checkbox" checked={breakingAlertsEnabled} onChange={(event) => setBreakingAlertsEnabled(event.target.checked)} />
        {locale === "ar" ? "أرغب في تنبيهات عاجلة منفصلة" : "I want separate breaking alerts"}
      </label>
      <label className={consentClass}>
        <input type="checkbox" className="accent-cyan-500" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
        {locale === "ar" ? "أوافق على تلقي نشرة بنكي نيوز وأطّلع على " : "I agree to receive Banki News newsletters and accept the "}<a href={`/${locale}/privacy-policy`} target="_blank" className="underline">{locale === "ar" ? "سياسة الخصوصية" : "privacy policy"}</a>
      </label>
      <button type="submit" disabled={status === "loading"} className="rounded-md bg-cyan-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-cyan-500 disabled:opacity-60">
        {status === "loading" ? (locale === "ar" ? "جاري الإرسال..." : "Submitting...") : buttonLabel ?? (locale === "ar" ? "اشترك" : "Subscribe")}
      </button>
      {status === "success" && <p className={successClass}>{locale === "ar" ? "شكرًا. إذا كان هذا العنوان مؤهلًا للاشتراك، تحقق من بريدك لرسالة التأكيد." : "Thanks. If this address can be subscribed, check your inbox for a confirmation email."}</p>}
      {status === "error" && <p className={errorClass}>{locale === "ar" ? "تعذر الإرسال." : "Submission failed."}</p>}
    </form>
  );
}
