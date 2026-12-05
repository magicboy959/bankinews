import { z } from "zod";
import { dbTransaction } from "@/lib/db/query";
import { badRequest, created, serverError } from "@/lib/http";
import { sellableAdPlacements, supportedAdCurrencies } from "@/lib/advertising";
import { getAdPlacementCapacity } from "@/lib/advertising-inventory";

const orderSchema = z.object({
  companyName: z.string().trim().min(2).max(255),
  companyType: z.enum(["bank", "fintech", "money_transfer", "other"]),
  contactName: z.string().trim().min(2).max(160),
  email: z.email().max(255),
  phone: z.string().trim().min(6).max(50),
  campaignName: z.string().trim().min(2).max(255),
  placement: z.enum(sellableAdPlacements),
  currency: z.enum(supportedAdCurrencies).default("USD"),
  imageUrl: z.url({ protocol: /^https?$/ }).max(1000),
  destinationUrl: z.url({ protocol: /^https?$/ }).max(1000),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  note: z.string().trim().max(2000).optional().default(""),
  website: z.string().max(200).optional().default(""),
  consent: z.literal(true),
});

export async function POST(request: Request) {
  try {
    const parsed = orderSchema.safeParse(await request.json());
    if (!parsed.success) return badRequest("Check the advertiser and campaign details.", parsed.error.flatten());
    if (parsed.data.website) return created({ submitted: true });

    const start = new Date(`${parsed.data.startDate}T00:00:00Z`);
    const end = new Date(`${parsed.data.endDate}T00:00:00Z`);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const durationDays = Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
    if (start < today || end < start || durationDays > 180) {
      return badRequest("Choose a future start date and a campaign period of 1 to 180 days.");
    }

    const outcome = await dbTransaction(async ({ query, execute }) => {
      const capacity = await getAdPlacementCapacity(query, parsed.data.placement, parsed.data.startDate, parsed.data.endDate, 0, parsed.data.currency);
      if (!capacity.configured) return { available: false as const, reason: "not_offered" as const };
      if (!capacity.available) return { available: false as const, reason: "full" as const };

      const total = capacity.pricePerDay > 0 ? Math.round(capacity.pricePerDay * durationDays * 100) / 100 : null;
      if (total !== null && (!Number.isFinite(total) || total > 9999999999.99)) return { available: false as const, reason: "invalid_rate" as const };
      const inserted = await execute(
        `INSERT INTO advertising_orders
         (company_name, company_type, contact_name, email, phone, campaign_name, placement,
          image_url, destination_url, start_date, end_date, advertiser_note, quote_amount, quote_currency,
          status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', NOW(), NOW())`,
        [
          parsed.data.companyName,
          parsed.data.companyType,
          parsed.data.contactName,
          parsed.data.email,
          parsed.data.phone,
          parsed.data.campaignName,
          parsed.data.placement,
          parsed.data.imageUrl,
          parsed.data.destinationUrl,
          parsed.data.startDate,
          parsed.data.endDate,
          parsed.data.note || null,
          total,
          parsed.data.currency,
        ]
      );
      return { available: true as const, orderId: inserted.insertId, estimate: total, currency: parsed.data.currency };
    });

    if (!outcome.available) {
      if (outcome.reason === "full") return badRequest("That placement is fully booked for the selected dates. Choose another period or placement.");
      if (outcome.reason === "not_offered") return badRequest("That placement is not currently accepting bookings.");
      return badRequest("The placement rate is invalid. Please contact the advertising team.");
    }
    return created({ orderId: outcome.orderId, status: "pending_review", estimate: outcome.estimate, currency: outcome.currency });
  } catch {
    return serverError("Unable to submit the advertising request.");
  }
}
