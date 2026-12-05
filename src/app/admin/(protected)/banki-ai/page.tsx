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
    id: number; name: string; url: string; language: string; sourceType: string;
    categorySlug: string | null; isEnabled: number; isOfficial: number;
    pollingIntervalMinutes: number; trustLevel: string; lastError: string | null;
  }[]>(
    `SELECT id, name, url, language, source_type AS sourceType, category_slug AS categorySlug,
            is_enabled AS isEnabled, is_official AS isOfficial, polling_interval_minutes AS pollingIntervalMinutes,
            trust_level AS trustLevel, last_error AS lastError
     FROM ai_sources ORDER BY is_official DESC, name ASC`
  );
  return (
    <BankiAiDashboard
      initialSettings={settings}
      initialSources={sources}
      openAiConfigured={isOpenAiConfigured()}
    />
  );
}
