"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Permission =
  | "sources:read" | "articles:read" | "articles:create" | "articles:edit" | "articles:publish"
  | "newsroom:read" | "newsroom:process" | "exchange_rates:read" | "exchange_rates:manage"
  | "newsletters:read" | "newsletters:draft" | "newsletters:send"
  | "sources:manage" | "subscribers:manage" | "settings:manage";
type Account = { id: number; name: string; purpose: string; isActive: number | boolean; isArchived: number | boolean; createdAt: string; updatedAt: string };
type Credential = { id: number; accountId: number; tokenId: string; tokenHint: string; label: string; createdAt: string; expiresAt: string | null; revokedAt: string | null; lastUsedAt: string | null };
type Grant = { accountId: number; permission: Permission; isGranted: number | boolean; updatedAt: string };
type Activity = { id: number; accountId: number | null; action: string; entityType: string | null; entityId: number | null; outcome: string; metadata: unknown; createdAt: string };
type ApiResult = { ok: boolean; data?: { accounts: Account[]; credentials: Credential[]; permissions: Grant[]; activity: Activity[] }; error?: { message?: string } };
type TokenResult = { ok?: boolean; data?: { token?: string; tokenHint?: string }; error?: { message?: string } };

const permissions: Array<{ value: Permission; label: string; privileged?: boolean }> = [
  { value: "sources:read", label: "Read approved sources" },
  { value: "articles:read", label: "Read articles" },
  { value: "articles:create", label: "Create article drafts" },
  { value: "articles:edit", label: "Edit article drafts" },
  { value: "articles:publish", label: "Publish articles", privileged: true },
  { value: "newsroom:read", label: "Read newsroom evidence and status" },
  { value: "newsroom:process", label: "Discover and process approved sources" },
  { value: "exchange_rates:read", label: "Read exchange-rate observations" },
  { value: "exchange_rates:manage", label: "Create and edit exchange-rate observations" },
  { value: "newsletters:read", label: "Read newsletter status (aggregate only)" },
  { value: "newsletters:draft", label: "Generate newsletter drafts" },
  { value: "newsletters:send", label: "Send newsletters", privileged: true },
  { value: "sources:manage", label: "Manage registered sources (no trust elevation or permanent deletion)", privileged: true },
  { value: "subscribers:manage", label: "Manage consent-safe subscriber workflows (no bulk export or destructive actions)", privileged: true },
  { value: "settings:manage", label: "Manage approved operational settings only", privileged: true },
];
const defaultPermissions: Permission[] = [
  "sources:read", "articles:read", "articles:create", "articles:edit", "newsroom:read", "newsroom:process",
  "exchange_rates:read", "exchange_rates:manage", "newsletters:read", "newsletters:draft",
];

