import { z } from "zod";
import { dbQuery, dbTransaction } from "@/lib/db/query";
import { badRequest, created, ok, serverError } from "@/lib/http";
import { validateSourcePlatformUrl, assertPublicSourceDestination } from "@/lib/ai/source-security";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";

const registerSchema = z.object({
  organizationId: z.number().int().positive().optional(),
  organization: z.object({
    nameAr: z.string().trim().min(2).max(200),
    nameEn: z.string().trim().min(2).max(200),
    category: z.enum(["regulator", "bank", "financial_institution", "news", "other"]),
  }).optional(),
  url: z.string().trim().min(8).max(1000),
  platform: z.enum(["facebook", "website", "rss", "other"]),
  platformObjectId: z.string().trim().max(255).optional().nullable(),
  language: z.enum(["ar", "en"]).default("ar"),
  categorySlug: z.string().trim().max(160).optional().nullable(),
}).refine((value) => Boolean(value.organizationId) !== Boolean(value.organization), "Provide exactly one organizationId or organization.");

const sourceTypeByCategory = {
  regulator: "regulator",
  bank: "bank",
  financial_institution: "financial_institution",
  news: "media",
  other: "media",
} as const;

export async function GET(request: Request) {
  let actor;
  try {
    actor = await authorizeServiceRequest(request, "sources:read");
  } catch (error) {
    return serviceAuthErrorResponse(error);
  }
  try {
    const sources = await dbQuery(
      `SELECT id, organization_id AS organizationId, name, url, platform,
              platform_object_id AS platformObjectId, language, category_slug AS categorySlug,
              last_checked_at AS lastCheckedAt, last_success_at AS lastSuccessAt,
              access_status AS accessStatus
       FROM ai_sources
       WHERE verification_status = 'verified' AND is_enabled = 1
         AND verified_by IS NOT NULL AND verified_at IS NOT NULL AND robots_allowed = 1
       ORDER BY name ASC, id ASC LIMIT 500`,
    );
    await logServiceAccountEvent(actor, "approved_sources_read", { metadata: { count: sources.length } });
    return ok(sources);
  } catch {
    return serverError("Unable to read approved sources.");
  }
}

export async function POST(request: Request) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "sources:manage"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  try {
    const parsed = registerSchema.safeParse(await request.json());
    if (!parsed.success) return badRequest("Invalid source registration.", parsed.error.flatten());
    const payload = parsed.data;
    let sourceUrl: string;
    try {
      sourceUrl = validateSourcePlatformUrl(payload.url, payload.platform).toString();
      await assertPublicSourceDestination(sourceUrl);
    } catch { return badRequest("Source URL is not safe or publicly reachable."); }

    return await withServiceIdempotency(actor, request, { ...payload, url: sourceUrl }, async () => {
      const result = await dbTransaction(async ({ query, execute }) => {
        const duplicate = await query<{ id: number }[]>(`SELECT id FROM ai_sources WHERE url = ? LIMIT 1 FOR UPDATE`, [sourceUrl]);
        if (duplicate[0]) return { duplicate: true as const };
        let organizationId = payload.organizationId ?? 0;
        let nameEn = "";
        let category: keyof typeof sourceTypeByCategory;
        if (payload.organization) {
          category = payload.organization.category;
          const inserted = await execute(
            `INSERT INTO ai_organizations (name_ar, name_en, category, created_by) VALUES (?, ?, ?, NULL)`,
            [payload.organization.nameAr, payload.organization.nameEn, category],
          );
          organizationId = Number(inserted.insertId);
          nameEn = payload.organization.nameEn;
        } else {
          const organizations = await query<{ nameEn: string; category: keyof typeof sourceTypeByCategory }[]>(
            `SELECT name_en AS nameEn, category FROM ai_organizations WHERE id = ? LIMIT 1 FOR UPDATE`, [organizationId],
          );
          if (!organizations[0]) return { missingOrganization: true as const };
          nameEn = organizations[0].nameEn;
          category = organizations[0].category;
        }
        const inserted = await execute(
          `INSERT INTO ai_sources
             (organization_id, name, url, platform, platform_object_id, language, source_type, category_slug,
              is_enabled, is_official, trust_level, verification_status, registered_by, verified_by, verified_at,
              access_status, robots_allowed)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'low', 'unverified', NULL, NULL, NULL, 'not_checked', 1)`,
          [organizationId, nameEn, sourceUrl, payload.platform, payload.platformObjectId ?? null,
            payload.language, sourceTypeByCategory[category], payload.categorySlug ?? null],
        );
        return { sourceId: Number(inserted.insertId), organizationId };
      });
      if ("duplicate" in result) return Response.json({ ok: false, error: { message: "Source URL is already registered." } }, { status: 409 });
      if ("missingOrganization" in result) return badRequest("Organization was not found.");
      await logServiceAccountEvent(actor, "source_registered_unverified", {
        entityType: "ai_sources", entityId: result.sourceId,
        metadata: { organizationId: result.organizationId, platform: payload.platform },
      });
      return created({ sourceId: result.sourceId, organizationId: result.organizationId, enabled: false, verificationStatus: "unverified" });
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Unable to register source.");
  }
}
