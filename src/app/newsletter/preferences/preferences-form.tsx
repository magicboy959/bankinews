"use client";

import { useEffect, useState } from "react";

type Category = { id: number; slug: string; nameAr: string; nameEn: string };
type Preferences = { preferredLanguage: "ar" | "en"; frequency: "daily" | "weekly"; breakingAlertsEnabled: number | boolean; categoryIds: number[] };

export function NewsletterPreferencesForm({ id, token }: { id: string; token: string }) {
  const [preferences, setPreferences] = useState<Preferences>({ preferredLanguage: "ar", frequency: "daily", breakingAlertsEnabled: false, categoryIds: [] });
  const [categories, setCategories] = useState<Category[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "saving" | "saved" | "error">("loading");
  const validId = /^\d+$/.test(id) && Number(id) > 0;
  const ar = preferences.preferredLanguage === "ar";

  useEffect(() => {
    let active = true;
    void fetch(`/api/newsletter/preferences?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`)
      .then(async (response) => ({ response, result: await response.json() as { ok?: boolean; data?: { preferences?: Preferences; categories?: Category[] } } }))
      .then(({ response, result }) => {
        if (!active) return;
        if (!response.ok || !result.data?.preferences) { setState("error"); return; }
        setPreferences(result.data.preferences);
        setCategories(result.data.categories ?? []);
        setState("ready");
      })
      .catch(() => { if (active) setState("error"); });
    return () => { active = false; };
  }, [id, token]);

  function toggleCategory(categoryId: number, checked: boolean) {
    setPreferences((current) => ({ ...current, categoryIds: checked ? [...current.categoryIds, categoryId] : current.categoryIds.filter((value) => value !== categoryId) }));
  }

  async function save() {
    setState("saving");
    try {
      const response = await fetch("/api/newsletter/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: Number(id), token, ...preferences, breakingAlertsEnabled: Boolean(preferences.breakingAlertsEnabled) }),
      });
      const result = await response.json() as { ok?: boolean };
      setState(response.ok && result.ok ? "saved" : "error");
    } catch { setState("error"); }
  }

  if (!validId || !token || state === "error") return <p role="alert" className="mt-5 rounded-lg bg-red-50 p-3 text-sm text-red-800">This preference link is invalid or expired.</p>;
  if (state === "loading") return <p className="mt-5 text-sm text-[var(--text-muted)]">Loading preferences…</p>;

  return (
    <div className="mt-5 space-y-4 text-start">
      <label className="block text-sm font-semibold">{ar ? "لغة النشرة" : "Newsletter language"}
        <select value={preferences.preferredLanguage} onChange={(event) => setPreferences((current) => ({ ...current, preferredLanguage: event.target.value as "ar" | "en" }))} className="mt-1 block w-full rounded border border-[var(--border)] bg-[var(--surface)] p-2">
          <option value="ar">العربية</option><option value="en">English</option>
        </select>
      </label>
      <label className="block text-sm font-semibold">{ar ? "التكرار" : "Frequency"}
        <select value={preferences.frequency} onChange={(event) => setPreferences((current) => ({ ...current, frequency: event.target.value as "daily" | "weekly" }))} className="mt-1 block w-full rounded border border-[var(--border)] bg-[var(--surface)] p-2">
          <option value="daily">{ar ? "يومي" : "Daily"}</option><option value="weekly">{ar ? "أسبوعي" : "Weekly"}</option>
        </select>
      </label>
      <fieldset><legend className="text-sm font-bold">{ar ? "المواضيع" : "Topics"}</legend><div className="mt-2 grid gap-2 sm:grid-cols-2">
        {categories.map((category) => <label key={category.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={preferences.categoryIds.includes(category.id)} onChange={(event) => toggleCategory(category.id, event.target.checked)} />{ar ? category.nameAr : category.nameEn}</label>)}
      </div></fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(preferences.breakingAlertsEnabled)} onChange={(event) => setPreferences((current) => ({ ...current, breakingAlertsEnabled: event.target.checked }))} />{ar ? "تنبيهات عاجلة منفصلة" : "Separate breaking alerts"}</label>
      <button onClick={() => void save()} disabled={state === "saving"} className="rounded bg-[#0A2342] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{state === "saving" ? (ar ? "جارٍ الحفظ…" : "Saving…") : (ar ? "حفظ التفضيلات" : "Save preferences")}</button>
      {state === "saved" ? <p role="status" className="text-sm text-emerald-700">{ar ? "تم حفظ تفضيلاتك." : "Your preferences have been saved."}</p> : null}
    </div>
  );
}
