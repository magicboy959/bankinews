"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Settings = {
  shadowMode: boolean;
  autoPublishEnabled: boolean;
  dailyBudgetUsd: number;
  monthlyBudgetUsd: number;
  perStoryCostLimitUsd: number;
  maxCallsPerStory: number;
  discoveryModel: string;
  researchModel: string;
  draftingModel: string;
  translateModel: string;
};

type Source = {
  id: number;
  name: string;
  url: string;
  language: string;
  sourceType: string;
  categorySlug: string | null;
  isEnabled: number | boolean;
  isOfficial: number | boolean;
  pollingIntervalMinutes: number;
  trustLevel: string;
  lastError: string | null;
};

type Story = {
  id: number;
  title: string;
  storyState: string;
  relevanceScore: number;
  discoveredAt: string;
  riskLevel: string | null;
  arHeadline: string | null;
  enHeadline: string | null;
};

type DashboardData = {
  settings: Settings;
  openAiConfigured: boolean;
  sources: Source[];
  counts: { state: string; count: number }[];
  stories: Story[];
  jobs: { id: number; jobType: string; storyId: number | null; status: string; attempts: number; errorMessage: string | null; createdAt: string }[];
  usage: { day: string; costUsd: string; inputTokens: string; outputTokens: string; calls: number }[];
  rules: { ruleKey: string; description: string | null; isImmutable: number }[];
  monitoring: {
    operations: { agentName: string; action: string; status: string; model: string | null; detail: unknown; createdAt: string }[];
    queue: { pending: number | null; processing: number | null; failed: number | null };
    sources: { enabled: number | null; withFailures: number | null; paused: number | null };
  };
};

const stateLabels: Record<string, string> = {
  discovered: "مكتشفة",
  researching: "تحت البحث",
  researched: "مُتحقَّقة",
  drafting: "قيد التحرير",
  drafted: "مسودة جاهزة",
  risk_assessed: "تم تقييم الخطورة",
  queued: "بانتظار الموافقة",
  published: "منشورة",
  rejected: "مرفوضة",
  archived: "مؤرشفة",
};

const riskLabels: Record<string, string> = { low: "منخفضة", medium: "متوسطة", high: "عالية", blocked: "محظورة" };

