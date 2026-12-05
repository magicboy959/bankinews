import { NewsletterConfirmForm } from "./confirm-form";

export const dynamic = "force-dynamic";

export default async function NewsletterConfirmPage({ searchParams }: { searchParams: Promise<{ id?: string; token?: string }> }) {
  const { id = "", token = "" } = await searchParams;
  return <div className="min-h-[65vh] px-4 py-12"><NewsletterConfirmForm id={id} token={token} /></div>;
}
