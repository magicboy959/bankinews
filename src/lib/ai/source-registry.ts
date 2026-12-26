import { z } from "zod";

export const sourcePlatformSchema = z.enum(["facebook", "website", "rss", "other"]);
export const organizationCategorySchema = z.enum(["regulator", "bank", "financial_institution", "news", "other"]);
export const sourceClassSchema = z.enum(["official_primary", "independent_news_media", "discovery_aggregation"]);

export const sourceRegistrationSchema = z.object({
  organizationId: z.number().int().positive().nullable().optional(),
  nameAr: z.string().trim().min(2).max(200).optional(),
  nameEn: z.string().trim().min(2).max(200).optional(),
  organizationCategory: organizationCategorySchema.default("other"),
  sourceClass: sourceClassSchema.default("discovery_aggregation"),
  url: z.string().url().max(1000),
  platform: sourcePlatformSchema,
  platformObjectId: z.string().trim().max(255).nullable().optional(),
  language: z.enum(["ar", "en"]).default("ar"),
  pollingIntervalMinutes: z.number().int().min(5).max(1440).default(60),
  categorySlug: z.string().trim().max(160).nullable().optional(),
}).superRefine((value, context) => {
  if (value.organizationId) {
    if (value.nameAr || value.nameEn) {
      context.addIssue({ code: "custom", message: "Choose an existing organization or enter both organization names, not both." });
    }
  } else if (!value.nameAr || !value.nameEn) {
    context.addIssue({ code: "custom", message: "Arabic and English organization names are required for a new organization." });
  }
  if (value.platform === "facebook" && value.platformObjectId && !/^\d{1,32}$/.test(value.platformObjectId)) {
    context.addIssue({ code: "custom", path: ["platformObjectId"], message: "Facebook Page ID must contain digits only." });
  }
});

export type SourceAuthorizationState = {
  verificationStatus: "unverified" | "verified" | "revoked" | string;
  isEnabled: number | boolean;
  verifiedBy: number | null;
  verifiedAt: Date | string | null;
  robotsAllowed: number | boolean;
};

export function isAdministratorApprovedSource(source: SourceAuthorizationState): boolean {
  return source.verificationStatus === "verified" && Boolean(source.isEnabled) &&
    source.verifiedBy !== null && source.verifiedAt !== null && Boolean(source.robotsAllowed);
}