export function ServiceAccountsManager() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [name, setName] = useState("Hunger Automation");
  const [purpose, setPurpose] = useState("Autonomous BankiNews newsroom operations.");
  const [tokenLabel, setTokenLabel] = useState("Hunger Mac token");
  const [expiresAt, setExpiresAt] = useState("");
  const [selected, setSelected] = useState<Permission[]>(defaultPermissions);
  const [oneTimeToken, setOneTimeToken] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const reload = useCallback(async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/admin/service-accounts", { cache: "no-store" });
      const result = await response.json() as ApiResult;
      if (!response.ok || !result.ok || !result.data) throw new Error(result.error?.message || "Unable to load service accounts.");
      setAccounts(result.data.accounts);
      setCredentials(result.data.credentials);
      setGrants(result.data.permissions);
      setActivity(result.data.activity);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to load service accounts."); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void Promise.resolve().then(() => reload()); }, [reload]);

  const grantMap = useMemo(() => new Map(grants.map((grant) => [`${grant.accountId}:${grant.permission}`, Boolean(grant.isGranted)])), [grants]);

  async function sendAction(accountId: number, payload: Record<string, unknown>) {
    setBusy(true); setNotice(""); setOneTimeToken("");
    try {
      const response = await fetch(`/api/admin/service-accounts/${accountId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const result = await response.json() as TokenResult;
      if (!response.ok || !result.ok) throw new Error(result.error?.message || "Action failed.");
      if (result.data?.token) setOneTimeToken(result.data.token);
      setNotice(result.data?.token ? "New token generated. Copy it now; it will not be shown again." : "Saved and audited.");
      await reload();
    } catch (error) { setNotice(error instanceof Error ? error.message : "Action failed."); }
    finally { setBusy(false); }
  }

  async function createAccount(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice(""); setOneTimeToken("");
    try {
      const response = await fetch("/api/admin/service-accounts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, purpose, tokenLabel, expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null, permissions: selected }),
      });
      const result = await response.json() as TokenResult;
      if (!response.ok || !result.ok || !result.data?.token) throw new Error(result.error?.message || "Unable to create service-account record.");
      setOneTimeToken(result.data.token);
      setNotice("Token generated. Copy it now; it will not be shown again.");
      await reload();
    } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to create account."); }
    finally { setBusy(false); }
  }

  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Service Accounts</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">Bearer tokens are high-entropy secrets. Only SHA-256 token hashes are stored; generated credentials are shown once.</p>
      </header>
      {notice && <p role="status" className="rounded-lg border border-[var(--border)] p-3 text-sm">{notice}</p>}
      {oneTimeToken && <div className="space-y-2 rounded-lg border border-amber-500 p-3" role="alert">
        <p className="text-sm font-semibold">Copy this credential into macOS Keychain now. It cannot be retrieved from BankiNews later.</p>
        <textarea readOnly aria-label="One-time service token" className="min-h-20 w-full rounded border p-2 font-mono text-xs" value={oneTimeToken} />
        <div className="flex gap-2"><button onClick={() => void navigator.clipboard.writeText(oneTimeToken)} className="rounded border px-3 py-2 text-sm">Copy token</button><button onClick={() => setOneTimeToken("")} className="rounded border px-3 py-2 text-sm">Hide token</button></div>
      </div>}

      <form onSubmit={createAccount} className="space-y-4 rounded-xl border border-[var(--border)] p-4">
        <h2 className="text-lg font-semibold">Create service account and API token</h2>
        <p className="text-sm text-[var(--text-muted)]">Hunger Automation already exists as Account #1. This form cannot create another Hunger account; use Account #1 below to provision its replacement credential.</p>
        <label className="block text-sm">Account name<input className="mt-1 w-full rounded border p-2" value={name} onChange={(event) => setName(event.target.value)} required maxLength={160} /></label>
        <label className="block text-sm">Purpose<input className="mt-1 w-full rounded border p-2" value={purpose} onChange={(event) => setPurpose(event.target.value)} required maxLength={500} /></label>
        <label className="block text-sm">Token label<input className="mt-1 w-full rounded border p-2" value={tokenLabel} onChange={(event) => setTokenLabel(event.target.value)} required maxLength={120} /></label>
        <label className="block text-sm">Expires at (optional)<input type="datetime-local" className="mt-1 w-full rounded border p-2" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} /></label>
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-semibold">Independent permissions</legend>
          {permissions.map((permission) => <label key={permission.value} className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={selected.includes(permission.value)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, permission.value] : current.filter((value) => value !== permission.value))} />
            <span>{permission.label}{permission.privileged ? " — disabled by default" : ""}</span>
          </label>)}
        </fieldset>
        <button disabled={busy || name.trim().toLowerCase() === "hunger automation"} className="rounded bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Create account and generate token</button>
      </form>

      <div className="space-y-4">
        <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Configured accounts</h2><button disabled={busy} onClick={() => void reload()} className="rounded border px-3 py-2 text-sm">Refresh</button></div>
        <button onClick={() => setShowArchived((value) => !value)} className="rounded border px-3 py-2 text-sm">{showArchived ? "Hide archived accounts" : `Show archived accounts (${accounts.filter((a) => Boolean(a.isArchived)).length})`}</button>
        {accounts.filter((account) => showArchived || !account.isArchived).length === 0 && <p className="text-sm text-[var(--text-muted)]">No active service-account records exist.</p>}
        {accounts.filter((account) => showArchived || !account.isArchived).map((account) => <article key={account.id} className="space-y-4 rounded-xl border border-[var(--border)] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="font-semibold">{account.name}</h3><p className="text-sm text-[var(--text-muted)]">{account.purpose}</p><p className="mt-1 text-xs">Account ID: {account.id} · {account.isActive ? "Active" : "Disabled"}{account.isArchived ? " · Archived, read-only" : ""}</p></div>
            <div className="flex gap-2">
              {!account.isArchived && <button disabled={busy} onClick={() => { const label = window.prompt(`Provision replacement credential for Account #${account.id} (${account.name})`, "Hunger Automation Keychain credential"); if (label) void sendAction(account.id, { action: "rotate-token", label }); }} className="rounded border px-3 py-2 text-sm">{account.id === 1 ? "Provision Account #1 credential" : "Rotate token"}</button>}
              {!account.isArchived && <button disabled={busy} onClick={() => void sendAction(account.id, { action: "set-active", active: !account.isActive })} className="rounded border px-3 py-2 text-sm">{account.isActive ? "Disable account" : "Enable account"}</button>}
            </div>
          </div>
          <div className="space-y-2"><h4 className="text-sm font-semibold">Permissions</h4><div className="grid gap-2 sm:grid-cols-2">
            {permissions.map((permission) => <label key={permission.value} className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={grantMap.get(`${account.id}:${permission.value}`) ?? false} disabled={busy} onChange={(event) => void sendAction(account.id, { action: "set-permission", permission: permission.value, granted: event.target.checked })} />
              <span>{permission.label}{permission.privileged ? " — privileged" : ""}</span>
            </label>)}
          </div></div>
          <div className="space-y-2"><h4 className="text-sm font-semibold">Credentials</h4>
            {credentials.filter((credential) => credential.accountId === account.id).map((credential) => <div key={credential.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-strong)] p-3 text-xs">
              <span>{credential.label} · {credential.tokenHint} · {credential.revokedAt ? "Revoked" : credential.expiresAt && new Date(credential.expiresAt).getTime() <= Date.now() ? "Expired" : "Active"}{credential.lastUsedAt ? ` · Last used ${credential.lastUsedAt}` : " · Never used"}</span>
              {!credential.revokedAt && <button disabled={busy} onClick={() => void sendAction(account.id, { action: "revoke-token", tokenId: credential.tokenId })} className="rounded border px-2 py-1">Revoke</button>}
            </div>)}
          </div>
        </article>)}
      </div>

      <section className="space-y-2"><h2 className="text-lg font-semibold">Recent service activity</h2>
        {activity.length === 0 ? <p className="text-sm text-[var(--text-muted)]">No activity recorded.</p> : activity.map((item) => <div key={item.id} className="flex flex-wrap justify-between gap-2 rounded border border-[var(--border)] p-2 text-xs"><span>#{item.accountId ?? "—"} · {item.action} · {item.outcome}</span><time>{new Date(item.createdAt).toLocaleString()}</time></div>)}
      </section>
    </section>
  );
}
