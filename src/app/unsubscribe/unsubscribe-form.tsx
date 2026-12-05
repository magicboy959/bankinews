"use client";

import { useState } from "react";

export function NewsletterUnsubscribeForm({ id, token }: { id: string; token: string }) {
  const [state, setState] = useState<"ready" | "loading" | "done" | "error">("ready");
  async function submit() {
    setState("loading");
    try {
      const response = await fetch(`/api/newsletter/unsubscribe?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`, { method: "POST" });
      const result = await response.json() as { ok?: boolean };
      setState(response.ok && result.ok ? "done" : "error");
    } catch {
      setState("error");
    }
  }
  return (
    <div className="mt-6">
      {state === "done" ? <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">You have been unsubscribed. This address is suppressed from newsletter delivery.</p> : null}
      {state === "error" ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">We could not verify this unsubscribe link.</p> : null}
      {state !== "done" ? <button onClick={() => void submit()} disabled={!/^\d+$/.test(id) || token.length !== 64 || state === "loading"} className="rounded-lg bg-[#0A2342] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{state === "loading" ? "Processing…" : "Unsubscribe"}</button> : null}
    </div>
  );
}
