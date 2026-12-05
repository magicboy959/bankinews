import { z } from "zod";

function isValidUrlOrLocalPath(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return true;
  }

  if (trimmed.startsWith("/")) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeOptionalUrlOrLocalPath(value: unknown) {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value !== "string") {
    return value;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  return isValidUrlOrLocalPath(trimmed) ? trimmed : null;
}

const optionalUrlOrLocalPathSchema = z.preprocess(
  normalizeOptionalUrlOrLocalPath,
  z
    .string()
    .trim()
    .nullable()
    .optional()
    .refine((value) => value === null || value === undefined || isValidUrlOrLocalPath(value), {
      message: "Must be a valid URL or local media path",
    })
);

export const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(8).max(128),
});

export const articleCreateSchema = z.object({
  locale: z.enum(["ar", "en"]),
  title: z.string().trim().min(1).max(255),
  summary: z.string().trim().min(1).max(1000),
  contentHtml: z.string().trim().min(1),
  articleType: z.enum([
    "news",
    "breaking_news",
    "product_announcement",
    "bank_update",
    "central_bank_announcement",
    "guide",
    "analysis",
    "report",
    "interview",
    "opinion",
    "press_release",
    "sponsored_content",
    "job_listing",
    "security_alert",
  ]),
  status: z.enum(["draft", "review", "scheduled", "published", "archived"]).default("draft"),
  slug: z.string().min(2).max(190).regex(/^[a-z0-9-]+$/, "Slug may only contain lowercase letters, digits, and hyphens").optional().nullable(),
  featuredImageUrl: optionalUrlOrLocalPathSchema,
  videoUrl: optionalUrlOrLocalPathSchema,
  sourceUrl: optionalUrlOrLocalPathSchema,
  sourceAttribution: z.string().max(255).optional().nullable(),
  sourceVerificationStatus: z.enum(["unverified", "editorial_review", "official"]).optional(),
  sourceLastVerifiedAt: z.iso.date().optional().nullable(),
  relatedBankId: z.number().int().positive().optional().nullable(),
  categoryId: z.number().int().positive().optional().nullable(),
  publishAt: z.iso.datetime({ precision: -1 }).optional().nullable(),
  expiresAt: z.iso.datetime({ precision: -1 }).optional().nullable(),
  isBreaking: z.boolean().default(false),
  isFeatured: z.boolean().default(false),
  isSponsored: z.boolean().default(false),
  isOpinion: z.boolean().default(false),
  isPressRelease: z.boolean().default(false),
});

export const categorySchema = z.object({
  slug: z.string().min(2).max(120),
  title: z.string().min(2).max(180),
  description: z.string().max(600).optional(),
  locale: z.enum(["ar", "en"]),
});

export const tagSchema = z.object({
  slug: z.string().min(2).max(120),
  title: z.string().min(2).max(180),
  locale: z.enum(["ar", "en"]),
});

export const bankSchema = z.object({
  slug: z.string().min(2).max(120),
  name: z.string().min(2).max(180),
  shortDescription: z.string().min(10).max(800),
  englishName: z.string().min(2).max(180).optional(),
  englishShortDescription: z.string().min(10).max(800).optional(),
  officialWebsite: z.url().optional().nullable(),
  headquarters: z.string().max(255).optional().nullable(),
  swiftCode: z.string().max(40).optional().nullable(),
  showOnWebsite: z.boolean().default(false),
}).superRefine((bank, ctx) => {
  if (!bank.showOnWebsite) return;

  if (!bank.englishName || !bank.englishShortDescription) {
    ctx.addIssue({ code: "custom", path: ["englishName"], message: "English bank name and description are required before publishing" });
  }
  if (bank.englishShortDescription?.trim().toLowerCase() === bank.shortDescription.trim().toLowerCase()) {
    ctx.addIssue({ code: "custom", path: ["englishShortDescription"], message: "Provide a separate English description before publishing" });
  }

  if (!bank.officialWebsite || new URL(bank.officialWebsite).hostname.toLowerCase() === "example.com") {
    ctx.addIssue({ code: "custom", path: ["officialWebsite"], message: "A real official website is required before making a bank profile public" });
  }

  if (/\b(demo|sample|placeholder)\b/i.test(bank.shortDescription) || /تجريبي|توضيحي/.test(bank.shortDescription)) {
    ctx.addIssue({ code: "custom", path: ["shortDescription"], message: "Placeholder descriptions cannot be published" });
  }
  if (bank.englishShortDescription && /\b(demo|sample|placeholder)\b/i.test(bank.englishShortDescription)) {
    ctx.addIssue({ code: "custom", path: ["englishShortDescription"], message: "Placeholder English descriptions cannot be published" });
  }
});

