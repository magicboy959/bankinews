import { dbQuery } from "@/lib/db/query";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { ok, serverError, unauthorized } from "@/lib/http";
import { sendStoredMarketingCampaign } from "@/lib/marketing-campaigns";
import { getNewsletterConfig } from "@/lib/newsletter-config";
import { isNewsletterDeliveryEnabled } from "@/lib/newsletter-delivery-policy";

type DueCampaignRow = {
  id: number;
};

export async function GET(request: Request) {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  const authorization = request.headers.get("authorization")?.trim() ?? "";
  if (!isAuthorizedCronRequest(authorization, expectedSecret)) {
    return unauthorized("Unauthorized cron request");
  }
  if (!isNewsletterDeliveryEnabled()) return ok({ paused: true, reason: "newsletter_delivery_disabled" });

  try {
    const config = await getNewsletterConfig();
    const rows = await dbQuery<DueCampaignRow[]>(
      `SELECT id
       FROM marketing_campaigns
       WHERE status = 'sending'
          OR (? = 1 AND status = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= NOW())
       ORDER BY scheduled_at ASC, id ASC
       LIMIT 1`, [config.automaticSending ? 1 : 0]
    );

    const results: Array<{ id: number; status: string; acceptedCount: number; failedCount: number }> = [];

    for (const row of rows) {
      const result = await sendStoredMarketingCampaign(row.id);
      if (result.ok) {
        results.push({
          id: result.data.id,
          status: result.data.status,
          acceptedCount: result.data.acceptedCount,
          failedCount: result.data.failedCount,
        });
      }
    }

    return ok({ processed: rows.length, results });
  } catch {
    return serverError("Unable to process scheduled campaigns");
  }
}
