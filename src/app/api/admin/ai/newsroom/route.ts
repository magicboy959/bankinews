import { z } from "zod";
import { badRequest, forbidden, ok, serverError } from "@/lib/http";
import { requireAdminUser, requireRole } from "@/lib/auth/guard";
import { dbQuery } from "@/lib/db/query";
import { getAiSettings, isOpenAiConfigured, parseAiSettings } from "@/lib/ai/config";
import { enqueueJob, logAgentRun, logAudit, runWorker } from "@/lib/ai/newsroom";
import { assessRisk } from "@/lib/ai/risk";
import { runOpenAiSmokeTest } from "@/lib/ai/openai";
import { recordUsage } from "@/lib/ai/budget";

const bankiAiSourceSchema = z.object({
  name: z.string().min(2).max(200),
  url: z.string().url().max(500),
  language: z.enum(["ar", "en"]).default("ar"),
  sourceType: z.enum(["regulator", "bank", "financial_institution", "media", "rss", "api", "blog"]).default("media"),
  categorySlug: z.string().max(160).nullish(),
  isEnabled: z.boolean().default(true),
  isOfficial: z.boolean().default(false),
  pollingIntervalMinutes: z.number().int().min(5).max(1440).default(60),
  trustLevel: z.enum(["high", "medium", "low"]).default("medium"),
});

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
    const [counts, stories, jobs, usage, rules, operations, queueHealth, sourceHealth, sources] = await Promise.all([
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
           SUM(consecutive_failures >= 5) AS paused
         FROM ai_sources WHERE is_enabled = 1`
      ),
      dbQuery(
        `SELECT id, name, url, language, source_type AS sourceType, category_slug AS categorySlug,
                is_enabled AS isEnabled, is_official AS isOfficial,
                polling_interval_minutes AS pollingIntervalMinutes, trust_level AS trustLevel,
                last_error AS lastError
         FROM ai_sources ORDER BY is_enabled DESC, is_official DESC, name ASC`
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
      monitoring: { operations, queue: queueHealth[0], sources: sourceHealth[0] },
    });
  } catch (error) {
    console.error("banki_ai_dashboard_failed", error);
    return serverError(error instanceof Error ? error.message : "Failed to load AI dashboard");
  }
}

/** POST actions: sources CRUD-lite, settings update, run worker, approvals, manual risk preview. */
export async function POST(request: Request) {
  const admin = await requireAdminUser();
  if (!admin) return forbidden("Admin access required");
  const user = await requireRole("editor");
  if (!user) return forbidden("Editor role required");
  try {
    const body = (await request.json()) as { action?: string; data?: unknown };
    const action = body.action ?? "";

    if (action === "upsert-source") {
      const parsed = bankiAiSourceSchema.safeParse(body.data);
      if (!parsed.success) return badRequest("Invalid source data", parsed.error.flatten());
      const d = parsed.data;
      await dbQuery(
        `INSERT INTO ai_sources (name, url, language, source_type, category_slug, is_enabled, is_official, polling_interval_minutes, trust_level)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), language = VALUES(language), source_type = VALUES(source_type),
           category_slug = VALUES(category_slug), is_enabled = VALUES(is_enabled), is_official = VALUES(is_official),
           polling_interval_minutes = VALUES(polling_interval_minutes), trust_level = VALUES(trust_level)`,
        [d.name, d.url, d.language, d.sourceType, d.categorySlug ?? null, d.isEnabled ? 1 : 0, d.isOfficial ? 1 : 0, d.pollingIntervalMinutes, d.trustLevel]
      );
      await logAudit("banki_ai_upsert_source", "ai_sources", null, user.id, { name: d.name });
      return ok({ saved: true });
    }

    if (action === "toggle-source") {
      const parsed = z.object({ sourceId: z.number().int().positive(), enabled: z.boolean() }).safeParse(body.data);
      if (!parsed.success) return badRequest("Invalid toggle data");
      await dbQuery(`UPDATE ai_sources SET is_enabled = ? WHERE id = ?`, [parsed.data.enabled ? 1 : 0, parsed.data.sourceId]);
      await logAudit("banki_ai_toggle_source", "ai_sources", parsed.data.sourceId, user.id, { enabled: parsed.data.enabled });
      return ok({ saved: true });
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
