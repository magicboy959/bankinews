import { badRequest, ok } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";
import { getAiSettings } from "@/lib/ai/config";
import { discoverFromSources } from "@/lib/ai/newsroom";

export async function POST(request: Request) {
  let actor;
  try {
    actor = await authorizeServiceRequest(request, "newsroom:process");
  } catch (error) {
    return serviceAuthErrorResponse(error);
  }
  try {
    return await withServiceIdempotency(actor, request, {}, async () => {
      const created = await discoverFromSources(await getAiSettings());
      await logServiceAccountEvent(actor, "approved_source_discovery", { metadata: { storiesCreated: created } });
      return ok({ storiesCreated: created });
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return badRequest("Newsroom discovery did not complete.");
  }
}
