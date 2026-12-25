import { ok, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";
import { runServiceWorker } from "@/lib/ai/newsroom";

export async function POST(request: Request) {
  let actor;
  try {
    actor = await authorizeServiceRequest(request, "newsroom:process");
  } catch (error) {
    return serviceAuthErrorResponse(error);
  }
  try {
    return await withServiceIdempotency(actor, request, {}, async () => {
      const result = await runServiceWorker(5);
      await logServiceAccountEvent(actor, "newsroom_worker_run", { metadata: result });
      return ok(result);
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Newsroom processing did not complete.");
  }
}
