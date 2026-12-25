import { ok } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse } from "@/lib/auth/service-account";

export async function GET(request: Request) {
  try {
    const actor = await authorizeServiceRequest(request);
    await logServiceAccountEvent(actor, "service_health_check");
    return ok({ authenticated: true, serviceAccount: { id: actor.accountId, name: actor.accountName } });
  } catch (error) {
    return serviceAuthErrorResponse(error);
  }
}