export function BankiAiDashboard({
  initialSettings,
  initialSources,
  openAiConfigured,
}: {
  initialSettings: Settings;
  initialSources: Source[];
  openAiConfigured: boolean;
}) {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [sources, setSources] = useState<Source[]>(initialSources);
  const [settings, setSettings] = useState<Settings>(initialSettings);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"overview" | "stories" | "sources" | "settings">("overview");
  const [newSource, setNewSource] = useState({ name: "", url: "", language: "ar", sourceType: "rss", isOfficial: false, pollingIntervalMinutes: 60 });

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/ai/newsroom");
    const json = (await response.json()) as { ok: boolean; data?: DashboardData; error?: { message: string } };
    if (json.ok && json.data) {
      setData(json.data);
      setSettings(json.data.settings);
      setSources(json.data.sources);
    } else if (json.error) {
      setError(json.error.message);
    }
  }, []);

  useEffect(() => {
    void load();
    const refreshTimer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(refreshTimer);
  }, [load]);

  const act = async (action: string, data?: unknown): Promise<boolean> => {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/admin/ai/newsroom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, data }),
      });
      const json = (await response.json()) as { ok: boolean; error?: { message: string } };
      if (!json.ok) throw new Error(json.error?.message ?? "فشل الإجراء");
      setMessage("تم بنجاح");
      await load();
      router.refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "خطأ غير معروف");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const totalCost7d = data?.usage?.reduce((sum, u) => sum + Number(u.costUsd ?? 0), 0) ?? 0;
  const operations = data?.monitoring?.operations ?? [];
  const lastWorker = operations.find((op) => op.agentName === "worker" && op.action === "worker_tick" && op.status !== "running");
  const lastDiscovery = operations.find((op) => op.agentName === "discovery" && op.action === "poll_sources" && op.status !== "running");
  const lastSmokeTest = operations.find((op) => op.agentName === "openai" && op.action === "smoke_test" && op.status !== "running");
  const queueHealth = data?.monitoring?.queue;
  const sourceHealth = data?.monitoring?.sources;
  const configured = data?.openAiConfigured ?? openAiConfigured;

  return (
    <div dir="rtl" className="mx-auto max-w-6xl space-y-6 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">بنكي AI — غرفة الأخبار الذاتية</h1>
          <p className="text-sm text-[var(--text-muted)]">
            الوضع الحالي: {settings.shadowMode ? "ظلّي (Shadow — لا نشر تلقائي)" : "تشغيل فعلي"}
            {" · "}
            {settings.autoPublishEnabled ? "النشر التلقائي للمنخفضة الخطورة مفعّل" : "النشر التلقائي معطّل"}
            {" · "}
            OpenAI: {configured ? "مُهيّأ" : "غير مُهيّأ"}
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => act("enqueue-discovery")} disabled={busy} className="rounded-md bg-[var(--primary)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
            تشغيل الاكتشاف
          </button>
          <button onClick={() => act("run-worker")} disabled={busy} className="rounded-md border px-3 py-2 text-sm font-semibold disabled:opacity-50">
            تشغيل Worker
          </button>
          <button onClick={() => act("openai-smoke-test")} disabled={busy || !configured} className="rounded-md border px-3 py-2 text-sm font-semibold disabled:opacity-50">
            فحص اتصال OpenAI
          </button>
        </div>
      </header>

      {busy && <div aria-live="polite" className="text-sm text-[var(--text-muted)]">جارٍ التنفيذ…</div>}
      {message && <div className="rounded-md bg-green-50 p-2 text-sm text-green-800">{message}</div>}
      {error && <div role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-800">{error}</div>}

      <nav className="flex gap-2 overflow-x-auto" aria-label="أقسام بنكي AI">
        {([["overview", "نظرة عامة"], ["stories", "القصص والمسودات"], ["sources", "المصادر"], ["settings", "الإعدادات والتكاليف"]] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            aria-pressed={tab === key}
            className={`rounded-md px-3 py-2 text-sm font-semibold ${tab === key ? "bg-[var(--primary)] text-white" : "border"}`}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "overview" && data && (
        <section className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border p-4">
            <h2 className="mb-2 font-semibold">حالات القصص</h2>
            <ul className="space-y-1 text-sm">
              {data.counts.map((c) => (
                <li key={c.state} className="flex justify-between">
                  <span>{stateLabels[c.state] ?? c.state}</span>
                  <span className="font-semibold">{c.count}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border p-4">
            <h2 className="mb-2 font-semibold">استهلاك AI (آخر ٧ أيام)</h2>
            <p className="text-2xl font-bold">${totalCost7d.toFixed(4)}</p>
            <ul className="mt-2 space-y-1 text-xs text-[var(--text-muted)]">
              {data.usage.map((u) => (
                <li key={u.day}>
                  {u.day}: ${Number(u.costUsd ?? 0).toFixed(4)} · {u.calls} نداء · {Number(u.inputTokens ?? 0) + Number(u.outputTokens ?? 0)} token
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border p-4">
            <h2 className="mb-2 font-semibold">مراقبة التشغيل</h2>
            <ul className="space-y-2 text-sm">
              <li>آخر عامل: {lastWorker ? `${lastWorker.status} · ${new Date(lastWorker.createdAt).toLocaleString()}` : "لم يعمل بعد"}</li>
              <li>آخر اكتشاف: {lastDiscovery ? `${lastDiscovery.status} · ${new Date(lastDiscovery.createdAt).toLocaleString()}` : "لم يعمل بعد"}</li>
              <li>آخر فحص OpenAI: {lastSmokeTest ? `${lastSmokeTest.status} · ${new Date(lastSmokeTest.createdAt).toLocaleString()}` : "لم يُجرَ بعد"}</li>
              <li>الطابور: {Number(queueHealth?.pending ?? 0)} انتظار · {Number(queueHealth?.processing ?? 0)} قيد التنفيذ · {Number(queueHealth?.failed ?? 0)} فشل نهائي</li>
              <li>المصادر: {Number(sourceHealth?.enabled ?? 0)} مفعّل · {Number(sourceHealth?.withFailures ?? 0)} به أخطاء · {Number(sourceHealth?.paused ?? 0)} متوقف بعد تكرار الفشل</li>
            </ul>
          </div>
          <div className="rounded-lg border p-4 md:col-span-2">
            <h2 className="mb-2 font-semibold">سجل المهام الأخير</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr><th className="p-1 text-start">نوع</th><th className="p-1 text-start">قصة</th><th className="p-1 text-start">الحالة</th><th className="p-1 text-start">محاولات</th><th className="p-1 text-start">خطأ</th></tr></thead>
                <tbody>
                  {data.jobs.map((j) => (
                    <tr key={j.id} className="border-t">
                      <td className="p-1">{j.jobType}</td>
                      <td className="p-1">{j.storyId ?? "—"}</td>
                      <td className="p-1">{j.status}</td>
                      <td className="p-1">{j.attempts}</td>
                      <td className="p-1 max-w-[240px] truncate">{j.errorMessage ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {tab === "stories" && data && (
        <section className="space-y-3">
          {data.stories.map((story) => (
            <article key={story.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="max-w-[60ch]">{story.arHeadline ?? story.title}</strong>
                <span className="flex gap-2">
                  <span className="rounded bg-[var(--surface-strong)] px-2 py-0.5 text-xs">{stateLabels[story.storyState] ?? story.storyState}</span>
                  {story.riskLevel && (
                    <span className={`rounded px-2 py-0.5 text-xs ${story.riskLevel === "low" ? "bg-green-100 text-green-800" : story.riskLevel === "medium" ? "bg-yellow-100 text-yellow-800" : "bg-red-100 text-red-800"}`}>
                      خطورة: {riskLabels[story.riskLevel] ?? story.riskLevel}
                    </span>
                  )}
                </span>
              </div>
              {story.enHeadline && <p className="mt-1 text-xs text-[var(--text-muted)]" dir="ltr">{story.enHeadline}</p>}
              <div className="mt-2 flex gap-2">
                <button onClick={() => act("approve", { storyId: story.id, decision: "approved" })} disabled={busy} className="rounded bg-green-600 px-2 py-1 text-xs font-semibold text-white disabled:opacity-50">
                  موافقة ونشر
                </button>
                <button onClick={() => act("approve", { storyId: story.id, decision: "rejected" })} disabled={busy} className="rounded border px-2 py-1 text-xs disabled:opacity-50">
                  رفض
                </button>
              </div>
            </article>
          ))}
          {!data.stories.length && <p className="text-sm text-[var(--text-muted)]">لا قصص بعد — شغّل الاكتشاف.</p>}
        </section>
      )}

      {tab === "sources" && (
        <section className="space-y-4">
          <form
            className="grid gap-2 rounded-lg border p-4 md:grid-cols-3"
            onSubmit={async (event) => {
              event.preventDefault();
              const saved = await act("upsert-source", { ...newSource, sourceType: newSource.sourceType, isEnabled: true });
              if (saved) setNewSource({ name: "", url: "", language: "ar", sourceType: "rss", isOfficial: false, pollingIntervalMinutes: 60 });
            }}
          >
            <input required value={newSource.name} onChange={(e) => setNewSource({ ...newSource, name: e.target.value })} placeholder="اسم المصدر" className="rounded border p-2 text-sm" aria-label="اسم المصدر" />
            <input required value={newSource.url} onChange={(e) => setNewSource({ ...newSource, url: e.target.value })} placeholder="https://…/rss" dir="ltr" className="rounded border p-2 text-sm" aria-label="رابط المصدر" />
            <select value={newSource.sourceType} onChange={(e) => setNewSource({ ...newSource, sourceType: e.target.value })} className="rounded border p-2 text-sm" aria-label="نوع المصدر">
              {["regulator", "bank", "financial_institution", "media", "rss", "api"].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <select value={newSource.language} onChange={(e) => setNewSource({ ...newSource, language: e.target.value })} className="rounded border p-2 text-sm" aria-label="اللغة">
              <option value="ar">عربي</option>
              <option value="en">English</option>
            </select>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={newSource.isOfficial} onChange={(e) => setNewSource({ ...newSource, isOfficial: e.target.checked })} /> مصدر رسمي</label>
            <button type="submit" disabled={busy} className="rounded-md bg-[var(--primary)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">إضافة مصدر</button>
          </form>
          <ul className="space-y-2">
            {sources.map((source) => (
              <li key={source.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                <div>
                  <strong>{source.name}</strong>{" "}
                  <span className="text-xs text-[var(--text-muted)]" dir="ltr">{source.url}</span>
                  {source.lastError && <div className="text-xs text-red-700">آخر خطأ: {source.lastError}</div>}
                </div>
                <button
                  onClick={async () => {
                    await act("toggle-source", { sourceId: source.id, enabled: !source.isEnabled });
                    setSources((prev) => prev.map((s) => (s.id === source.id ? { ...s, isEnabled: !s.isEnabled } : s)));
                  }}
                  disabled={busy}
                  className={`rounded px-2 py-1 text-xs font-semibold ${source.isEnabled ? "bg-green-100 text-green-800" : "bg-gray-100"}`}
                >
                  {source.isEnabled ? "مفعّل" : "معطّل"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "settings" && (
        <section className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border p-4 text-sm">
            <h2 className="mb-2 font-semibold">أوضاع التشغيل</h2>
            <label className="flex items-center gap-2 py-1"><input type="checkbox" checked={settings.shadowMode} onChange={(e) => setSettings({ ...settings, shadowMode: e.target.checked })} /> وضع الظل (Shadow Mode)</label>
            <label className="flex items-center gap-2 py-1"><input type="checkbox" checked={settings.autoPublishEnabled} onChange={(e) => setSettings({ ...settings, autoPublishEnabled: e.target.checked })} /> السماح بالنشر التلقائي للمنخفضة الخطورة فقط</label>
            <button onClick={() => act("update-settings", { shadowMode: settings.shadowMode, autoPublishEnabled: settings.autoPublishEnabled })} disabled={busy} className="mt-2 rounded-md bg-[var(--primary)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">حفظ</button>
            <p className="mt-2 text-xs text-[var(--text-muted)]">القصص عالية الخطورة أو المحظورة لا تُنشر تلقائياً أبداً، حتى لو طلب ذلك الوكيل.</p>
          </div>
          <div className="rounded-lg border p-4 text-sm">
            <h2 className="mb-2 font-semibold">حدود التكلفة (USD)</h2>
            <label className="block py-1">يومي: <input type="number" step="0.5" min="0" value={settings.dailyBudgetUsd} onChange={(e) => setSettings({ ...settings, dailyBudgetUsd: Number(e.target.value) })} className="w-24 rounded border p-1" /></label>
            <label className="block py-1">شهري: <input type="number" step="1" min="0" value={settings.monthlyBudgetUsd} onChange={(e) => setSettings({ ...settings, monthlyBudgetUsd: Number(e.target.value) })} className="w-24 rounded border p-1" /></label>
            <label className="block py-1">لكل قصة: <input type="number" step="0.05" min="0" value={settings.perStoryCostLimitUsd} onChange={(e) => setSettings({ ...settings, perStoryCostLimitUsd: Number(e.target.value) })} className="w-24 rounded border p-1" /></label>
            <button onClick={() => act("update-settings", { dailyBudgetUsd: settings.dailyBudgetUsd, monthlyBudgetUsd: settings.monthlyBudgetUsd, perStoryCostLimitUsd: settings.perStoryCostLimitUsd })} disabled={busy} className="mt-2 rounded-md bg-[var(--primary)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">حفظ الحدود</button>
          </div>
          <div className="rounded-lg border p-4 text-sm md:col-span-2">
            <h2 className="mb-2 font-semibold">النماذج</h2>
            <div className="grid gap-2 md:grid-cols-4">
              {(["discoveryModel", "researchModel", "draftingModel", "translateModel"] as const).map((key) => (
                <label key={key} className="block text-xs">{key}
                  <input value={settings[key]} onChange={(e) => setSettings({ ...settings, [key]: e.target.value })} className="mt-1 w-full rounded border p-2" dir="ltr" />
                </label>
              ))}
            </div>
            <button onClick={() => act("update-settings", { discoveryModel: settings.discoveryModel, researchModel: settings.researchModel, draftingModel: settings.draftingModel, translateModel: settings.translateModel })} disabled={busy} className="mt-3 rounded-md bg-[var(--primary)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">حفظ النماذج</button>
          </div>
        </section>
      )}
    </div>
  );
}
