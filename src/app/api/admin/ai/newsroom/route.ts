import { z } from "zod";
import { badRequest, forbidden, ok, serverError } from "@/lib/http";
import { requireAdminUser, requireRole } from "@/lib/auth/guard";
import { dbQuery, dbTransaction } from "@/lib/db/query";
import { getAiSettings, isOpenAiConfigured, parseAiSettings } from "@/lib/ai/config";
import { enqueueJob, logAgentRun, logAudit, runWorker } from "@/lib/ai/newsroom";
import { assessRisk } from "@/lib/ai/risk";
import { runOpenAiSmokeTest } from "@/lib/ai/openai";
import { recordUsage } from "@/lib/ai/budget";
import { sourceRegistrationSchema } from "@/lib/ai/source-registry";
import { assertPublicSourceDestination, validateSourcePlatformUrl } from "@/lib/ai/source-security";

const bankiAiSettingsSchema = z.object({
  shadowMode: z.boolean().optional(),
  autoPublishEnabled: z.boolean().optional(),
  dailyBudgetUsd: z.number().positive().optional(),
  monthlyBudgetUsd: z.number().positive().optional(),
  perStoryCostLimitUsd: z.number().positive().optional(),
  maxCallsPerStory: z.number().int().positive().optional(),
  maxStoriesPerRun: z.number().int().positive().optional(),
  discoveryModel: z.string().max(120).optional(),
  researchModel: z.string().max(120).optional(),
  draftingModel: z.string().max(120).optional(),
  translateModel: z.string().max(120).optional(),
});

const bankiAiApprovalSchema = z.object({
  storyId: z.number().int().positive(),
  decision: z.enum(["approved", "rejected", "requested_changes"]),
  note: z.string().max(1000).optional(),
});

