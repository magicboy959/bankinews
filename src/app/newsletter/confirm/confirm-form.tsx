"use client";

import Link from "next/link";
import { useState } from "react";

export function NewsletterConfirmForm({ id, token }: { id: string; token: string }) {
  const [state, setState] = useState<"ready" | "loading" | "confirmed" | "error">("ready");
  const validId = /^\d+$/.test(id) && Number(id) > 0;

  async function confirm() {
    setState("loading");
    try {
      const response = await fetch("/api/newsletter/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: Number(id), token }),
      });
      const result = await response.json() as { ok?: boolean };
      setState(response.ok && result.ok ? "confirmed" : "error");
    } catch {
      setState("error");
    }
  }

  return (
    <main className="mx-auto max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-8 text-center shadow-sm" dir="rtl">
      <p className="text-sm font-bold text-[var(--accent)]">BANKI NEWS</p>
      <h1 className="mt-3 text-2xl font-black text-[var(--foreground)]">تأكيد اشتراكك في الخلاصة المصرفية</h1>
      <p className="mt-3 text-sm leading-7 text-[var(--text-muted)]">اضغط لتأكيد عنوان بريدك وتفعيل النشرة. إذا انتهت صلاحية الرابط، أعد الاشتراك من الموقع.</p>
      {state === "confirmed" ? <p role="status" className="mt-5 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">تم تأكيد اشتراكك بنجاح. شكرًا لانضمامك إلينا.</p> : null}
      {state === "error" ? <p role="alert" className="mt-5 rounded-lg bg-red-50 p-3 text-sm text-red-800">تعذر تأكيد الاشتراك. قد يكون الرابط غير صالح أو منتهي الصلاحية.</p> : null}
      {state !== "confirmed" ? <button type="button" onClick={() => void confirm()} disabled={!validId || !token || state === "loading"} className="mt-6 rounded-lg bg-[#0A2342] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{state === "loading" ? "جارٍ التأكيد…" : "تأكيد الاشتراك"}</button> : null}
      <p className="mt-6 text-xs text-[var(--text-subtle)]" dir="ltr">Confirm your Banki Daily subscription</p>
      <Link href="/ar" className="mt-6 inline-block text-sm font-semibold text-[var(--accent)]">العودة إلى بنكي نيوز</Link>
    </main>
  );
}