export const productSchema = z.object({
  slug: z.string().min(2).max(120),
  bankId: z.number().int().positive(),
  category: z.string().min(2).max(120),
  name: z.string().min(2).max(180),
  description: z.string().min(20).max(3000),
  englishName: z.string().min(2).max(180),
  englishDescription: z.string().min(20).max(3000),
  officialSourceUrl: z.url().optional().nullable(),
}).superRefine((product, ctx) => {
  if (product.description.trim().toLowerCase() === product.englishDescription.trim().toLowerCase()) {
    ctx.addIssue({ code: "custom", path: ["englishDescription"], message: "Provide a separate English product description" });
  }
});

export const exchangeRateSchema = z.object({
  currencyName: z.string().min(2).max(120),
  currencyCode: z.string().length(3).toUpperCase(),
  officialBuy: z.number().positive().nullable().optional(),
  officialSell: z.number().positive().nullable().optional(),
  parallelBuy: z.number().positive().nullable().optional(),
  parallelSell: z.number().positive().nullable().optional(),
  rateDate: z.iso.date(),
  source: z.string().min(2).max(255),
  notes: z.string().max(1000).optional().nullable(),
});

export const rateSourceAdminSchema = z.object({
  trustTier: z.enum(["high", "medium", "low", "unverified"]),
  trustScore: z.number().int().min(0).max(100),
  lastVerifiedAt: z.iso.date().optional().nullable(),
  isActive: z.boolean(),
});

export const jobSchema = z.object({
  slug: z.string().min(2).max(120),
  title: z.string().min(2).max(255),
  organization: z.string().min(2).max(255),
  location: z.string().min(2).max(180),
  employmentType: z.string().min(2).max(120),
  englishTitle: z.string().min(2).max(255),
  englishOrganization: z.string().min(2).max(255),
  englishLocation: z.string().min(2).max(180),
  englishEmploymentType: z.string().min(2).max(120),
  applicationDeadline: z.iso.date(),
  description: z.string().min(20),
  englishDescription: z.string().min(20),
  officialApplicationUrl: z.url(),
}).superRefine((job, ctx) => {
  if (job.description.trim().toLowerCase() === job.englishDescription.trim().toLowerCase()) {
    ctx.addIssue({ code: "custom", path: ["englishDescription"], message: "Provide a separate English job description" });
  }
});

export const newsletterSchema = z.object({
  name: z.string().max(120).optional(),
  email: z.email().max(255),
  preferredLanguage: z.enum(["ar", "en"]),
  frequency: z.enum(["daily", "weekly"]).default("daily"),
  categoryIds: z.array(z.number().int().positive()).max(10).default([]),
  breakingAlertsEnabled: z.boolean().default(false),
  consent: z.literal(true),
});

export const contactSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.email(),
  phone: z.string().max(40).optional(),
  subject: z.string().min(3).max(180),
  message: z.string().min(10).max(5000),
  consent: z.literal(true),
});

export const commentSchema = z.object({
  articleId: z.number().int().positive(),
  name: z.string().min(2).max(120),
  email: z.email(),
  comment: z.string().min(2).max(2000),
});