/** GET: dashboard data (settings, counts, recent stories, jobs, usage). */
export async function GET() {
  const user = await requireAdminUser();
  if (!user) return forbidden("Admin access required");
  try {
    const [counts, stories, jobs, usage, rules, operations, queueHealth, sourceHealth, sources, organizations] = await Promise.all([
      dbQuery<Record<string, string | number>[]>(
        `SELECT story_state AS state, COUNT(*) AS count FROM ai_stories GROUP BY story_state`
      ),
      dbQuery(
        `SELECT s.id, s.title, s.story_state AS storyState, s.relevance_score AS relevanceScore,
                s.discovered_at AS discoveredAt, r.risk_level AS riskLevel, ar.headline AS arHeadline,
                en.headline AS enHeadline
         FROM ai_stories s
         LEFT JOIN ai_risk_assessments r ON r.story_id = s.id
         LEFT JOIN ai_drafts ar ON ar.story_id = s.id AND ar.locale = 'ar' AND ar.is_current = 1
         LEFT JOIN ai_drafts en ON en.story_id = s.id AND en.locale = 'en' AND en.is_current = 1
         ORDER BY s.id DESC LIMIT 50`
      ),
      dbQuery(
        `SELECT id, job_type AS jobType, story_id AS storyId, status, attempts, error_message AS errorMessage, created_at AS createdAt
         FROM ai_jobs ORDER BY id DESC LIMIT 30`
      ),
      dbQuery(
        `SELECT DATE(created_at) AS day, SUM(estimated_cost_usd) AS costUsd, SUM(input_tokens) AS inputTokens,
                SUM(output_tokens) AS outputTokens, COUNT(*) AS calls
         FROM ai_usage_logs WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
         GROUP BY DATE(created_at) ORDER BY day DESC`
      ),
      dbQuery(`SELECT rule_key AS ruleKey, rule_value AS ruleValue, description, is_immutable AS isImmutable FROM ai_editorial_rules`),
      dbQuery(
        `SELECT runs.agent_name AS agentName, runs.action, runs.status, runs.model,
                runs.detail, runs.created_at AS createdAt
         FROM ai_agent_runs AS runs
         INNER JOIN (
           SELECT MAX(id) AS id FROM ai_agent_runs
           WHERE status <> 'running' AND (
             (agent_name = 'worker' AND action = 'worker_tick') OR
             (agent_name = 'discovery' AND action = 'poll_sources') OR
             (agent_name = 'openai' AND action = 'smoke_test')
           )
           GROUP BY agent_name, action
         ) AS latest ON latest.id = runs.id`
      ),
      dbQuery(
        `SELECT
           SUM(status = 'pending') AS pending,
           SUM(status = 'processing') AS processing,
           SUM(status = 'failed') AS failed
         FROM ai_jobs`
      ),
      dbQuery(
        `SELECT COUNT(*) AS enabled,
           SUM(consecutive_failures > 0) AS withFailures,
           SUM(consecutive_failures >= 5) AS paused,
           (SELECT COUNT(*) FROM ai_sources WHERE verification_status <> 'verified' OR verified_by IS NULL OR verified_at IS NULL) AS unverified
         FROM ai_sources WHERE is_enabled = 1 AND verification_status = 'verified'
           AND verified_by IS NOT NULL AND verified_at IS NOT NULL`
      ),
      dbQuery(
        `SELECT src.id, src.name, src.url, src.platform, src.platform_object_id AS platformObjectId,
                src.language, src.category_slug AS categorySlug, src.source_class AS sourceClass, src.is_enabled AS isEnabled,
                src.verification_status AS verificationStatus, src.registered_by AS registeredBy,
                src.verified_by AS verifiedBy, verifier.display_name AS verifiedByName,
                src.verified_at AS verifiedAt, src.last_checked_at AS lastCheckedAt,
                src.last_success_at AS lastSuccessAt, src.last_error AS lastError,
                src.access_status AS accessStatus, src.consecutive_failures AS consecutiveFailures,
                org.id AS organizationId, org.name_ar AS organizationNameAr,
                org.name_en AS organizationNameEn, org.category AS organizationCategory,
                (SELECT MAX(item.published_at) FROM ai_source_items item
                 WHERE item.source_id = src.id AND item.item_status IN ('captured','story_created','duplicate','rejected')) AS lastSuccessfulPostAt,
                (SELECT COUNT(*) FROM ai_source_items item WHERE item.source_id = src.id) AS postsDiscovered,
                (SELECT COUNT(DISTINCT draft.story_id) FROM ai_source_items item
                 JOIN ai_drafts draft ON draft.story_id = item.story_id AND draft.is_current = 1
                 WHERE item.source_id = src.id) AS articlesGenerated
         FROM ai_sources src
         LEFT JOIN ai_organizations org ON org.id = src.organization_id
         LEFT JOIN users verifier ON verifier.id = src.verified_by
         ORDER BY src.is_enabled DESC, src.verification_status = 'verified' DESC, src.name ASC`
      ),
      dbQuery(
        `SELECT id, name_ar AS nameAr, name_en AS nameEn, category
         FROM ai_organizations ORDER BY name_en ASC, id ASC`
      ),
    ]);
    return ok({
      settings: await getAiSettings(),
      openAiConfigured: isOpenAiConfigured(),
      counts,
      stories,
      jobs,
      usage,
      rules,
      sources,
      organizations,
      monitoring: { operations, queue: queueHealth[0], sources: sourceHealth[0] },
    });
  } catch (error) {
    console.error("banki_ai_dashboard_failed", error);
    return serverError(error instanceof Error ? error.message : "Failed to load AI dashboard");
  }
}

