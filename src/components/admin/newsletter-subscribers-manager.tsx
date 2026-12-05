"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Subscriber = {
  id: number;
  name: string | null;
  email: string;
  preferredLanguage: "ar" | "en";
  frequency: "daily" | "weekly";
  status: "pending" | "active" | "unsubscribed";
  confirmedAt: string | null;
  createdAt: string;
};

type ApiResult<T> = { ok?: boolean; data?: T; error?: { message?: string } };
type SubscriberListResponse = { subscribers: Subscriber[]; counts: Record<string, number> };

export function NewsletterSubscribersManager({ canDelete }: { canDelete: boolean }) {
  const [subscribers, setSubscribers] = useState<Subscriber[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<number[]>([]);
  const [filter, setFilter] = useState("pending");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/newsletter-subscribers", { cache: "no-store" });
      const result = await response.json() as ApiResult<SubscriberListResponse>;
      if (!response.ok || !result.ok || !result.data) throw new Error(result.error?.message ?? "Could not load subscribers.");
      setSubscribers(result.data.subscribers);
      setCounts(result.data.counts);
      setSelected([]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load subscribers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const loadInitial = async () => {
      try {
        const response = await fetch("/api/admin/newsletter-subscribers", { cache: "no-store" });
        const result = await response.json() as ApiResult<SubscriberListResponse>;
        if (!response.ok || !result.ok || !result.data) throw new Error(result.error?.message ?? "Could not load subscribers.");
        if (active) {
          setSubscribers(result.data.subscribers);
          setCounts(result.data.counts);
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load subscribers.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadInitial();
    return () => { active = false; };
  }, []);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return subscribers.filter((subscriber) => (filter === "all" || subscriber.status === filter)
      && (!needle || `${subscriber.name ?? ""} ${subscriber.email}`.toLowerCase().includes(needle)));
  }, [filter, search, subscribers]);

  const pendingCount = counts.pending ?? 0;
  const selectedPendingCount = subscribers.filter((subscriber) => selected.includes(subscriber.id) && subscriber.status === "pending").length;

  function selectAllVisible() {
    const visibleIds = visible.map((subscriber) => subscriber.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));
    setSelected((previous) => allSelected ? previous.filter((id) => !visibleIds.includes(id)) : [...new Set([...previous, ...visibleIds])]);
  }

  async function bulkAction(action: string, all = false) {
    if (!all && selected.length === 0) return;
    const isUnsubscribe = action.includes("unsubscribe");
    const isForce = action.includes("force_activate");
    const targetText = all ? "every pending subscriber" : `${selected.length} selected subscriber(s)`;
    const isDelete = action.includes("delete");
    const confirmation = isDelete
      ? `Permanently delete ${targetText}? Only unconfirmed pending requests without delivery history are removed.`
      : isForce
      ? `Force activate ${targetText}? This bypasses email address confirmation. Continue only for people whose signup consent is recorded.`
      : `${isUnsubscribe ? "Unsubscribe" : "Activate confirmed"} ${targetText}?`;
    if (!window.confirm(confirmation)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/admin/newsletter-subscribers/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(all ? {} : { ids: selected }) }),
      });
      const result = await response.json() as ApiResult<{ updated: number; deleted?: number; skippedUnconfirmed?: number; skipped?: number; forced?: boolean }>;
      if (!response.ok || !result.ok || !result.data) throw new Error(result.error?.message ?? "Bulk update failed.");
      const skipped = result.data.skippedUnconfirmed ?? result.data.skipped ?? 0;
      setMessage(isDelete
        ? `${result.data.deleted ?? result.data.updated} pending request(s) deleted${skipped ? `; ${skipped} left unchanged` : ""}.`
        : `${result.data.updated} subscriber(s) updated${skipped ? `; ${skipped} left unchanged` : ""}${result.data.forced ? ". Admin override recorded in the audit log." : "."}`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Bulk update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadExcelCsv() {
    setError("");
    try {
      const response = await fetch("/api/admin/newsletter-subscribers/export", { cache: "no-store" });
      if (!response.ok) throw new Error("Unable to download subscriber records. Administrator access may be required.");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "banki-news-subscribers.csv";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to download subscriber records.");
    }
  }

  async function deleteOne(subscriber: Subscriber) {
    if (!window.confirm(`Permanently delete the pending request from ${subscriber.email}?`)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/admin/newsletter-subscribers/${subscriber.id}`, { method: "DELETE" });
      const result = await response.json() as ApiResult<{ deleted: boolean }>;
      if (!response.ok || !result.ok) throw new Error(result.error?.message ?? "Unable to delete pending request.");
      setMessage("Pending request deleted.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to delete pending request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-black text-[var(--foreground)]">Newsletter Subscribers</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">Review subscriber status and manage pending requests in bulk. Force activation bypasses email confirmation, requires recorded signup consent, and is written to the admin audit log.</p>
      </header>

      {error && <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {message && <p role="status" className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap gap-3">
            <label className="text-sm font-semibold">Status
              <select value={filter} onChange={(event) => { setFilter(event.target.value); setSelected([]); }} className="mt-1 block rounded border bg-[var(--surface-elevated)] p-2">
                <option value="pending">Pending ({pendingCount})</option><option value="active">Active</option><option value="unsubscribed">Unsubscribed</option><option value="all">All statuses</option>
              </select>
            </label>
            <label className="text-sm font-semibold">Search
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or email" className="mt-1 block rounded border bg-[var(--surface-elevated)] p-2" />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={selectAllVisible} disabled={loading || visible.length === 0} className="rounded border px-3 py-2 text-sm font-semibold disabled:opacity-50">Select all visible ({visible.length})</button>
            <button type="button" onClick={() => setSelected([])} disabled={selected.length === 0} className="rounded border px-3 py-2 text-sm disabled:opacity-50">Clear selection</button>
            {canDelete && <button type="button" onClick={() => void downloadExcelCsv()} disabled={busy} className="rounded border px-3 py-2 text-sm font-semibold">Download Excel CSV</button>}
            <button type="button" onClick={() => void load()} disabled={loading || busy} className="rounded border px-3 py-2 text-sm disabled:opacity-50">Refresh</button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
          <button type="button" onClick={() => void bulkAction("activate_selected")} disabled={busy || selectedPendingCount === 0} className="rounded bg-emerald-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Activate selected confirmed ({selectedPendingCount})</button>
          <button type="button" onClick={() => void bulkAction("force_activate_selected")} disabled={busy || selectedPendingCount === 0} className="rounded border border-amber-700 px-3 py-2 text-sm font-bold text-amber-900 disabled:opacity-50">Force activate selected ({selectedPendingCount})</button>
          <button type="button" onClick={() => void bulkAction("unsubscribe_selected")} disabled={busy || selected.length === 0} className="rounded bg-rose-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Unsubscribe selected</button>
          {canDelete && <button type="button" onClick={() => void bulkAction("delete_selected_pending")} disabled={busy || selectedPendingCount === 0} className="rounded border border-rose-700 px-3 py-2 text-sm font-bold text-rose-800 disabled:opacity-50">Delete selected pending ({selectedPendingCount})</button>}
          <span className="mx-1 hidden border-l border-[var(--border)] sm:block" />
          <button type="button" onClick={() => void bulkAction("activate_all_pending", true)} disabled={busy || pendingCount === 0} className="rounded border border-emerald-700 px-3 py-2 text-sm font-bold text-emerald-800 disabled:opacity-50">Activate all confirmed pending</button>
          <button type="button" onClick={() => void bulkAction("force_activate_all_pending", true)} disabled={busy || pendingCount === 0} className="rounded border border-amber-700 px-3 py-2 text-sm font-bold text-amber-900 disabled:opacity-50">Force activate all pending ({pendingCount})</button>
          <button type="button" onClick={() => void bulkAction("unsubscribe_all_pending", true)} disabled={busy || pendingCount === 0} className="rounded border border-rose-700 px-3 py-2 text-sm font-bold text-rose-800 disabled:opacity-50">Unsubscribe all pending ({pendingCount})</button>
          {canDelete && <button type="button" onClick={() => void bulkAction("delete_all_pending", true)} disabled={busy || pendingCount === 0} className="rounded border border-red-900 px-3 py-2 text-sm font-bold text-red-900 disabled:opacity-50">Delete all unconfirmed pending ({pendingCount})</button>}
        </div>
        <p className="mt-2 text-xs text-[var(--text-muted)]">Bulk “all pending” actions apply to the full database, including subscribers outside this displayed list. Delete permanently removes only unconfirmed requests with no delivery history and is admin-only. The UTF-8 CSV download opens in Excel and preserves Arabic text.</p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead><tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--text-subtle)]"><th className="p-2">Select</th><th className="p-2">Subscriber</th><th className="p-2">Language / frequency</th><th className="p-2">Status</th><th className="p-2">Requested</th>{canDelete && <th className="p-2">Action</th>}</tr></thead>
            <tbody>
              {loading ? <tr><td className="p-4 text-[var(--text-muted)]" colSpan={canDelete ? 6 : 5}>Loading subscribers…</td></tr> : visible.map((subscriber) => (
                <tr key={subscriber.id} className="border-b border-[var(--border)] last:border-0">
                  <td className="p-2"><input aria-label={`Select ${subscriber.email}`} type="checkbox" checked={selected.includes(subscriber.id)} onChange={(event) => setSelected((previous) => event.target.checked ? [...previous, subscriber.id] : previous.filter((id) => id !== subscriber.id))} /></td>
                  <td className="p-2"><p className="font-semibold">{subscriber.name || "Unnamed"}</p><p className="text-xs text-[var(--text-muted)]">{subscriber.email}</p></td>
                  <td className="p-2">{subscriber.preferredLanguage.toUpperCase()} · {subscriber.frequency}</td>
                  <td className="p-2"><span className={`rounded-full px-2 py-1 text-xs font-bold ${subscriber.status === "active" ? "bg-emerald-100 text-emerald-800" : subscriber.status === "pending" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"}`}>{subscriber.status}{subscriber.status === "pending" && !subscriber.confirmedAt ? " · confirmation needed" : ""}</span></td>
                  <td className="p-2 text-xs text-[var(--text-muted)]">{new Date(subscriber.createdAt).toLocaleDateString()}</td>
                  {canDelete && <td className="p-2">{subscriber.status === "pending" && !subscriber.confirmedAt && <button type="button" onClick={() => void deleteOne(subscriber)} disabled={busy} className="rounded border border-rose-700 px-2 py-1 text-xs font-semibold text-rose-800 disabled:opacity-50">Delete request</button>}</td>}
                </tr>
              ))}
              {!loading && visible.length === 0 && <tr><td className="p-4 text-[var(--text-muted)]" colSpan={canDelete ? 6 : 5}>No subscribers match these filters.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-[var(--text-muted)]">Showing up to 1,000 recent records. Use “all pending” actions to reach the full pending audience.</p>
      </section>
    </div>
  );
}
