import { NewsletterPreferencesForm } from "./preferences-form";

export const dynamic = "force-dynamic";

export default async function NewsletterPreferencesPage({ searchParams }: { searchParams: Promise<{ id?: string; token?: string }> }) {
  const { id = "", token = "" } = await searchParams;
  return (
    <main className="mx-auto max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-8 shadow-sm" dir="rtl">
      <p className="text-xs font-black uppercase tracking-[0.2em] text-[var(--accent)]">BANKI DAILY</p>
      <h1 className="mt-3 text-2xl font-black text-[var(--foreground)]">إدارة تفضيلات النشرة</h1>
      <p className="mt-2 text-sm text-[var(--text-muted)]">اختر اللغة والتكرار والمواضيع التي تناسبك.</p>
      <NewsletterPreferencesForm id={id} token={token} />
    </main>
  );
}