/** POST actions: administrator-controlled source registry, settings, worker, approvals, and risk preview. */
export async function POST(request: Request) {
  const admin = await requireAdminUser();
  if (!admin) return forbidden("Admin access required");
  const user = await requireRole("editor");
  if (!user) return forbidden("Editor role required");
  try {
    const body = (await request.json()) as { action?: string; data?: unknown };
    const action = body.action ?? "";

    if (action === "register-source") {
      const parsed = sourceRegistrationSchema.safeParse(body.data);
      if (!parsed.success) return badRequest("Invalid source data", parsed.error.flatten());
      const d = parsed.data;
      const sourceUrl = validateSourcePlatformUrl(d.url, d.platform).toString();
      await assertPublicSourceDestination(sourceUrl);
      const registered = await dbTransaction(async ({ query, execute }) => {
        const duplicate = await query<{ id: number; organization_id: number | null; verification_status: string; is_enabled: number }[]>(
          `SELECT id, organization_id, verification_status, is_enabled FROM ai_sources WHERE url = ? LIMIT 1 FOR UPDATE`, [sourceUrl]
        );
        const canAdoptLegacy = Boolean(duplicate[0] && !duplicate[0].organization_id && duplicate[0].verification_status === "unverified" && !duplicate[0].is_enabled);
        if (duplicate[0] && !canAdoptLegacy) return { duplicate: true, sourceId: Number(duplicate[0].id) };

        let organizationId = d.organizationId ? Number(d.organizationId) : 0;
        let sourceName = d.nameEn ?? "";
        let organizationCategory = d.organizationCategory;
        if (organizationId) {
          const organization = await query<{ id: number; name_en: string; category: typeof organizationCategory }[]>(`SELECT id, name_en, category FROM ai_organizations WHERE id = ? LIMIT 1 FOR UPDATE`, [organizationId]);
          if (!organization[0]) return { missingOrganization: true };
          sourceName = organization[0].name_en;
          organizationCategory = organization[0].category;
        } else {
          const organization = await execute(
            `INSERT INTO ai_organizations (name_ar, name_en, category, created_by) VALUES (?, ?, ?, ?)`,
            [d.nameAr ?? "", d.nameEn ?? "", d.organizationCategory, user.id]
          );
          organizationId = Number(organization.insertId);
        }
        const legacySourceType = organizationCategory === "news" ? "media" : organizationCategory === "other" ? "media" : organizationCategory;
        if (duplicate[0]) {
          if (canAdoptLegacy) {
            await execute(
              `UPDATE ai_sources SET organization_id = ?, name = ?, platform = ?, platform_object_id = ?,
                      language = ?, source_type = ?, source_class = ?, category_slug = ?, registered_by = ?, is_enabled = 0,
                      is_official = 0, verification_status = 'unverified', verified_by = NULL, verified_at = NULL,
                      access_status = 'not_checked', last_error = NULL, consecutive_failures = 0
               WHERE id = ?`,
              [organizationId, sourceName, d.platform, d.platformObjectId ?? null, d.language,
                legacySourceType, d.sourceClass, d.categorySlug ?? null, user.id, duplicate[0].id]
            );
            await execute(
              `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, previous_status, new_status, metadata)
               VALUES (?, 'banki_ai_source_adopted', 'ai_sources', ?, 'legacy_unverified_disabled', 'unverified_disabled', ?)`,
              [user.id, duplicate[0].id, JSON.stringify({ organizationId, url: sourceUrl, platform: d.platform })]
            );
            return { sourceId: Number(duplicate[0].id), adopted: true };
          }
          return { duplicate: true, sourceId: Number(duplicate[0].id) };
        }
        const inserted = await execute(
          `INSERT INTO ai_sources
             (organization_id, name, url, platform, platform_object_id, language, source_type, source_class, category_slug,
              is_enabled, is_official, verification_status, registered_by, polling_interval_minutes, trust_level, access_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'unverified', ?, ?, 'low', 'not_checked')`,
          [organizationId, sourceName, sourceUrl, d.platform, d.platformObjectId ?? null, d.language,
            legacySourceType, d.sourceClass, d.categorySlug ?? null, user.id, d.pollingIntervalMinutes]
        );
        const sourceId = Number(inserted.insertId);
        await execute(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, previous_status, new_status, metadata)
           VALUES (?, 'banki_ai_source_registered', 'ai_sources', ?, NULL, 'unverified_disabled', ?)`,
          [user.id, sourceId, JSON.stringify({ organizationId, url: sourceUrl, platform: d.platform })]
        );
        return { sourceId };
      });
      if ("duplicate" in registered && registered.duplicate) return badRequest("This source URL is already registered.");
      if ("missingOrganization" in registered && registered.missingOrganization) return badRequest("Organization not found.");
      return ok({ saved: true, adopted: "adopted" in registered && registered.adopted === true, sourceId: registered.sourceId, verificationStatus: "unverified", isEnabled: false });
    }

    if (action === "verify-source") {
      const parsed = z.object({ sourceId: z.number().int().positive() }).safeParse(body.data);
      if (!parsed.success) return badRequest("Invalid source ID");
      const rows = await dbQuery<{ id: number; url: string; platform: string; platformObjectId: string | null; organizationId: number | null; verificationStatus: string }[]>(
        `SELECT id, url, platform, platform_object_id AS platformObjectId, organization_id AS organizationId,
                verification_status AS verificationStatus
         FROM ai_sources WHERE id = ? LIMIT 1`, [parsed.data.sourceId]
      );
      const source = rows[0];
      if (!source) return badRequest("Source not found.");
      if (!source.organizationId) return badRequest("Register organization names before verifying this legacy source.");
      if (source.platform === "facebook" && !source.platformObjectId) {
        return badRequest("Add the administrator-verified Facebook Page ID before verification.");
      }
      const safeUrl = validateSourcePlatformUrl(source.url, source.platform);
      await assertPublicSourceDestination(safeUrl.toString());
      await dbTransaction(async ({ execute }) => {
        await execute(
          `UPDATE ai_sources SET verification_status = 'verified', verified_by = ?, verified_at = NOW(),
                  is_official = IF(source_class = 'official_primary', 1, 0), access_status = 'not_checked', last_error = NULL WHERE id = ?`,
          [user.id, source.id]
        );
        await execute(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, previous_status, new_status, metadata)
           VALUES (?, 'banki_ai_source_verified', 'ai_sources', ?, ?, 'verified_disabled', ?)`,
          [user.id, source.id, source.verificationStatus, JSON.stringify({ url: source.url, platform: source.platform })]
        );
      });
      return ok({ verified: true, isEnabled: false });
    }

    if (action === "toggle-source") {
      const parsed = z.object({ sourceId: z.number().int().positive(), enabled: z.boolean() }).safeParse(body.data);
      if (!parsed.success) return badRequest("Invalid toggle data");
      const rows = await dbQuery<{ verificationStatus: string; isEnabled: number; verifiedBy: number | null; verifiedAt: Date | string | null }[]>(
        `SELECT verification_status AS verificationStatus, is_enabled AS isEnabled,
                verified_by AS verifiedBy, verified_at AS verifiedAt FROM ai_sources WHERE id = ? LIMIT 1`,
        [parsed.data.sourceId]
      );
      const source = rows[0];
      if (!source) return badRequest("Source not found.");
      if (parsed.data.enabled && (source.verificationStatus !== "verified" || !source.verifiedBy || !source.verifiedAt)) {
        return badRequest("Verify the source before enabling it.");
      }
      await dbTransaction(async ({ execute }) => {
        await execute(`UPDATE ai_sources SET is_enabled = ? WHERE id = ?`, [parsed.data.enabled ? 1 : 0, parsed.data.sourceId]);
        await execute(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, previous_status, new_status, metadata)
           VALUES (?, ?, 'ai_sources', ?, ?, ?, ?)`,
          [user.id, parsed.data.enabled ? "banki_ai_source_enabled" : "banki_ai_source_disabled", parsed.data.sourceId,
            source.isEnabled ? "enabled" : "disabled", parsed.data.enabled ? "enabled" : "disabled", JSON.stringify({})]
        );
      });
      return ok({ saved: true });
    }

    if (action === "revoke-source") {
      const parsed = z.object({ sourceId: z.number().int().positive(), reason: z.string().trim().min(3).max(1000) }).safeParse(body.data);
      if (!parsed.success) return badRequest("A source ID and revocation reason are required.");
      const rows = await dbQuery<{ verificationStatus: string; isEnabled: number }[]>(
        `SELECT verification_status AS verificationStatus, is_enabled AS isEnabled FROM ai_sources WHERE id = ? LIMIT 1`,
        [parsed.data.sourceId]
      );
      if (!rows[0]) return badRequest("Source not found.");
      await dbTransaction(async ({ execute }) => {
        await execute(`UPDATE ai_sources SET verification_status = 'revoked', is_enabled = 0 WHERE id = ?`, [parsed.data.sourceId]);
        await execute(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, previous_status, new_status, metadata)
           VALUES (?, 'banki_ai_source_revoked', 'ai_sources', ?, ?, 'revoked_disabled', ?)`,
          [user.id, parsed.data.sourceId, `${rows[0].verificationStatus}_${rows[0].isEnabled ? "enabled" : "disabled"}`, JSON.stringify({ reason: parsed.data.reason })]
        );
      });
      return ok({ revoked: true, isEnabled: false });
    }

    if (action === "update-settings") {
      const parsed = bankiAiSettingsSchema.safeParse(body.data);
      if (!parsed.success) return badRequest("Invalid settings", parsed.error.flatten());
      // Deterministic safety: agents/users can enable auto-publish only after shadow mode off.
      const current = await getAiSettings();
      const next = parseAiSettings({ ...current, ...parsed.data });
      if (next.autoPublishEnabled && !parsed.data.autoPublishEnabled && current.autoPublishEnabled) {
        return badRequest("autoPublishEnabled cannot be disabled implicitly; set it explicitly.");
      }
      await dbQuery(
        `UPDATE settings SET setting_value = ?, updated_at = NOW() WHERE setting_key = 'banki_ai'`,
        [JSON.stringify(next)]
      );
      await logAudit("banki_ai_update_settings", "settings", null, user.id, parsed.data);
      return ok({ settings: next });
    }

    if (action === "run-worker") {
      const result = await runWorker(5);
      return ok(result);
    }

    if (action === "openai-smoke-test") {
      if (!isOpenAiConfigured()) return badRequest("OPENAI_API_KEY is not configured on the server.");
      const settings = await getAiSettings();
      const model = settings.discoveryModel;
      await logAgentRun({ agentName: "openai", action: "smoke_test", model, status: "running" });
      try {
        const result = await runOpenAiSmokeTest(model);
        const costUsd = await recordUsage({
          agentName: "openai",
          task: "smoke_test",
          model: result.model,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
        });
        await logAgentRun({
          agentName: "openai",
          action: "smoke_test",
          model: result.model,
          status: result.passed ? "succeeded" : "failed",
          detail: { inputTokens: result.inputTokens, outputTokens: result.outputTokens, costUsd },
        });
        if (!result.passed) return serverError("OpenAI responded, but did not return the expected smoke-test marker.");
        return ok({ ...result, costUsd });
      } catch (error) {
        const message = error instanceof Error ? error.message : "OpenAI smoke test failed";
        await logAgentRun({ agentName: "openai", action: "smoke_test", model, status: "failed", detail: { error: message.slice(0, 500) } });
        return serverError(message);
      }
    }

    if (action === "enqueue-discovery") {
      await enqueueJob("discover", null, { manual: true }, 1);
      return ok({ enqueued: true });
    }

    if (action === "approve") {
      // Approval recorded with editor ID, timestamp, decision, story + draft version.
      const parsed = bankiAiApprovalSchema.safeParse(body.data);
      if (!parsed.success) return badRequest("Invalid approval data", parsed.error.flatten());
      const draft = await dbQuery<{ id: number; version_no: number }[]>(
        `SELECT id, version_no FROM ai_drafts WHERE story_id = ? AND locale = 'ar' AND is_current = 1 LIMIT 1`,
        [parsed.data.storyId]
      );
      if (!draft[0]) return badRequest("No current Arabic draft for this story");
      await dbQuery(
        `INSERT INTO ai_approvals (story_id, draft_id, version_no, decision, decided_by, note) VALUES (?, ?, ?, ?, ?, ?)`,
        [parsed.data.storyId, draft[0].id, draft[0].version_no, parsed.data.decision, user.id, parsed.data.note ?? null]
      );
      await logAudit(`banki_ai_approval_${parsed.data.decision}`, "ai_stories", parsed.data.storyId, user.id, { version: draft[0].version_no });
      if (parsed.data.decision === "approved") {
        const { publishStory } = await import("@/lib/ai/newsroom");
        const settings = await getAiSettings();
        const result = await publishStory(parsed.data.storyId, settings, user.id, { approvedBy: user.id });
        return ok({ approval: true, publish: result });
      }
      return ok({ approval: true });
    }

    if (action === "reject-story") {
      const parsed = z.object({ storyId: z.number().int().positive() }).safeParse(body.data);
      if (!parsed.success) return badRequest("Invalid story");
      await dbQuery(`UPDATE ai_stories SET story_state = 'rejected' WHERE id = ?`, [parsed.data.storyId]);
      await logAudit("banki_ai_reject_story", "ai_stories", parsed.data.storyId, user.id);
      return ok({ rejected: true });
    }

    if (action === "preview-risk") {
      const parsed = z.object({ title: z.string().max(500), contentHtml: z.string().max(100_000) }).safeParse(body.data);
      if (!parsed.success) return badRequest("Invalid content");
      return ok({ assessment: assessRisk({ ...parsed.data, sourceUrls: ["x"], evidenceTypes: ["confirmed"], verificationConfidence: "high", conflictCount: 0 }) });
    }

    return badRequest("Unknown action");
  } catch (error) {
    console.error("banki_ai_admin_action_failed", error);
    return serverError(error instanceof Error ? error.message : "Action failed");
  }
}
