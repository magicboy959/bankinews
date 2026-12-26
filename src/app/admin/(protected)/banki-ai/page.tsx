import { requireAdminUser } from "@/lib/auth/guard";
import { redirect } from "next/navigation";
import { dbQuery } from "@/lib/db/query";
import { getAiSettings, isOpenAiConfigured } from "@/lib/ai/config";
import { BankiAiDashboard } from "@/components/admin/banki-ai-dashboard";

export const dynamic = "force-dynamic";

export default async function BankiAiPage() {
  const user = await requireAdminUser();
  if (!user) redirect("/admin/login");
  const settings = await getAiSettings();
  const sources = await dbQuery<{
    id: number; name: string; url: string; platform: "facebook" | "website" | "rss" | "other"; platformObjectId: string | null;
    language: string; categorySlug: string | null; sourceClass: "official_primary" | "independent_news_media" | "discovery_aggregation"; isEnabled: number; verificationStatus: string;
    registeredBy: number | null; verifiedBy: number | null; verifiedByName: string | null;
    verifiedAt: string | null; lastCheckedAt: string | null; lastSuccessAt: string | null;
    lastSuccessfulPostAt: string | null; accessStatus: string; lastError: string | null;
    consecutiveFailures: number; organizationId: number | null; organizationNameAr: string | null;
    organizationNameEn: string | null; organizationCategory: string | null;
    postsDiscovered: number; articlesGenerated: number;
  }[]>(
    `SELECT src.id, src.name, src.url, src.platform, src.platform_object_id AS platformObjectId,
            src.language, src.category_slug AS categorySlug, src.source_class AS sourceClass, src.is_enabled AS isEnabled,
            src.verification_status AS verificationStatus, src.registered_by AS registeredBy,
            src.verified_by AS verifiedBy, verifier.display_name AS verifiedByName,
            src.verified_at AS verifiedAt, src.last_checked_at AS lastCheckedAt,
            src.last_success_at AS lastSuccessAt, src.last_error AS lastError,
            src.access_status AS accessStatus, src.consecutive_failures AS consecutiveFailures,
            org.id AS organizationId, org.name_ar AS organizationNameAr,
            org.name_en AS organizationNameEn, org.category AS organizationCategory,
            (SELECT MAX(item.published_at) FROM ai_source_items item WHERE item.source_id = src.id) AS lastSuccessfulPostAt,
            (SELECT COUNT(*) FROM ai_source_items item WHERE item.source_id = src.id) AS postsDiscovered,
            (SELECT COUNT(DISTINCT draft.story_id) FROM ai_source_items item
             JOIN ai_drafts draft ON draft.story_id = item.story_id AND draft.is_current = 1
             WHERE item.source_id = src.id) AS articlesGenerated
     FROM ai_sources src
     LEFT JOIN ai_organizations org ON org.id = src.organization_id
     LEFT JOIN users verifier ON verifier.id = src.verified_by
     ORDER BY src.is_enabled DESC, src.name ASC`
  );
  const organizations = await dbQuery<{ id: number; nameAr: string; nameEn: string; category: string }[]>(
    `SELECT id, name_ar AS nameAr, name_en AS nameEn, category FROM ai_organizations ORDER BY name_en ASC`
  );
  return (
    <BankiAiDashboard
      initialSettings={settings}
      initialSources={sources}
      initialOrganizations={organizations}
      openAiConfigured={isOpenAiConfigured()}
    />
  );
}
