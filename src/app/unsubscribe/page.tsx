import Link from "next/link";
import { NewsletterUnsubscribeForm } from "./unsubscribe-form";

export const dynamic = "force-dynamic";

export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ id?: string; token?: string }> }) {
  const { id = "", token = "" } = await searchParams;
  return (
    <main className="mx-auto max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-8 text-center shadow-sm">
      <h1 className="text-2xl font-black text-[var(--foreground)]">Newsletter preferences</h1>
      <p className="mt-4 text-[var(--text-muted)]">You can stop receiving Banki News newsletters at any time.</p>
      <NewsletterUnsubscribeForm id={id} token={token} />
      <Link href="/ar" className="mt-6 inline-block text-sm font-semibold text-[var(--accent)]">Return to Banki News</Link>
    </main>
  );
}
