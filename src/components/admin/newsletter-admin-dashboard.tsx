"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RichTextEditor } from "@/components/admin/rich-text-editor";

type Category = { id: number; slug: string; nameAr: string; nameEn: string; sortOrder: number; isActive: number };
type Campaign = {
  id: number; subject: string; previewText: string | null; htmlContent: string; textContent: string | null;
  campaignType: string; language: "ar" | "en"; status: string; scheduledAt: string | null;
  recipientCount: number; acceptedCount: number; failedCount: number; openCount: number; clickCount: number;
  approvedAt: string | null; createdAt: string; storyCount: number;
};
type DashboardData = {
  metrics: Record<string, number>;
  growth: { day: string; count: number }[];
  campaigns: Campaign[];
  categories: Category[];
  deliveryStatus: Record<string, number>;
  config: { timeZone: string; dailyGenerationTime: string; dailyDeliveryTime: string; weeklyDay: number; weeklyGenerationTime: string; automaticGeneration: boolean; automaticSending: boolean; maxRecipientsPerCampaign: number };
  emailProvider: { name: string; configured: boolean };
};

const campaignLabels: Record<string, string> = {
  daily_digest: "Daily Digest", weekly_report: "Weekly Report", breaking_alert: "Breaking Alerts",
  financial_education: "Financial Education", industry_brief: "Banking Industry Brief", custom: "Custom",
};

