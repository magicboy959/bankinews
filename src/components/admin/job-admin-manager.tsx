"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type JobListItem = {
  id: number;
  title: string | null;
  englishTitle: string | null;
  organization: string;
  englishOrganization: string;
  employmentType: string;
  englishEmploymentType: string;
  status: string;
  applicationDeadline: string;
};

type JobDetailItem = {
  id: number;
  slug: string;
  title: string | null;
  englishTitle: string | null;
  organization: string;
  englishOrganization: string;
  location: string;
  englishLocation: string;
  employmentType: string;
  englishEmploymentType: string;
  applicationDeadline: string;
  officialApplicationUrl: string;
  description: string | null;
  englishDescription: string | null;
};

type JobFormState = {
  slug: string;
  title: string;
  englishTitle: string;
  organization: string;
  englishOrganization: string;
  location: string;
  englishLocation: string;
  employmentType: string;
  englishEmploymentType: string;
  applicationDeadline: string;
  description: string;
  englishDescription: string;
  officialApplicationUrl: string;
};

type ApiSuccess<T> = {
  ok: true;
  data: T;
};

type ApiFailure = {
  ok: false;
  error?: { message?: string };
};

const emptyForm: JobFormState = {
  slug: "",
  title: "",
  englishTitle: "",
  organization: "",
  englishOrganization: "",
  location: "",
  englishLocation: "",
  employmentType: "",
  englishEmploymentType: "",
  applicationDeadline: "",
  description: "",
  englishDescription: "",
  officialApplicationUrl: "",
};

function toDateInputValue(value: string): string {
  if (!value) {
    return "";
  }
  return String(value).slice(0, 10);
}

