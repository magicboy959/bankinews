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
  platform: "facebook" | "website" | "rss" | "other";
  platformObjectId: string | null;
  language: string;
  categorySlug: string | null;
  sourceClass: "official_primary" | "independent_news_media" | "discovery_aggregation";
  isEnabled: number | boolean;
  verificationStatus: "unverified" | "verified" | "revoked" | string;
  registeredBy: number | null;
  verifiedBy: number | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastSuccessfulPostAt: string | null;
  accessStatus: string;
  lastError: string | null;
  consecutiveFailures: number;
  organizationId: number | null;
  organizationNameAr: string | null;
  organizationNameEn: string | null;
  organizationCategory: string | null;
  postsDiscovered: number;
  articlesGenerated: number;
};

type Organization = { id: number; nameAr: string; nameEn: string; category: string };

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
  organizations: Organization[];
  counts: { state: string; count: number }[];
  stories: Story[];
  jobs: { id: number; jobType: string; storyId: number | null; status: string; attempts: number; errorMessage: string | null; createdAt: string }[];
  usage: { day: string; costUsd: string; inputTokens: string; outputTokens: string; calls: number }[];
  rules: { ruleKey: string; description: string | null; isImmutable: number }[];
  monitoring: {
    operations: { agentName: string; action: string; status: string; model: string | null; detail: unknown; createdAt: string }[];
    queue: { pending: number | null; processing: number | null; failed: number | null };
    sources: { enabled: number | null; withFailures: number | null; paused: number | null; unverified?: number | null };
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

const sourceCandidates = [
  { ar: "بنك السودان المركزي", en: "Central Bank of Sudan", url: "https://cbos.gov.sd", socialUrl: "https://www.facebook.com/CentralBankOfSudan", category: "regulator", sourceClass: "official_primary", evidence: "CBOS publication names the website and Facebook page." },
  { ar: "بنك الخرطوم", en: "Bank of Khartoum", url: "https://www.bankofkhartoum.com/sudan/", socialUrl: "https://www.facebook.com/bankofkhartoum", category: "bank", sourceClass: "official_primary", evidence: "Bank documents use the domain and Facebook handle; BDSF directory also lists a legacy domain." },
  { ar: "بنك أم درمان الوطني", en: "Omdurman National Bank", url: "https://www.onb-sd.com/en/", category: "bank", sourceClass: "official_primary", evidence: "Live site identifies the bank; a BDSF listing also names omd-bank.com." },
  { ar: "بنك فيصل الإسلامي", en: "Faisal Islamic Bank Sudan", url: "", category: "bank", evidence: "BDSF lists fibsudan.com, but that domain currently redirects to unrelated gambling content; excluded pending bank confirmation." },
  { ar: "البنك السوداني الفرنسي", en: "Sudanese French Bank", url: "https://www.sfbank.net", category: "bank", sourceClass: "official_primary", evidence: "Domain listed by BDSF; live ownership and availability not confirmed." },
  { ar: "البنك الزراعي التجاري", en: "Farmers Commercial Bank", url: "https://www.fcb.sd", category: "bank", sourceClass: "official_primary", evidence: "Domain listed by BDSF; live ownership and availability not confirmed." },
  { ar: "بنك العمال الوطني", en: "Workers’ National Bank", url: "https://www.wnb-sd.com", category: "bank", sourceClass: "official_primary", evidence: "Website and contact domain listed on a CBOS bank profile; live availability not confirmed." },
  { ar: "بنك الثروة الحيوانية", en: "Animal Resources Bank", url: "https://www.ar-bank.sd", category: "bank", sourceClass: "official_primary", evidence: "Domain listed by BDSF; live ownership and availability not confirmed." },
  { ar: "بنك النيل للتجارة والتنمية", en: "Al Nile Bank", url: "https://alnilebank.com", category: "bank", sourceClass: "official_primary", evidence: "Live bank contact page and bank documents use this domain." },
  { ar: "بنك السلام السودان", en: "Al Salam Bank Sudan", url: "https://www.alsalambank.net", category: "bank", sourceClass: "official_primary", evidence: "Domain listed by BDSF; live ownership and availability not confirmed." },
  { ar: "البنك الإسلامي السوداني", en: "Sudanese Islamic Bank", url: "https://www.sib.sd", category: "bank", sourceClass: "official_primary", evidence: "Domain listed by BDSF; live ownership and availability not confirmed." },
  { ar: "وكالة السودان للأنباء", en: "Sudan News Agency", url: "https://www.suna.sd/en", socialUrl: "https://www.facebook.com/SudanNewsAgency", category: "news", sourceClass: "official_primary", evidence: "Live agency site embeds the Facebook Page and publishes current stories." },
] as const;

export function BankiAiDashboard({
  initialSettings,
  initialSources,
  initialOrganizations,
  openAiConfigured,
}: {
  initialSettings: Settings;
  initialSources: Source[];
  initialOrganizations: Organization[];
  openAiConfigured: boolean;
}) {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [sources, setSources] = useState<Source[]>(initialSources);
  const [organizations, setOrganizations] = useState<Organization[]>(initialOrganizations);
  const [settings, setSettings] = useState<Settings>(initialSettings);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"overview" | "stories" | "sources" | "settings">("overview");
  const [newSource, setNewSource] = useState<{ organizationId: string; nameAr: string; nameEn: string; organizationCategory: string; sourceClass: Source["sourceClass"]; url: string; platform: string; platformObjectId: string; language: string; pollingIntervalMinutes: number }>({
    organizationId: "", nameAr: "", nameEn: "", organizationCategory: "bank", sourceClass: "official_primary" as const,
    url: "", platform: "rss", platformObjectId: "", language: "ar", pollingIntervalMinutes: 60,
  });

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/ai/newsroom");
    const json = (await response.json()) as { ok: boolean; data?: DashboardData; error?: { message: string } };
    if (json.ok && json.data) {
      setData(json.data);
      setSettings(json.data.settings);
      setSources(json.data.sources);
      setOrganizations(json.data.organizations);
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
              <li>المصادر الموثّقة والمفعّلة: {Number(sourceHealth?.enabled ?? 0)} · بانتظار التوثيق: {Number(sourceHealth?.unverified ?? 0)} · بها أخطاء: {Number(sourceHealth?.withFailures ?? 0)} · متوقفة بعد تكرار الفشل: {Number(sourceHealth?.paused ?? 0)}</li>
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
          <section className="rounded-lg border p-4">
            <h3 className="font-semibold">مرشّحو المصادر الرسمية — غير موثّقين وغير مفعّلين</h3>
            <p className="my-2 text-xs text-[var(--text-muted)]">هذه روابط مرشحة فقط. أُخذت روابط البنوك من دليل اتحاد ضمان الودائع أو موقع الجهة نفسه. أضف الرابط بعد مراجعتك؛ التسجيل لا يوثّق المصدر ولا يفعّله. لم أضف RSS أو صفحات Facebook لم أتمكن من تأكيد ملكيتها.</p>
            <ul className="space-y-2">
              {sourceCandidates.map((candidate) => <li key={candidate.en} className="flex flex-wrap items-start justify-between gap-3 rounded border p-2 text-xs">
                <div><strong>{candidate.ar} · {candidate.en}</strong><div className="mt-1 text-[var(--text-muted)]">{candidate.evidence}</div>{candidate.url && <a className="mt-1 block break-all underline" href={candidate.url} target="_blank" rel="noreferrer" dir="ltr">Website: {candidate.url}</a>}{"socialUrl" in candidate && candidate.socialUrl && <a className="mt-1 block break-all underline" href={candidate.socialUrl} target="_blank" rel="noreferrer" dir="ltr">Facebook: {candidate.socialUrl}</a>}<div className="mt-1 text-[var(--text-muted)]">No official RSS feed confirmed in this review.</div></div>
                {candidate.url && <button type="button" className="rounded border px-2 py-1" onClick={() => {
                  const organization = organizations.find((item) => item.nameEn.toLowerCase() === candidate.en.toLowerCase());
                  setNewSource({ ...newSource, organizationId: organization ? String(organization.id) : "", nameAr: candidate.ar, nameEn: candidate.en, organizationCategory: candidate.category, sourceClass: candidate.sourceClass, url: candidate.url, platform: "website", platformObjectId: "", language: "ar", pollingIntervalMinutes: 60 });
                }}>جهّز للتسجيل غير الموثّق</button>}
              </li>)}
            </ul>
          </section>
          <form
            className="grid gap-2 rounded-lg border p-4 md:grid-cols-3"
            onSubmit={async (event) => {
              event.preventDefault();
              const saved = await act("register-source", {
                organizationId: newSource.organizationId ? Number(newSource.organizationId) : null,
                nameAr: newSource.organizationId ? undefined : newSource.nameAr,
                nameEn: newSource.organizationId ? undefined : newSource.nameEn,
                organizationCategory: newSource.organizationCategory,
                sourceClass: newSource.sourceClass,
                url: newSource.url,
                platform: newSource.platform,
                platformObjectId: newSource.platformObjectId || null,
                language: newSource.language,
                pollingIntervalMinutes: newSource.pollingIntervalMinutes,
              });
              if (saved) setNewSource({ ...newSource, url: "", platformObjectId: "" });
            }}
          >
            <label className="grid gap-1 text-xs">المؤسسة
              <select value={newSource.organizationId} onChange={(e) => setNewSource({ ...newSource, organizationId: e.target.value })} className="rounded border p-2 text-sm">
                <option value="">إضافة مؤسسة جديدة</option>
                {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.nameAr} / {organization.nameEn}</option>)}
              </select>
            </label>
            {!newSource.organizationId && <>
              <label className="grid gap-1 text-xs">اسم المؤسسة بالعربية
                <input required value={newSource.nameAr} onChange={(e) => setNewSource({ ...newSource, nameAr: e.target.value })} className="rounded border p-2 text-sm" />
              </label>
              <label className="grid gap-1 text-xs">Organization name in English
                <input required value={newSource.nameEn} onChange={(e) => setNewSource({ ...newSource, nameEn: e.target.value })} className="rounded border p-2 text-sm" dir="ltr" />
              </label>
              <label className="grid gap-1 text-xs">تصنيف المؤسسة
                <select value={newSource.organizationCategory} onChange={(e) => setNewSource({ ...newSource, organizationCategory: e.target.value })} className="rounded border p-2 text-sm">
                  <option value="regulator">جهة تنظيمية</option><option value="bank">بنك</option>
                  <option value="financial_institution">مؤسسة مالية</option><option value="news">جهة إخبارية</option><option value="other">أخرى</option>
                </select>
              </label>
            </>}
            <label className="grid gap-1 text-xs">رابط المصدر الرسمي
              <input required type="url" value={newSource.url} onChange={(e) => setNewSource({ ...newSource, url: e.target.value })} placeholder="https://…" dir="ltr" className="rounded border p-2 text-sm" />
            </label>
            <label className="grid gap-1 text-xs">تصنيف المصدر
              <select value={newSource.sourceClass} onChange={(e) => setNewSource({ ...newSource, sourceClass: e.target.value as typeof newSource.sourceClass })} className="rounded border p-2 text-sm">
                <option value="official_primary">مصدر رسمي أولي</option>
                <option value="independent_news_media">وسيلة إعلام مستقلة راسخة</option>
                <option value="discovery_aggregation">اكتشاف وتجميع — لا يجيز النشر الآلي منفرداً</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs">المنصة
              <select value={newSource.platform} onChange={(e) => setNewSource({ ...newSource, platform: e.target.value })} className="rounded border p-2 text-sm">
                <option value="facebook">Facebook</option><option value="website">Website</option><option value="rss">RSS / Atom</option><option value="other">Other (disabled until supported)</option>
              </select>
            </label>
            {newSource.platform === "facebook" && <label className="grid gap-1 text-xs">Facebook Page ID — verify manually
              <input value={newSource.platformObjectId} onChange={(e) => setNewSource({ ...newSource, platformObjectId: e.target.value })} inputMode="numeric" dir="ltr" className="rounded border p-2 text-sm" />
            </label>}
            <label className="grid gap-1 text-xs">لغة المحتوى
              <select value={newSource.language} onChange={(e) => setNewSource({ ...newSource, language: e.target.value })} className="rounded border p-2 text-sm"><option value="ar">عربي</option><option value="en">English</option></select>
            </label>
            <label className="grid gap-1 text-xs">فاصل الفحص بالدقائق
              <input type="number" min={5} max={1440} value={newSource.pollingIntervalMinutes} onChange={(e) => setNewSource({ ...newSource, pollingIntervalMinutes: Number(e.target.value) })} className="rounded border p-2 text-sm" />
            </label>
            <button type="submit" disabled={busy} className="rounded-md bg-[var(--primary)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">تسجيل كمصدر غير موثّق ومعطّل</button>
          </form>
          <ul className="space-y-2">
            {sources.map((source) => (
              <li key={source.id} className="space-y-3 rounded-lg border p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <strong>{source.organizationNameAr || source.name}</strong>
                    {source.organizationNameEn && <span className="ms-2 text-xs text-[var(--text-muted)]">{source.organizationNameEn}</span>}
                    <div className="mt-1 break-all text-xs text-[var(--text-muted)]" dir="ltr">{source.url}</div>
                    <div className="mt-2 flex flex-wrap gap-2 text-xs">
                      <span className="rounded bg-slate-100 px-2 py-1">{source.platform}</span>
                      <span className="rounded bg-slate-100 px-2 py-1">{source.sourceClass === "official_primary" ? "رسمي أولي" : source.sourceClass === "independent_news_media" ? "إعلام مستقل" : "اكتشاف وتجميع · لا نشر آلي منفرد"}</span>
                      <span className={`rounded px-2 py-1 ${source.verificationStatus === "verified" ? "bg-green-100 text-green-800" : source.verificationStatus === "revoked" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>
                        {source.verificationStatus === "verified" ? "موثّق إدارياً" : source.verificationStatus === "revoked" ? "ملغى" : "غير موثّق"}
                      </span>
                      <span className={`rounded px-2 py-1 ${source.isEnabled ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-700"}`}>{source.isEnabled ? "مفعّل" : "معطّل"}</span>
                      <span className="rounded bg-slate-100 px-2 py-1">الوصول: {source.accessStatus}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {source.verificationStatus !== "verified" && <button onClick={() => act("verify-source", { sourceId: source.id })} disabled={busy} className="rounded border border-green-300 px-2 py-1 text-xs font-semibold text-green-800">تحقّق من الهوية</button>}
                    {source.verificationStatus === "verified" && <button onClick={() => act("toggle-source", { sourceId: source.id, enabled: !source.isEnabled })} disabled={busy} className="rounded border px-2 py-1 text-xs font-semibold">{source.isEnabled ? "تعطيل" : "تفعيل"}</button>}
                    {source.verificationStatus !== "revoked" && <button onClick={() => {
                      const reason = window.prompt("سبب إلغاء المصدر:");
                      if (reason?.trim()) void act("revoke-source", { sourceId: source.id, reason: reason.trim() });
                    }} disabled={busy} className="rounded border border-red-300 px-2 py-1 text-xs text-red-800">إلغاء المصدر</button>}
                  </div>
                </div>
                <div className="grid gap-2 text-xs text-[var(--text-muted)] md:grid-cols-4">
                  <div>تحقّق بواسطة: {source.verifiedByName || (source.verifiedBy ? `#${source.verifiedBy}` : "—")} · {source.verifiedAt ? new Date(source.verifiedAt).toLocaleString() : "—"}</div>
                  <div>آخر فحص: {source.lastCheckedAt ? new Date(source.lastCheckedAt).toLocaleString() : "—"}</div>
                  <div>آخر جمع ناجح: {source.lastSuccessAt ? new Date(source.lastSuccessAt).toLocaleString() : "—"}</div>
                  <div>آخر منشور: {source.lastSuccessfulPostAt ? new Date(source.lastSuccessfulPostAt).toLocaleString() : "—"}</div>
                  <div>منشورات مكتشفة: {Number(source.postsDiscovered ?? 0)}</div>
                  <div>قصص لها مسودات: {Number(source.articlesGenerated ?? 0)}</div>
                  <div>إخفاقات متتالية: {Number(source.consecutiveFailures ?? 0)}</div>
                  <div>المنصة / نوع المؤسسة: {source.platform} / {source.organizationCategory || "قديم"}</div>
                </div>
                {source.lastError && <div className="rounded bg-red-50 p-2 text-xs text-red-800">آخر خطأ: {source.lastError}</div>}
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