export function NewsletterAdminDashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Campaign | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState({ campaignType: "custom", language: "ar" as "ar" | "en", subject: "", previewText: "", htmlContent: "", textContent: "" });
  const [scheduleAt, setScheduleAt] = useState<Record<number, string>>({});
  const [category, setCategory] = useState({ slug: "", nameAr: "", nameEn: "", sortOrder: 110, isActive: true });
  const [config, setConfig] = useState<DashboardData["config"] | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/newsletters", { cache: "no-store" });
    const result = await response.json() as { ok?: boolean; data?: DashboardData; error?: { message?: string } };
    if (!response.ok || !result.data) throw new Error(result.error?.message ?? "Unable to load newsletter data.");
    setData(result.data);
    setConfig(result.data.config);
  }, []);

  useEffect(() => {
    let active = true;
    void load().catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Unable to load newsletter data."); });
    const timer = window.setInterval(() => { void load().catch(() => undefined); }, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [load]);

  const campaigns = useMemo(() => data?.campaigns ?? [], [data]);
  const total = data?.metrics.total ?? 0;
  const selected = campaigns.find((campaign) => campaign.id === selectedId) ?? null;

  async function action(name: string, payload: unknown, allowLargeRetry = true) {
    setBusy(true); setError(""); setMessage("");
    try {
      const request = async (data: unknown) => {
        const response = await fetch("/api/admin/newsletters", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: name, data }),
        });
        const result = await response.json() as { ok?: boolean; data?: unknown; error?: { message?: string } };
        if (!response.ok || !result.ok) throw new Error(result.error?.message ?? "Newsletter action failed.");
        return result.data;
      };
      let result: unknown;
      try { result = await request(payload); }
      catch (reason) {
        const detail = reason instanceof Error ? reason.message : "Newsletter action failed.";
        if (!allowLargeRetry || !/confirm the recipient count|confirm the recipient count before approval|confirm the recipient count before sending/i.test(detail) || !window.confirm(`${detail}\n\nContinue?`)) throw reason;
        result = await request({ ...(payload as Record<string, unknown>), confirmLargeSend: true });
      }
      setMessage("Saved.");
      await load();
      return result;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Newsletter action failed.");
      return null;
    } finally { setBusy(false); }
  }

  async function generate(locale: "ar" | "en", campaignType: "daily_digest" | "weekly_report") {
    const result = await action("generate-draft", { locale, campaignType });
    if (result && typeof result === "object" && "campaignId" in result) setSelectedId(Number((result as { campaignId: number }).campaignId));
  }

  async function exportSubscribers() {
    setError("");
    try {
      const response = await fetch("/api/admin/newsletter-subscribers/export", { cache: "no-store" });
      if (!response.ok) throw new Error("Unable to export subscriber records.");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "newsletter-subscribers.csv";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to export subscriber records.");
    }
  }

  async function saveDraft() {
    if (!draft) return;
    await action("update-campaign", { campaignId: draft.id, subject: draft.subject, previewText: draft.previewText ?? "", htmlContent: draft.htmlContent, textContent: draft.textContent ?? "" });
  }

  async function createManualDraft(event: React.FormEvent) {
    event.preventDefault();
    const result = await action("create-draft", manual, false);
    if (result && typeof result === "object" && "campaignId" in result) {
      const campaignId = Number((result as { campaignId: number }).campaignId);
      setSelectedId(campaignId);
      setDraft({ id: campaignId, ...manual, status: "draft", scheduledAt: null, recipientCount: 0, acceptedCount: 0, failedCount: 0, openCount: 0, clickCount: 0, approvedAt: null, createdAt: new Date().toISOString(), storyCount: 0 });
      setManual({ campaignType: "custom", language: "ar", subject: "", previewText: "", htmlContent: "", textContent: "" });
      setManualOpen(false);
    }
  }

  async function saveCategory(item?: Category) {
    const value = item ?? category;
    await action("save-category", { id: item?.id, slug: value.slug, nameAr: value.nameAr, nameEn: value.nameEn, sortOrder: value.sortOrder, isActive: Boolean(value.isActive) }, false);
    if (!item) setCategory({ slug: "", nameAr: "", nameEn: "", sortOrder: (data?.categories.length ?? 0) * 10 + 10, isActive: true });
  }

  if (!data) return <div className="p-6 text-sm text-[var(--text-muted)]">Loading newsletter workspace…</div>;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-xs font-black uppercase tracking-[0.18em] text-[var(--accent)]">BANKI DAILY</p><h1 className="mt-1 text-2xl font-black text-[var(--foreground)]">Newsletter & Daily Digest</h1><p className="mt-2 text-sm text-[var(--text-muted)]">الخلاصة المصرفية — أهم الأخبار والتحديثات المصرفية والاقتصادية في مكان واحد.</p></div>
        <Link href="/ar/newsletter" target="_blank" className="rounded border border-[var(--border)] px-3 py-2 text-sm font-semibold">Open signup page</Link>
      </header>
      {message ? <p role="status" className="rounded bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p> : null}
      {error ? <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Total subscribers" value={total} /><Metric label="Confirmed" value={data.metrics.confirmed ?? 0} />
        <Metric label="Unconfirmed" value={data.metrics.unconfirmed ?? 0} /><Metric label="Unsubscribed" value={data.metrics.unsubscribed ?? 0} />
        <Metric label="Arabic" value={data.metrics.arabic ?? 0} /><Metric label="English" value={data.metrics.english ?? 0} />
        <Metric label="Joined today" value={data.metrics.joinedToday ?? 0} /><Metric label="Scheduled" value={campaigns.filter((c) => c.status === "scheduled").length} />
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[var(--border)] p-4">
          <h2 className="font-bold">Digest generation</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">Only published, recently source-verified stories are eligible. AI creates review drafts; it never sends them.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button disabled={busy} onClick={() => void generate("ar", "daily_digest")} className="rounded bg-[#0A2342] px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Generate Arabic Daily</button>
            <button disabled={busy} onClick={() => void generate("en", "daily_digest")} className="rounded bg-[#0A2342] px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Generate English Daily</button>
            <button disabled={busy} onClick={() => void generate("ar", "weekly_report")} className="rounded border px-3 py-2 text-sm font-bold disabled:opacity-50">Generate Arabic Weekly</button>
            <button disabled={busy} onClick={() => void generate("en", "weekly_report")} className="rounded border px-3 py-2 text-sm font-bold disabled:opacity-50">Generate English Weekly</button>
          </div>
          <p className="mt-3 text-xs text-[var(--text-subtle)]">SMTP: {data.emailProvider.configured ? "configured" : "not configured"} · Provider acceptance and confirmed delivery are tracked separately.</p>
        </div>
        <div className="rounded-xl border border-[var(--border)] p-4">
          <h2 className="font-bold">Delivery status</h2>
          <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            <StatusCount label="Provider accepted" value={data.deliveryStatus.accepted ?? 0} />
            <StatusCount label="Delivered (confirmed)" value={data.deliveryStatus.delivered ?? 0} />
            <StatusCount label="Bounced" value={data.deliveryStatus.bounced ?? 0} />
            <StatusCount label="Complaints" value={data.deliveryStatus.complained ?? 0} />
            <StatusCount label="Failed" value={data.deliveryStatus.failed ?? 0} />
          </div>
          <p className="mt-3 text-xs text-[var(--text-subtle)]">SMTP acceptance means the mail server accepted the message; it does not confirm inbox delivery.</p>
        </div>
      </section>

      <section className="rounded-xl border border-[var(--border)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold">Campaigns & review queue</h2><p className="text-xs text-[var(--text-muted)]">Latest daily Arabic: {campaigns.find((c) => c.campaignType === "daily_digest" && c.language === "ar")?.status ?? "not generated"} · English: {campaigns.find((c) => c.campaignType === "daily_digest" && c.language === "en")?.status ?? "not generated"}</p></div><div className="flex gap-2"><button onClick={() => setManualOpen((value) => !value)} className="rounded bg-[#0A2342] px-3 py-2 text-sm font-bold text-white">Create newsletter</button><Link href="/admin/marketing" className="rounded border px-3 py-2 text-sm font-bold text-[var(--accent)]">Legacy editor →</Link></div></div>
        {manualOpen ? <form onSubmit={(event) => void createManualDraft(event)} className="mt-4 grid gap-3 rounded-lg border border-[var(--border)] p-4">
          <div className="grid gap-3 sm:grid-cols-2"><select value={manual.campaignType} onChange={(event) => setManual({ ...manual, campaignType: event.target.value })} className="rounded border bg-[var(--surface)] p-2 text-sm">{Object.entries(campaignLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><select value={manual.language} onChange={(event) => setManual({ ...manual, language: event.target.value as "ar" | "en" })} className="rounded border bg-[var(--surface)] p-2 text-sm"><option value="ar">Arabic</option><option value="en">English</option></select></div>
          <input required minLength={5} maxLength={180} value={manual.subject} onChange={(event) => setManual({ ...manual, subject: event.target.value })} placeholder="Email subject" className="rounded border bg-[var(--surface)] p-2 text-sm" />
          <input maxLength={255} value={manual.previewText} onChange={(event) => setManual({ ...manual, previewText: event.target.value })} placeholder="Preview text" className="rounded border bg-[var(--surface)] p-2 text-sm" />
          <RichTextEditor value={manual.htmlContent} onChange={(htmlContent) => setManual({ ...manual, htmlContent })} placeholder="Write newsletter content" />
          <textarea rows={4} value={manual.textContent} onChange={(event) => setManual({ ...manual, textContent: event.target.value })} placeholder="Optional plain-text version" className="rounded border bg-[var(--surface)] p-2 font-mono text-xs" />
          <button disabled={busy} className="w-fit rounded border px-3 py-2 text-sm font-bold disabled:opacity-50">Save draft for review</button>
        </form> : null}
        <div className="mt-4 overflow-x-auto"><table className="w-full text-start text-sm"><thead><tr className="border-b text-xs text-[var(--text-subtle)]"><th className="p-2">Subject</th><th className="p-2">Edition</th><th className="p-2">Language</th><th className="p-2">Status</th><th className="p-2">Accepted / failed</th><th className="p-2">Actions</th></tr></thead><tbody>
          {campaigns.map((campaign) => <tr key={campaign.id} className="border-b border-[var(--border)]"><td className="max-w-[22rem] p-2"><button onClick={() => { setSelectedId(campaign.id); setDraft(campaign); }} className="text-start font-semibold text-[var(--accent)] hover:underline">{campaign.subject}</button></td><td className="p-2">{campaignLabels[campaign.campaignType] ?? campaign.campaignType}</td><td className="p-2 uppercase">{campaign.language}</td><td className="p-2">{campaign.status}</td><td className="p-2">{campaign.acceptedCount} / {campaign.failedCount}</td><td className="p-2"><div className="flex flex-wrap gap-2">
            <button disabled={busy} onClick={() => void action("duplicate-campaign", { campaignId: campaign.id }, false)} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-50">Duplicate</button>
            {campaign.status === "ready_for_review" ? <button disabled={busy} onClick={() => void action("approve-campaign", { campaignId: campaign.id, ...(scheduleAt[campaign.id] ? { scheduleAt: new Date(scheduleAt[campaign.id]).toISOString() } : {}) })} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-50">{campaign.campaignType === "daily_digest" && !scheduleAt[campaign.id] ? `Approve & schedule ${config?.dailyDeliveryTime ?? "09:00"}` : scheduleAt[campaign.id] ? "Approve & schedule" : "Approve"}</button> : null}
            {["approved", "sending", "partially_failed"].includes(campaign.status) ? <button disabled={busy} onClick={() => { if (window.confirm(`Proceed with the ${campaigns.find((c) => c.id === campaign.id)?.language.toUpperCase()} edition? Only confirmed, eligible subscribers are included. Delivery is batched and SMTP acceptance is not inbox confirmation.`)) void action("send-campaign", { campaignId: campaign.id }); }} className="rounded bg-[#0A2342] px-2 py-1 text-xs font-bold text-white disabled:opacity-50">{campaign.status === "sending" ? "Continue batch" : campaign.status === "partially_failed" ? "Retry eligible failures" : "Send now"}</button> : null}
            {["draft", "ready_for_review", "approved", "scheduled"].includes(campaign.status) ? <button disabled={busy} onClick={() => void action("test-campaign", { campaignId: campaign.id }, false)} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-50">Test email</button> : null}
            {campaign.status === "ready_for_review" ? <input aria-label="Schedule time" type="datetime-local" value={scheduleAt[campaign.id] ?? ""} onChange={(event) => setScheduleAt((current) => ({ ...current, [campaign.id]: event.target.value }))} className="max-w-48 rounded border px-2 py-1 text-xs" /> : null}
            {["draft", "ready_for_review", "approved", "scheduled"].includes(campaign.status) ? <button disabled={busy} onClick={() => { if (window.confirm("Cancel this campaign? It has not started delivery.")) void action("cancel-campaign", { campaignId: campaign.id }, false); }} className="rounded border border-red-300 px-2 py-1 text-xs font-bold text-red-700 disabled:opacity-50">Cancel</button> : null}
          </div></td></tr>)}
          {!campaigns.length ? <tr><td className="p-3 text-[var(--text-muted)]" colSpan={6}>No campaigns yet. Generate a digest draft or create one in the campaign editor.</td></tr> : null}
        </tbody></table></div>
      </section>

      {selected && draft ? <section className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-[var(--border)] p-4">
          <div className="flex justify-between gap-3"><h2 className="font-bold">Editor · #{draft.id}</h2><span className="text-xs text-[var(--text-muted)]">{draft.status} · {draft.storyCount} article references</span></div>
          <input value={draft.subject} onChange={(event) => setDraft({ ...draft, subject: event.target.value })} maxLength={180} className="w-full rounded border border-[var(--border)] bg-[var(--surface)] p-2" aria-label="Email subject" />
          <input value={draft.previewText ?? ""} onChange={(event) => setDraft({ ...draft, previewText: event.target.value })} maxLength={255} className="w-full rounded border border-[var(--border)] bg-[var(--surface)] p-2" placeholder="Preview text" />
          <RichTextEditor value={draft.htmlContent} onChange={(htmlContent) => setDraft({ ...draft, htmlContent })} placeholder="Newsletter content" />
          <textarea value={draft.textContent ?? ""} onChange={(event) => setDraft({ ...draft, textContent: event.target.value })} rows={5} className="w-full rounded border border-[var(--border)] bg-[var(--surface)] p-2 font-mono text-xs" aria-label="Plain-text email alternative" />
          <div className="flex gap-2"><button disabled={busy || !["draft", "ready_for_review"].includes(draft.status)} onClick={() => void saveDraft()} className="rounded bg-[#0A2342] px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Save edits</button><button onClick={() => { setSelectedId(null); setDraft(null); }} className="rounded border px-3 py-2 text-sm">Close</button></div>
          <p className="text-xs text-[var(--text-subtle)]">The preview and stored campaign use the selected edition. Article links and original headlines are fixed from published article snapshots.</p>
        </div>
        <div className="rounded-xl border border-[var(--border)] p-2"><p className="p-2 text-xs font-bold uppercase text-[var(--text-subtle)]">Isolated email preview</p><iframe title="Newsletter email preview" sandbox="" srcDoc={draft.htmlContent} className="h-[760px] w-full rounded border border-[var(--border)]" /></div>
      </section> : null}

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[var(--border)] p-4">
          <h2 className="font-bold">Categories & preferences</h2>
          <form onSubmit={(event) => { event.preventDefault(); void saveCategory(); }} className="mt-3 grid gap-2 sm:grid-cols-2">
            <input required value={category.slug} onChange={(event) => setCategory({ ...category, slug: event.target.value })} placeholder="slug" className="rounded border bg-[var(--surface)] p-2 text-sm" />
            <input required value={category.sortOrder} type="number" onChange={(event) => setCategory({ ...category, sortOrder: Number(event.target.value) })} placeholder="Order" className="rounded border bg-[var(--surface)] p-2 text-sm" />
            <input required value={category.nameAr} onChange={(event) => setCategory({ ...category, nameAr: event.target.value })} placeholder="Arabic category name" dir="rtl" className="rounded border bg-[var(--surface)] p-2 text-sm" />
            <input required value={category.nameEn} onChange={(event) => setCategory({ ...category, nameEn: event.target.value })} placeholder="English category name" className="rounded border bg-[var(--surface)] p-2 text-sm" />
            <button disabled={busy} className="rounded border px-3 py-2 text-sm font-bold disabled:opacity-50">Add category</button>
          </form>
          <ul className="mt-4 space-y-2">{data.categories.map((item) => <li key={item.id} className="grid gap-2 rounded border border-[var(--border)] p-2 sm:grid-cols-2">
            <input aria-label="Arabic category" dir="rtl" value={item.nameAr} onChange={(event) => setData({ ...data, categories: data.categories.map((row) => row.id === item.id ? { ...row, nameAr: event.target.value } : row) })} className="rounded border bg-[var(--surface)] p-2 text-sm" />
            <input aria-label="English category" value={item.nameEn} onChange={(event) => setData({ ...data, categories: data.categories.map((row) => row.id === item.id ? { ...row, nameEn: event.target.value } : row) })} className="rounded border bg-[var(--surface)] p-2 text-sm" />
            <label className="text-xs">Display order<input type="number" value={item.sortOrder} onChange={(event) => setData({ ...data, categories: data.categories.map((row) => row.id === item.id ? { ...row, sortOrder: Number(event.target.value) } : row) })} className="ml-2 w-20 rounded border bg-[var(--surface)] p-1 text-sm" /></label>
            <div className="flex gap-2"><button disabled={busy} onClick={() => void saveCategory(item)} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-50">Save</button><button disabled={busy} onClick={() => void saveCategory({ ...item, isActive: item.isActive ? 0 : 1 })} className="rounded border px-2 py-1 text-xs disabled:opacity-50">{item.isActive ? "Deactivate" : "Activate"}</button></div>
          </li>)}</ul>
        </div>
        <div className="space-y-4 rounded-xl border border-[var(--border)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-bold">Subscriber administration</h2><div className="flex gap-3"><button type="button" onClick={() => void exportSubscribers()} className="text-sm font-bold text-[var(--accent)]">Export records</button><Link href="/admin#marketing-snapshot" className="text-sm font-bold text-[var(--accent)]">Open subscriber manager →</Link></div></div>
          <p className="text-sm text-[var(--text-muted)]">Export and individual subscriber status tools remain in the existing protected admin panel.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs font-semibold">Time zone<input value={config?.timeZone ?? ""} onChange={(event) => config && setConfig({ ...config, timeZone: event.target.value })} className="mt-1 w-full rounded border bg-[var(--surface)] p-2 text-sm" /></label>
            <label className="text-xs font-semibold">Daily draft generation time<input type="time" value={config?.dailyGenerationTime ?? "08:00"} onChange={(event) => config && setConfig({ ...config, dailyGenerationTime: event.target.value })} className="mt-1 w-full rounded border bg-[var(--surface)] p-2 text-sm" /></label>
            <label className="text-xs font-semibold">Daily delivery time<input type="time" value={config?.dailyDeliveryTime ?? "09:00"} onChange={(event) => config && setConfig({ ...config, dailyDeliveryTime: event.target.value })} className="mt-1 w-full rounded border bg-[var(--surface)] p-2 text-sm" /></label>
            <label className="text-xs font-semibold">Weekly day (0=Sun)<input type="number" min={0} max={6} value={config?.weeklyDay ?? 1} onChange={(event) => config && setConfig({ ...config, weeklyDay: Number(event.target.value) })} className="mt-1 w-full rounded border bg-[var(--surface)] p-2 text-sm" /></label>
            <label className="text-xs font-semibold">Weekly generation time<input type="time" value={config?.weeklyGenerationTime ?? "07:00"} onChange={(event) => config && setConfig({ ...config, weeklyGenerationTime: event.target.value })} className="mt-1 w-full rounded border bg-[var(--surface)] p-2 text-sm" /></label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={config?.automaticGeneration ?? false} onChange={(event) => config && setConfig({ ...config, automaticGeneration: event.target.checked })} />Automatically generate review drafts on schedule</label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={config?.automaticSending ?? false} onChange={(event) => config && setConfig({ ...config, automaticSending: event.target.checked })} />Automatically send approved and scheduled campaigns</label>
            <label className="text-xs font-semibold sm:col-span-2">Maximum recipients per campaign<input type="number" min={1} max={100000} value={config?.maxRecipientsPerCampaign ?? 2000} onChange={(event) => config && setConfig({ ...config, maxRecipientsPerCampaign: Number(event.target.value) })} className="mt-1 w-full rounded border bg-[var(--surface)] p-2 text-sm" /></label>
          </div>
          <button disabled={busy || !config} onClick={() => config && void action("update-config", config, false)} className="rounded bg-[#0A2342] px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Save configuration</button>
          <p className="text-xs text-[var(--text-subtle)]">Automatic sending is disabled. A human must approve every campaign; approving a daily digest schedules it for the configured delivery time. Time zone: {config?.timeZone}.</p>
          <div className="flex items-center gap-2"><Link href="/admin/settings" className="rounded border px-3 py-2 text-sm font-semibold">SMTP diagnostics →</Link></div>
        </div>
      </section>
      <p className="text-xs text-[var(--text-subtle)]">Subscriber growth in the last seven days: {data.growth.map((day) => `${day.day}: ${day.count}`).join(" · ") || "no new subscribers"}. Opens are client-dependent estimates; no inbox placement is inferred.</p>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"><p className="text-xs font-semibold text-[var(--text-subtle)]">{label}</p><p className="mt-2 text-2xl font-black text-[var(--foreground)]">{value.toLocaleString()}</p></div>;
}

function StatusCount({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg bg-[var(--surface)] p-2"><p className="text-[11px] text-[var(--text-subtle)]">{label}</p><p className="mt-1 font-bold">{Number(value ?? 0).toLocaleString()}</p></div>;
}