function toSortableTimestamp(value: string): number {
  const parsed = new Date(String(value)).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function JobAdminManager({ initialRows }: { initialRows: JobListItem[] }) {
  const router = useRouter();

  const [createForm, setCreateForm] = useState<JobFormState>(emptyForm);
  const [editForm, setEditForm] = useState<JobFormState>(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const sortedRows = useMemo(
    () => [...initialRows].sort((a, b) => toSortableTimestamp(a.applicationDeadline) - toSortableTimestamp(b.applicationDeadline)),
    [initialRows]
  );

  function onChange(
    setter: React.Dispatch<React.SetStateAction<JobFormState>>,
    key: keyof JobFormState,
    value: string
  ) {
    setter((prev) => ({ ...prev, [key]: value }));
  }

  async function parseResponse<T>(response: Response): Promise<ApiSuccess<T> | ApiFailure> {
    const json = (await response.json().catch(() => ({}))) as ApiSuccess<T> | ApiFailure;
    return json;
  }

  function toPayload(form: JobFormState) {
    return {
      slug: form.slug.trim(),
      title: form.title.trim(),
      englishTitle: form.englishTitle.trim(),
      organization: form.organization.trim(),
      englishOrganization: form.englishOrganization.trim(),
      location: form.location.trim(),
      englishLocation: form.englishLocation.trim(),
      employmentType: form.employmentType.trim(),
      englishEmploymentType: form.englishEmploymentType.trim(),
      applicationDeadline: form.applicationDeadline,
      description: form.description.trim(),
      englishDescription: form.englishDescription.trim(),
      officialApplicationUrl: form.officialApplicationUrl.trim(),
    };
  }

  async function fillCreateWithAi() {
    setAiError(null);
    const prompt = aiPrompt.trim();
    if (prompt.length < 12) {
      setAiError("Describe the job details first.");
      return;
    }

    setAiGenerating(true);
    const response = await fetch("/api/admin/ai/data-entry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "job", prompt }),
    });
    const result = await parseResponse<Partial<JobFormState>>(response);
    setAiGenerating(false);

    if (!response.ok || !result.ok) {
      setAiError(result.ok ? "Unable to fill job fields" : result.error?.message ?? "Unable to fill job fields");
      return;
    }

    setCreateForm((prev) => ({ ...prev, ...result.data }));
  }

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    const response = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toPayload(createForm)),
    });

    const result = await parseResponse<{ id: number }>(response);
    setSubmitting(false);

    if (!response.ok || !result.ok) {
      setError(result.ok ? "Unable to create job" : result.error?.message ?? "Unable to create job");
      return;
    }

    setCreateForm(emptyForm);
    router.refresh();
  }

  async function startEdit(id: number) {
    setError(null);
    setLoadingId(id);

    const response = await fetch(`/api/jobs/${id}`, { method: "GET" });
    const result = await parseResponse<JobDetailItem>(response);
    setLoadingId(null);

    if (!response.ok || !result.ok) {
      setError(result.ok ? "Unable to load job details" : result.error?.message ?? "Unable to load job details");
      return;
    }

    setEditingId(id);
    setEditForm({
      slug: result.data.slug,
      title: result.data.title ?? "",
      englishTitle: result.data.englishTitle ?? "",
      organization: result.data.organization,
      englishOrganization: result.data.englishOrganization,
      location: result.data.location,
      englishLocation: result.data.englishLocation,
      employmentType: result.data.employmentType,
      englishEmploymentType: result.data.englishEmploymentType,
      applicationDeadline: toDateInputValue(result.data.applicationDeadline),
      description: result.data.description ?? "",
      englishDescription: result.data.englishDescription ?? "",
      officialApplicationUrl: result.data.officialApplicationUrl,
    });
  }

  async function handleUpdate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingId) {
      return;
    }

    setError(null);
    setSubmitting(true);

    const response = await fetch(`/api/jobs/${editingId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toPayload(editForm)),
    });

    const result = await parseResponse<{ id: number }>(response);
    setSubmitting(false);

    if (!response.ok || !result.ok) {
      setError(result.ok ? "Unable to update job" : result.error?.message ?? "Unable to update job");
      return;
    }

    setEditingId(null);
    setEditForm(emptyForm);
    router.refresh();
  }

  async function handleDelete(id: number) {
    const shouldDelete = window.confirm("Delete this job?");
    if (!shouldDelete) {
      return;
    }

    setError(null);
    setLoadingId(id);

    const response = await fetch(`/api/jobs/${id}`, { method: "DELETE" });
    const result = await parseResponse<{ deleted: boolean }>(response);
    setLoadingId(null);

    if (!response.ok || !result.ok) {
      setError(result.ok ? "Unable to delete job" : result.error?.message ?? "Unable to delete job");
      return;
    }

    if (editingId === id) {
      setEditingId(null);
    }

    router.refresh();
  }

  return (
    <div>
      <h1 className="text-2xl font-black text-[var(--foreground)]">Jobs</h1>
      <p className="mt-2 text-[var(--text-muted)]">Create, edit, and delete job opportunities.</p>

      {error && <p className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <form onSubmit={handleCreate} className="mt-6 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="text-sm font-black uppercase tracking-wide text-[var(--foreground)]">Create Job</h2>
        <div className="mt-3 rounded-lg border border-cyan-500/25 bg-cyan-500/10 p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-[var(--foreground)]">Google AI data entry</p>
          <textarea
            className="mt-2 min-h-20 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--text-subtle)]"
            placeholder="Paste job title, organization, location, employment type, deadline, application URL, and description..."
            value={aiPrompt}
            onChange={(event) => setAiPrompt(event.target.value)}
          />
          <button type="button" onClick={fillCreateWithAi} disabled={aiGenerating} className="mt-2 rounded bg-[#0A2342] px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {aiGenerating ? "Filling..." : "Fill job fields"}
          </button>
          {aiError ? <p className="mt-2 text-sm text-red-700 dark:text-red-300">{aiError}</p> : null}
        </div>

        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)] placeholder:text-[var(--text-subtle)]" placeholder="Slug" value={createForm.slug} onChange={(e) => onChange(setCreateForm, "slug", e.target.value)} required />
          <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">Arabic title<input dir="rtl" className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="Arabic title" value={createForm.title} onChange={(e) => onChange(setCreateForm, "title", e.target.value)} required /></label>
          <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">English title<input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="English title" value={createForm.englishTitle} onChange={(e) => onChange(setCreateForm, "englishTitle", e.target.value)} required /></label>
          <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">Arabic organization<input dir="rtl" className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="Arabic organization" value={createForm.organization} onChange={(e) => onChange(setCreateForm, "organization", e.target.value)} required /></label>
          <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">English organization<input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="English organization" value={createForm.englishOrganization} onChange={(e) => onChange(setCreateForm, "englishOrganization", e.target.value)} required /></label>
          <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">Arabic location<input dir="rtl" className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="Arabic location" value={createForm.location} onChange={(e) => onChange(setCreateForm, "location", e.target.value)} required /></label>
          <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">English location<input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="English location" value={createForm.englishLocation} onChange={(e) => onChange(setCreateForm, "englishLocation", e.target.value)} required /></label>
          <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">Arabic employment type<input dir="rtl" className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="Arabic employment type" value={createForm.employmentType} onChange={(e) => onChange(setCreateForm, "employmentType", e.target.value)} required /></label>
          <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">English employment type<input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="English employment type" value={createForm.englishEmploymentType} onChange={(e) => onChange(setCreateForm, "englishEmploymentType", e.target.value)} required /></label>
          <input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" type="date" value={createForm.applicationDeadline} onChange={(e) => onChange(setCreateForm, "applicationDeadline", e.target.value)} required />
        </div>

        <div className="mt-3 grid gap-3 md:grid-cols-2"><label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">Arabic description<textarea dir="rtl" className="min-h-32 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="Arabic job description" value={createForm.description} onChange={(e) => onChange(setCreateForm, "description", e.target.value)} required /></label><label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">English description<textarea className="min-h-32 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="English job description" value={createForm.englishDescription} onChange={(e) => onChange(setCreateForm, "englishDescription", e.target.value)} required /></label></div>
        <input className="mt-3 w-full rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)] placeholder:text-[var(--text-subtle)]" placeholder="Official application URL" value={createForm.officialApplicationUrl} onChange={(e) => onChange(setCreateForm, "officialApplicationUrl", e.target.value)} required />

        <button type="submit" disabled={submitting} className="mt-4 rounded bg-[#0A2342] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
          {submitting ? "Saving..." : "Create Job"}
        </button>
      </form>

      <div className="mt-6 overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface)]">
        <table className="min-w-full text-sm">
          <thead className="bg-[var(--surface-strong)] text-left text-[var(--text-muted)]">
            <tr>
              <th className="px-3 py-2 font-semibold">ID</th>
              <th className="px-3 py-2 font-semibold">Title</th>
              <th className="px-3 py-2 font-semibold">Organization</th>
              <th className="px-3 py-2 font-semibold">Type</th>
              <th className="px-3 py-2 font-semibold">Deadline</th>
              <th className="px-3 py-2 font-semibold">Status</th>
              <th className="px-3 py-2 font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((row) => (
              <tr key={row.id} className="border-t border-[var(--border)]">
                <td className="px-3 py-2 text-[var(--text-muted)]">{row.id}</td>
                <td className="px-3 py-2 text-[var(--foreground)]">{row.title ?? `Job #${row.id}`}<span className="block text-xs text-[var(--text-muted)]">{row.englishTitle ?? "English translation missing"}</span></td>
                <td className="px-3 py-2 text-[var(--text-muted)]">{row.organization}<span className="block text-xs">{row.englishOrganization}</span></td>
                <td className="px-3 py-2 text-[var(--text-muted)]">{row.employmentType}<span className="block text-xs">{row.englishEmploymentType}</span></td>
                <td className="px-3 py-2 text-[var(--text-muted)]">{toDateInputValue(row.applicationDeadline)}</td>
                <td className="px-3 py-2"><span className="rounded bg-[var(--surface-strong)] px-2 py-0.5 text-xs font-semibold text-[var(--text-muted)]">{row.status}</span></td>
                <td className="px-3 py-2">
                  <div className="flex gap-2">
                    <button type="button" onClick={() => startEdit(row.id)} disabled={loadingId === row.id || submitting} className="rounded border border-[var(--border)] px-2 py-1 text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] disabled:opacity-60">{loadingId === row.id ? "Loading..." : "Edit"}</button>
                    <button type="button" onClick={() => handleDelete(row.id)} disabled={loadingId === row.id || submitting} className="rounded border border-red-400/30 px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-500/10 disabled:opacity-60">Delete</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editingId && (
        <form onSubmit={handleUpdate} className="mt-6 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black uppercase tracking-wide text-[var(--foreground)]">Edit Job #{editingId}</h2>
            <button type="button" className="text-sm font-semibold text-[var(--text-muted)]" onClick={() => setEditingId(null)}>Cancel</button>
          </div>

          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)] placeholder:text-[var(--text-subtle)]" placeholder="Slug" value={editForm.slug} onChange={(e) => onChange(setEditForm, "slug", e.target.value)} required />
            <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">Arabic title<input dir="rtl" className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="Arabic title" value={editForm.title} onChange={(e) => onChange(setEditForm, "title", e.target.value)} required /></label>
            <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">English title<input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="English title" value={editForm.englishTitle} onChange={(e) => onChange(setEditForm, "englishTitle", e.target.value)} required /></label>
            <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">Arabic organization<input dir="rtl" className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="Arabic organization" value={editForm.organization} onChange={(e) => onChange(setEditForm, "organization", e.target.value)} required /></label>
            <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">English organization<input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="English organization" value={editForm.englishOrganization} onChange={(e) => onChange(setEditForm, "englishOrganization", e.target.value)} required /></label>
            <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">Arabic location<input dir="rtl" className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="Arabic location" value={editForm.location} onChange={(e) => onChange(setEditForm, "location", e.target.value)} required /></label>
            <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">English location<input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="English location" value={editForm.englishLocation} onChange={(e) => onChange(setEditForm, "englishLocation", e.target.value)} required /></label>
            <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">Arabic employment type<input dir="rtl" className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="Arabic employment type" value={editForm.employmentType} onChange={(e) => onChange(setEditForm, "employmentType", e.target.value)} required /></label>
            <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">English employment type<input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="English employment type" value={editForm.englishEmploymentType} onChange={(e) => onChange(setEditForm, "englishEmploymentType", e.target.value)} required /></label>
            <input className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" type="date" value={editForm.applicationDeadline} onChange={(e) => onChange(setEditForm, "applicationDeadline", e.target.value)} required />
          </div>

          <div className="mt-3 grid gap-3 md:grid-cols-2"><label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">Arabic description<textarea dir="rtl" className="min-h-32 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="Arabic job description" value={editForm.description} onChange={(e) => onChange(setEditForm, "description", e.target.value)} required /></label><label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">English description<textarea className="min-h-32 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)]" placeholder="English job description" value={editForm.englishDescription} onChange={(e) => onChange(setEditForm, "englishDescription", e.target.value)} required /></label></div>
          <input className="mt-3 w-full rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[var(--foreground)] placeholder:text-[var(--text-subtle)]" placeholder="Official application URL" value={editForm.officialApplicationUrl} onChange={(e) => onChange(setEditForm, "officialApplicationUrl", e.target.value)} required />

          <button type="submit" disabled={submitting} className="mt-4 rounded bg-[#0A2342] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {submitting ? "Saving..." : "Save Changes"}
          </button>
        </form>
      )}
    </div>
  );
}
