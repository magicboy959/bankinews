import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { serverError, ok, unauthorized } from "@/lib/http";
import { runWorker, discoverFromSources } from "@/lib/ai/newsroom";
import { getAiSettings } from "@/lib/ai/config";

/**
 * Background worker endpoint. Vercel Cron calls it; can also be hit by any
 * external scheduler with the CRON_SECRET bearer token.
 * `?task=discover` runs a discovery sweep; default runs the job worker.
 */
export async function GET(request: Request) {
  const authorized = isAuthorizedCronRequest(request.headers.get("authorization"), process.env.CRON_SECRET);
  if (!authorized) {
    return unauthorized();
  }
  const task = new URL(request.url).searchParams.get("task") ?? "worker";
  try {
    if (task === "discover") {
      const settings = await getAiSettings();
      const created = await discoverFromSources(settings);
      return ok({ task, created });
    }
    const result = await runWorker(5);
    return ok({ task, ...result });
  } catch (error) {
    console.error("banki_ai_cron_failed", error);
    return serverError(error instanceof Error ? error.message : "Worker failed");
  }
}
