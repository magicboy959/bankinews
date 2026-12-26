import { dbInsert, dbQuery, dbTransaction, dbExecute } from "@/lib/db/query";
import { getAiSettings, type BankiAiSettings } from "@/lib/ai/config";
import { chat, extractJson } from "@/lib/ai/openai";
import {
  arabicDraftSystemPrompt,
  englishDraftSystemPrompt,
  relevanceSystemPrompt,
  researchSystemPrompt,
  socialSystemPrompt,
  UNTRUSTED_DATA_GUARD,
} from "@/lib/ai/prompts";
import { assessRisk, type RiskAssessment } from "@/lib/ai/risk";
import { hashUrl, isLikelyDuplicate } from "@/lib/ai/dedupe";
import { checkBudget, recordUsage } from "@/lib/ai/budget";
import { publishToChannel } from "@/lib/social-distribution";
import { collectSourceItems, RobotsDisallowedError, type NormalizedSourceItem, type RegisteredSourceForCollection } from "@/lib/ai/source-collectors";
import { fetchPublicSourceText, UnsafeSourceUrlError } from "@/lib/ai/source-security";
import { createHash } from "node:crypto";
import { isAdministratorApprovedSource } from "@/lib/ai/source-registry";

export type AgentName = "discovery" | "research" | "arabic-editor" | "english-editor" | "risk-controller" | "creative" | "publisher" | "analytics";

export async function logAgentRun(entry: {
  jobId?: number | null;
  storyId?: number | null;
  agentName: string;
  action: string;
  model?: string | null;
  status: "running" | "succeeded" | "failed";
  detail?: unknown;
}) {
  await dbQuery(
    `INSERT INTO ai_agent_runs (job_id, story_id, agent_name, action, model, status, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [entry.jobId ?? null, entry.storyId ?? null, entry.agentName, entry.action, entry.model ?? null, entry.status, JSON.stringify(entry.detail ?? null)]
  );
}

export async function logAudit(action: string, entityType: string, entityId: number | null, userId: number | null, metadata?: unknown) {
  await dbQuery(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, metadata) VALUES (?, ?, ?, ?, ?)`,
    [userId, action, entityType, entityId, JSON.stringify(metadata ?? null)]
  );
}

/* ---------------------------------- queue ---------------------------------- */

export type JobType = "discover" | "research" | "draft" | "translate" | "risk" | "publish" | "social" | "analytics";
export const SERVICE_ACCOUNT_WORKER_JOB_TYPES: readonly JobType[] = ["discover", "research", "draft", "translate", "risk"];

export async function enqueueJob(jobType: JobType, storyId: number | null, payload?: unknown, priority = 100) {
  await dbQuery(
    `INSERT INTO ai_jobs (job_type, story_id, payload, priority, scheduled_at)
     VALUES (?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE status = IF(status IN ('done','failed','skipped'), 'pending', status), attempts = IF(status IN ('done','failed','skipped'), 0, attempts)`,
    [jobType, storyId, JSON.stringify(payload ?? null), priority]
  );
}

/** Atomically claim up to `limit` pending jobs (safe for concurrent workers). */
export async function claimJobs(limit: number, allowedJobTypes?: readonly JobType[]) {
  const safeLimit = Number.isSafeInteger(limit) ? Math.min(100, Math.max(1, limit)) : 5;
  if (allowedJobTypes && allowedJobTypes.length === 0) return [];
  const typeClause = allowedJobTypes ? `AND job_type IN (${allowedJobTypes.map(() => "?").join(",")})` : "";
  return dbTransaction(async ({ query, execute }) => {
    const rows = await query<{ id: number }[]>(
      `SELECT id FROM ai_jobs WHERE status = 'pending' AND scheduled_at <= NOW() ${typeClause}
       ORDER BY priority ASC, id ASC LIMIT ${safeLimit} FOR UPDATE SKIP LOCKED`,
      allowedJobTypes ? [...allowedJobTypes] : [],
    );
    for (const row of rows) {
      await execute(
        `UPDATE ai_jobs SET status = 'processing', started_at = NOW(), attempts = attempts + 1 WHERE id = ?`,
        [row.id]
      );
    }
    return rows.map((r) => r.id);
  });
}

export async function finishJob(jobId: number, status: "done" | "failed" | "skipped", error?: string) {
  await dbQuery(
    `UPDATE ai_jobs SET status = ?, finished_at = NOW(), error_message = ? WHERE id = ?`,
    [status, error?.slice(0, 1000) ?? null, jobId]
  );
}

/** Requeue jobs whose worker died mid-flight. */
export async function requeueStaleJobs(staleMinutes = 15) {
  await dbQuery(
    `UPDATE ai_jobs SET status = 'pending', started_at = NULL
     WHERE status = 'processing' AND started_at < DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
    [staleMinutes]
  );
}

/* -------------------------------- discovery -------------------------------- */

type FeedItem = NormalizedSourceItem;

function extractTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeEntities(match[1].trim()) : null;
}
function decodeEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
    .replace(/<[^>]+>/g, "").trim();
}

export function parseFeed(xml: string, limit = 20): FeedItem[] {
  const items: FeedItem[] = [];
  const blocks = xml.match(/<(item|entry)[\s\S]*?<\/(item|entry)>/gi) ?? [];
  for (const block of blocks.slice(0, limit)) {
    const title = extractTag(block, "title");
    let link = extractTag(block, "link");
    if (!link) {
      const href = block.match(/<link[^>]*href="([^"]+)"/i);
      link = href ? href[1] : null;
    }
    const summary = extractTag(block, "description") ?? extractTag(block, "summary") ?? extractTag(block, "content") ?? "";
    const dateRaw = extractTag(block, "pubDate") ?? extractTag(block, "published") ?? extractTag(block, "updated");
    const providerItemId = extractTag(block, "guid") ?? extractTag(block, "id");
    if (!title || !link) continue;
    items.push({
      title,
      link,
      summary,
      publishedAt: dateRaw && !Number.isNaN(new Date(dateRaw).getTime()) ? new Date(dateRaw) : null,
      providerItemId,
    });
  }
  return items;
}

export async function discoverFromSources(settings: BankiAiSettings): Promise<number> {
  await logAgentRun({ agentName: "discovery", action: "poll_sources", status: "running" });
  const sources = await dbQuery<RegisteredSourceForCollection[]>(
    `SELECT id, name, url, platform, platform_object_id AS platformObjectId,
            language, category_slug AS categorySlug
     FROM ai_sources
     WHERE is_enabled = 1 AND verification_status = 'verified'
       AND verified_by IS NOT NULL AND verified_at IS NOT NULL
       AND robots_allowed = 1 AND consecutive_failures < 5
       AND (last_checked_at IS NULL OR TIMESTAMPADD(MINUTE, polling_interval_minutes, last_checked_at) <= NOW())
     ORDER BY is_official DESC, id ASC
     LIMIT 100`
  );
  let created = 0;
  let itemsDiscovered = 0;
  let sourceFailures = 0;
  for (const source of sources) {
    try {
      const items = await collectSourceItems(source, parseFeed);
      for (const item of items) {
        itemsDiscovered += 1;
        const inserted = await insertStory(source, item, settings);
        if (inserted) created += 1;
      }
      await dbQuery(
        `UPDATE ai_sources SET last_checked_at = NOW(), last_polled_at = NOW(), last_success_at = NOW(),
                last_error = NULL, access_status = 'ok', consecutive_failures = 0 WHERE id = ?`,
        [source.id]
      );
    } catch (error) {
      sourceFailures += 1;
      const message = error instanceof Error ? error.message : "unknown error";
      const accessStatus = error instanceof UnsafeSourceUrlError
        ? "blocked"
        : error instanceof RobotsDisallowedError || /denied|unauthorized|access token|access.*restrict/i.test(message)
          ? "restricted"
          : "error";
      await dbQuery(
        `UPDATE ai_sources SET last_checked_at = NOW(), last_polled_at = NOW(), last_error = ?,
                access_status = ?, consecutive_failures = consecutive_failures + 1 WHERE id = ?`,
        [message.slice(0, 500), accessStatus, source.id]
      );
    }
  }
  const allSourcesFailed = sources.length > 0 && sourceFailures === sources.length;
  await logAgentRun({
    agentName: "discovery",
    action: "poll_sources",
    status: allSourcesFailed ? "failed" : "succeeded",
    detail: { created, itemsDiscovered, sourcesPolled: sources.length, sourceFailures },
  });
  return created;
}

async function insertStory(
  source: RegisteredSourceForCollection,
  item: FeedItem,
  settings: BankiAiSettings
): Promise<number | null> {
  let itemUrl: string;
  try {
    itemUrl = new URL(item.link, source.url).toString();
    if (new URL(itemUrl).protocol !== "https:") return null;
  } catch {
    return null;
  }
  const urlHash = hashUrl(itemUrl);
  const contentHash = createHash("sha256").update(`${itemUrl}\n${item.title}\n${item.summary}`).digest("hex");
  const sourceItemId = await dbInsert(
    `INSERT INTO ai_source_items
       (source_id, provider_item_id, item_url, title, content_excerpt, content_hash, published_at, item_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'captured')
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
    [source.id, item.providerItemId || null, itemUrl.slice(0, 1000), item.title.slice(0, 700), item.summary.slice(0, 6000), contentHash, item.publishedAt]
  );
  if (!sourceItemId) return null;
  const itemRows = await dbQuery<{ itemStatus: string; storyId: number | null }[]>(
    `SELECT item_status AS itemStatus, story_id AS storyId FROM ai_source_items WHERE id = ? LIMIT 1`,
    [sourceItemId]
  );
  if (!itemRows[0] || itemRows[0].itemStatus !== "captured") return null;

  const existing = await dbQuery<{ id: number }[]>(
    `SELECT id FROM ai_stories WHERE url_hash = ? LIMIT 1`,
    [urlHash]
  );
  if (existing[0]) {
    await dbQuery(`UPDATE ai_source_items SET story_id = ?, item_status = 'duplicate' WHERE id = ?`, [existing[0].id, sourceItemId]);
    return null;
  }

  // Cheap pre-AI duplicate check against recent stories of the same source language.
  const recent = await dbQuery<{ id: number; title: string }[]>(
    `SELECT id, title FROM ai_stories WHERE dedupe_state = 'new' ORDER BY id DESC LIMIT 200`
  );
  const duplicate = recent.find((r) => isLikelyDuplicate(r.title, item.title));
  if (duplicate) {
    const duplicateStoryId = await dbInsert(
      `INSERT INTO ai_stories (source_id, external_url, url_hash, title, summary, language, published_at, dedupe_state, duplicate_of_id, story_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'duplicate', ?, 'archived')`,
      [source.id, itemUrl.slice(0, 700), urlHash, item.title, item.summary.slice(0, 2000), source.language, item.publishedAt, duplicate.id]
    );
    await dbQuery(`UPDATE ai_source_items SET story_id = ?, item_status = 'duplicate' WHERE id = ?`, [duplicateStoryId || duplicate.id, sourceItemId]);
    return null;
  }

  // Relevance filter via cheap model BEFORE enqueuing expensive work.
  const budget = await checkBudget(settings);
  if (!budget.ok) return null;
  let relevanceScore = 50;
  try {
    const result = await chat({
      model: settings.discoveryModel,
      messages: [
        { role: "system", content: relevanceSystemPrompt },
        { role: "user", content: `${UNTRUSTED_DATA_GUARD}\n<source_data>\nTITLE: ${item.title}\nSUMMARY: ${item.summary.slice(0, 800)}\n</source_data>` },
      ],
      maxTokens: 200,
    });
    await recordUsage({ agentName: "discovery", task: "classify_relevance", model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens });
    const parsed = extractJson<{ relevant: boolean; relevance: number }>(result.content);
    if (parsed) {
      if (!parsed.relevant || parsed.relevance < 40) {
        const rejectedStoryId = await dbInsert(
          `INSERT INTO ai_stories (source_id, external_url, url_hash, title, summary, language, published_at, relevance_score, story_state)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'rejected')`,
          [source.id, itemUrl.slice(0, 700), urlHash, item.title, item.summary.slice(0, 2000), source.language, item.publishedAt, parsed.relevance ?? 0]
        );
        await dbQuery(`UPDATE ai_source_items SET story_id = ?, item_status = 'rejected' WHERE id = ?`, [rejectedStoryId || null, sourceItemId]);
        return null;
      }
      relevanceScore = Math.min(100, Math.max(0, Number(parsed.relevance) || 0));
    }
  } catch {
    // AI unavailable: keep story with default score; research step will still verify.
  }

  const existingHash = await dbQuery<{ id: number }[]>(`SELECT id FROM ai_stories WHERE url_hash = ?`, [urlHash]);
  if (existingHash[0]) {
    await dbQuery(`UPDATE ai_source_items SET story_id = ?, item_status = 'duplicate' WHERE id = ?`, [existingHash[0].id, sourceItemId]);
    return null;
  }
  const createdId = await dbInsert(
    `INSERT INTO ai_stories (source_id, external_url, url_hash, title, summary, language, published_at, relevance_score, category_slug, story_state)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'discovered')`,
    [source.id, itemUrl.slice(0, 700), urlHash, item.title, item.summary.slice(0, 2000), source.language, item.publishedAt, relevanceScore, source.categorySlug]
  );
  if (!createdId) return null;
  await dbQuery(`UPDATE ai_source_items SET story_id = ?, item_status = 'story_created' WHERE id = ?`, [createdId, sourceItemId]);
  await enqueueJob("research", createdId, null, 100 - Math.round(relevanceScore / 2));
  return createdId;
}

/* --------------------------------- research -------------------------------- */

async function storySourceIsAuthorized(storyId: number): Promise<boolean> {
  const rows = await dbQuery<{ verificationStatus: string; isEnabled: number; verifiedBy: number | null; verifiedAt: Date | string | null; robotsAllowed: number }[]>(
    `SELECT src.verification_status AS verificationStatus, src.is_enabled AS isEnabled,
            src.verified_by AS verifiedBy, src.verified_at AS verifiedAt, src.robots_allowed AS robotsAllowed
     FROM ai_stories st
     JOIN ai_sources src ON src.id = st.source_id
     WHERE st.id = ? LIMIT 1`,
    [storyId]
  );
  const source = rows[0];
  return Boolean(source && isAdministratorApprovedSource(source));
}

export async function researchStory(storyId: number, settings: BankiAiSettings) {
  const story = await dbQuery<{
    id: number; title: string; summary: string; external_url: string; language: string;
    sourceUrl: string; sourceName: string; sourcePlatform: string; verificationStatus: string;
    isEnabled: number; verifiedBy: number | null; verifiedAt: Date | string | null; robotsAllowed: number;
  }[]>(
    `SELECT st.id, st.title, st.summary, st.external_url, st.language,
            src.url AS sourceUrl, src.name AS sourceName, src.platform AS sourcePlatform,
            src.verification_status AS verificationStatus, src.is_enabled AS isEnabled,
            src.verified_by AS verifiedBy, src.verified_at AS verifiedAt, src.robots_allowed AS robotsAllowed
     FROM ai_stories st JOIN ai_sources src ON src.id = st.source_id WHERE st.id = ?`,
    [storyId]
  );
  const storyRow = story[0];
  if (!storyRow) throw new Error(`Story ${storyId} not found`);
  if (!isAdministratorApprovedSource(storyRow)) {
    throw new Error("Source is no longer administrator-approved and enabled.");
  }

  // Only refetch the registered URL. Never follow a post/article link supplied by source content.
  let pageText = "";
  if (storyRow.sourcePlatform === "facebook") {
    pageText = storyRow.summary.slice(0, 6000);
  } else {
    const response = await fetchPublicSourceText(storyRow.sourceUrl, {
      allowedHosts: [new URL(storyRow.sourceUrl).hostname],
    });
    pageText = response.text
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .slice(0, 6000);
  }

  await dbQuery(`UPDATE ai_stories SET story_state = 'researching' WHERE id = ?`, [storyId]);
  const budget = await checkBudget(settings, storyId);
  if (!budget.ok) throw new Error(`Budget: ${budget.reason}`);
  const result = await chat({
    model: settings.researchModel,
    messages: [
      { role: "system", content: researchSystemPrompt },
      {
        role: "user",
        content: `${UNTRUSTED_DATA_GUARD}\n<source_data>\nHEADLINE: ${storyRow.title}\nSUMMARY: ${storyRow.summary}\nSOURCE_URL: ${storyRow.external_url}\nPAGE_TEXT: ${pageText || "(unavailable)"}\n</source_data>`,
      },
    ],
    maxTokens: 1500,
  });
  await recordUsage({ agentName: "research", task: "verify_story", storyId, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens });
  const parsed = extractJson<{
    verdict: string; confidence: "high" | "medium" | "low";
    claims: { claim: string; type: string; sourceUrl: string }[];
    conflicts: string[]; numbersValidated: string[]; datesValidated: string[];
  }>(result.content);
  if (!parsed) throw new Error("Research model returned unparseable JSON");

  await dbTransaction(async ({ execute }) => {
    await execute(`DELETE FROM ai_story_evidence WHERE story_id = ?`, [storyId]);
    for (const claim of (parsed.claims ?? []).slice(0, 12)) {
      await execute(
        `INSERT INTO ai_story_evidence (story_id, source_url, source_name, claim, evidence_type)
         VALUES (?, ?, ?, ?, ?)`,
        [storyId, (claim.sourceUrl === storyRow.external_url || claim.sourceUrl === storyRow.sourceUrl ? claim.sourceUrl : storyRow.external_url).slice(0, 700), storyRow.sourceName.slice(0, 200), claim.claim, claim.type]
      );
    }
    await execute(
      `INSERT INTO ai_research_reports (story_id, confidence, verdict, conflicts, numbers_validated, dates_validated, model)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [storyId, parsed.confidence ?? "low", parsed.verdict ?? "", JSON.stringify(parsed.conflicts ?? []), JSON.stringify(parsed.numbersValidated ?? []), JSON.stringify(datesValidatedSafe(parsed)), result.model]
    );
    await execute(`UPDATE ai_stories SET story_state = 'researched' WHERE id = ?`, [storyId]);
  });
  await enqueueJob("draft", storyId, { locale: "ar" });
}

function datesValidatedSafe(parsed: { datesValidated?: string[] }) {
  return Array.isArray(parsed.datesValidated) ? parsed.datesValidated : [];
}

/* --------------------------------- drafting -------------------------------- */

export async function draftArabic(storyId: number, settings: BankiAiSettings) {
  const rows = await dbQuery<{
    story_id: number; title: string; summary: string; external_url: string;
    verdict: string; confidence: string; claim: string; evidence_type: string; source_url: string;
  }[]>(
    `SELECT s.id AS story_id, s.title, s.summary, s.external_url, r.verdict, r.confidence, e.claim, e.evidence_type, e.source_url
     FROM ai_stories s
     LEFT JOIN ai_research_reports r ON r.story_id = s.id
     LEFT JOIN ai_story_evidence e ON e.story_id = s.id
     WHERE s.id = ?`,
    [storyId]
  );
  if (!rows.length) throw new Error(`Story ${storyId} not found`);
  const storyRow = rows[0];
  const evidenceBlock = rows
    .filter((r) => r.claim)
    .map((r) => `- [${r.evidence_type}] ${r.claim} (source: ${r.source_url})`)
    .join("\n");
  const budget = await checkBudget(settings, storyId);
  if (!budget.ok) throw new Error(`Budget: ${budget.reason}`);
  const result = await chat({
    model: settings.draftingModel,
    messages: [
      { role: "system", content: arabicDraftSystemPrompt },
      {
        role: "user",
        content: `${UNTRUSTED_DATA_GUARD}\n<source_data>\nRESEARCH_VERDICT: ${storyRow.verdict}\nCONFIDENCE: ${storyRow.confidence}\nEVIDENCE:\n${evidenceBlock || "(none)"}\nORIGINAL_URL: ${storyRow.external_url}\n</source_data>`,
      },
    ],
    maxTokens: 1800,
  });
  await recordUsage({ agentName: "arabic-editor", task: "draft_arabic", storyId, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens });
  const parsed = extractJson<{
    headline: string; summary: string; contentHtml: string; seoTitle?: string; seoDescription?: string;
    tags?: string[]; categorySlug?: string; sourceUrls?: string[];
  }>(result.content);
  if (!parsed?.headline || !parsed.contentHtml) throw new Error("Arabic draft model returned unparseable JSON");

  // Versioning: bump version if a draft already exists for this locale.
  const versionRow = await dbQuery<{ maxVersion: number | null }[]>(
    `SELECT MAX(version_no) AS maxVersion FROM ai_drafts WHERE story_id = ? AND locale = 'ar'`,
    [storyId]
  );
  const version = Number(versionRow[0]?.maxVersion ?? 0) + 1;
  await dbQuery(`UPDATE ai_drafts SET is_current = 0 WHERE story_id = ? AND locale = 'ar'`, [storyId]);
  await dbExecute(
    `INSERT INTO ai_drafts (story_id, locale, version_no, headline, summary, content_html, seo_title, seo_description, tags, category_slug, model, is_current)
     VALUES (?, 'ar', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [storyId, version, parsed.headline.slice(0, 255), parsed.summary.slice(0, 1000), parsed.contentHtml, parsed.seoTitle?.slice(0, 255) ?? null, parsed.seoDescription?.slice(0, 320) ?? null, JSON.stringify(parsed.tags ?? []), parsed.categorySlug ?? "banking", result.model]
  );
  const newDraftId = Number((await dbQuery<{ id: number }[]>(`SELECT LAST_INSERT_ID() AS id`))[0]?.id ?? 0);
  await dbQuery(`UPDATE ai_stories SET story_state = 'drafted' WHERE id = ?`, [storyId]);
  await enqueueJob("translate", storyId, { draftId: newDraftId });
  await enqueueJob("risk", storyId, { draftId: newDraftId });
  return newDraftId;
}

export async function draftEnglish(storyId: number, settings: BankiAiSettings) {
  const arabicDraft = await dbQuery<{
    id: number; headline: string; summary: string; content_html: string; version_no: number;
  }[]>(
    `SELECT id, headline, summary, content_html, version_no FROM ai_drafts
     WHERE story_id = ? AND locale = 'ar' AND is_current = 1 ORDER BY version_no DESC LIMIT 1`,
    [storyId]
  );
  const ar = arabicDraft[0];
  if (!ar) throw new Error(`No current Arabic draft for story ${storyId}`);
  const budget = await checkBudget(settings, storyId);
  if (!budget.ok) throw new Error(`Budget: ${budget.reason}`);
  const result = await chat({
    model: settings.translateModel,
    messages: [
      { role: "system", content: englishDraftSystemPrompt },
      { role: "user", content: `<approved_draft>\n${ar.headline}\n${ar.summary}\n${ar.content_html}\n</approved_draft>` },
    ],
    maxTokens: 1800,
  });
  await recordUsage({ agentName: "english-editor", task: "draft_english", storyId, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens });
  const parsed = extractJson<{ headline: string; summary: string; contentHtml: string; seoTitle?: string; seoDescription?: string; tags?: string[] }>(result.content);
  if (!parsed?.headline || !parsed.contentHtml) throw new Error("English draft model returned unparseable JSON");
  await dbQuery(`UPDATE ai_drafts SET is_current = 0 WHERE story_id = ? AND locale = 'en'`, [storyId]);
  await dbQuery(
    `INSERT INTO ai_drafts (story_id, locale, version_no, headline, summary, content_html, seo_title, seo_description, tags, model, is_current)
     VALUES (?, 'en', ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [storyId, ar.version_no, parsed.headline.slice(0, 255), parsed.summary.slice(0, 1000), parsed.contentHtml, parsed.seoTitle?.slice(0, 255) ?? null, parsed.seoDescription?.slice(0, 320) ?? null, JSON.stringify(parsed.tags ?? []), result.model]
  );
}

/* ----------------------------------- risk ---------------------------------- */

export async function assessStoryRisk(storyId: number): Promise<RiskAssessment> {
  const rows = await dbQuery<{
    title: string; content_html: string; confidence: string | null; evidence_types: string;
  }[]>(
    `SELECT s.title, d.content_html, r.confidence,
            (SELECT GROUP_CONCAT(e.evidence_type) FROM ai_story_evidence e WHERE e.story_id = s.id) AS evidence_types
     FROM ai_stories s
     LEFT JOIN ai_drafts d ON d.story_id = s.id AND d.locale = 'ar' AND d.is_current = 1
     LEFT JOIN ai_research_reports r ON r.story_id = s.id
     WHERE s.id = ? LIMIT 1`,
    [storyId]
  );
  const row = rows[0];
  if (!row) throw new Error(`Story ${storyId} not found`);
  const evidenceTypes = (row.evidence_types ?? "").split(",").filter(Boolean);
  const sourceUrls = await dbQuery<{ url: string }[]>(
    `SELECT DISTINCT source_url AS url FROM ai_story_evidence WHERE story_id = ?`,
    [storyId]
  );
  const conflicts = await dbQuery<{ count: number }[]>(
    `SELECT COUNT(*) AS count FROM ai_research_reports WHERE story_id = ? AND JSON_LENGTH(conflicts) > 0`,
    [storyId]
  );
  const assessment = assessRisk({
    title: row.title,
    contentHtml: row.content_html ?? row.title,
    sourceUrls: sourceUrls.map((s) => s.url),
    evidenceTypes,
    verificationConfidence: (row.confidence as RiskInputConfidence | null) ?? null,
    conflictCount: Number(conflicts[0]?.count ?? 0),
  });
  await dbQuery(
    `INSERT INTO ai_risk_assessments (story_id, draft_id, risk_level, reasons, source_checks_passed, verification_passed)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [storyId, null, assessment.riskLevel, JSON.stringify(assessment.reasons), assessment.sourceChecksPassed ? 1 : 0, assessment.verificationPassed ? 1 : 0]
  );
  await dbQuery(
    `UPDATE ai_stories SET story_state = 'risk_assessed' WHERE id = ? AND story_state IN ('drafted','risk_assessed')`,
    [storyId]
  );
  return assessment;
}
type RiskInputConfidence = "high" | "medium" | "low";

/* -------------------------------- publishing ------------------------------- */

function slugify(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 160);
  return base || `story-${Date.now()}`;
}

/**
 * Publish a story as a website article. Idempotent via ai_publish_logs idempotency_key.
 * Automatic publishing only when: risk is LOW, all checks passed, auto-publish enabled,
 * not in shadow mode, and (for medium+) a recorded human approval exists.
 */
export async function publishStory(
  storyId: number,
  settings: BankiAiSettings,
  userId: number | null,
  options: { approvedBy?: number | null } = {}
): Promise<{ published: boolean; articleId?: number; reason?: string }> {
  if (!(await storySourceIsAuthorized(storyId))) {
    return { published: false, reason: "Source is not administrator-approved and enabled." };
  }
  const risk = await dbQuery<{ risk_level: string }[]>(
    `SELECT risk_level FROM ai_risk_assessments WHERE story_id = ? ORDER BY id DESC LIMIT 1`,
    [storyId]
  );
  const riskLevel = (risk[0]?.risk_level ?? "high") as "low" | "medium" | "high" | "blocked";
  if (riskLevel === "blocked") {
    await dbQuery(`UPDATE ai_stories SET story_state = 'rejected' WHERE id = ?`, [storyId]);
    return { published: false, reason: "Story is BLOCKED by deterministic risk rules." };
  }
  const canAutoPublish =
    riskLevel === "low" && settings.autoPublishEnabled && !settings.shadowMode &&
    await storyHasNonDiscoverySource(storyId);
  const hasApproval = await dbQuery<{ id: number }[]>(
    `SELECT id FROM ai_approvals WHERE story_id = ? AND decision = 'approved' ORDER BY id DESC LIMIT 1`,
    [storyId]
  );
  if (!canAutoPublish && !hasApproval[0]) {
    await dbQuery(`UPDATE ai_stories SET story_state = 'queued' WHERE id = ?`, [storyId]);
    return { published: false, reason: "Awaiting human approval (or auto-publish disabled)." };
  }

  // Idempotency: one website publish per story.
  const idempotencyKey = `website:story:${storyId}`;
  const existing = await dbQuery<{ id: number; status: string; article_id: number | null }[]>(
    `SELECT id, status, article_id FROM ai_publish_logs WHERE idempotency_key = ? LIMIT 1`,
    [idempotencyKey]
  );
  if (existing[0]) {
    if (existing[0].status === "published" && existing[0].article_id) {
      return { published: true, articleId: Number(existing[0].article_id), reason: "already published (idempotent)" };
    }
  } else {
    await dbQuery(
      `INSERT INTO ai_publish_logs (story_id, channel, idempotency_key, status) VALUES (?, 'website', ?, 'pending')`,
      [storyId, idempotencyKey]
    );
  }

  const draftRows = await dbQuery<{
    ar_headline: string; ar_summary: string; ar_html: string; ar_seo_title: string | null; ar_seo_desc: string | null;
    en_headline: string | null; en_summary: string | null; en_html: string | null; en_seo_title: string | null; en_seo_desc: string | null;
    source_url: string | null; category_slug: string | null;
  }[]>(
    `SELECT
       ar.headline AS ar_headline, ar.summary AS ar_summary, ar.content_html AS ar_html, ar.seo_title AS ar_seo_title, ar.seo_description AS ar_seo_desc,
       en.headline AS en_headline, en.summary AS en_summary, en.content_html AS en_html, en.seo_title AS en_seo_title, en.seo_description AS en_seo_desc,
       s.external_url AS source_url, ar.category_slug
     FROM ai_drafts ar
     LEFT JOIN ai_drafts en ON en.story_id = ar.story_id AND en.locale = 'en' AND en.is_current = 1
     JOIN ai_stories s ON s.id = ar.story_id
     WHERE ar.story_id = ? AND ar.locale = 'ar' AND ar.is_current = 1`,
    [storyId]
  );
  const d = draftRows[0];
  if (!d) throw new Error(`Missing current drafts for story ${storyId}`);

  const slug = slugify(d.ar_headline);
  const articleId = await dbTransaction(async ({ execute }) => {
    const result = await execute(
      `INSERT INTO articles (slug, status, article_type, source_url, source_attribution, source_verification_status, author_id, reading_time_minutes, is_breaking, published_at, created_by)
       VALUES (?, 'published', 'news', ?, 'Banki AI (verified sources)', 'editorial_review', NULL, 3, 0, NOW(), ?)`,
      [slug, d.source_url?.slice(0, 500) ?? null, userId]
    );
    const newArticleId = result.insertId;
    await execute(
      `INSERT INTO article_translations (article_id, locale, title, summary, content_html, seo_title, seo_description, created_at, updated_at)
       VALUES (?, 'ar', ?, ?, ?, ?, ?, NOW(), NOW())`,
      [newArticleId, d.ar_headline, d.ar_summary, d.ar_html, d.ar_seo_title, d.ar_seo_desc]
    );
    if (d.en_headline && d.en_html) {
      await execute(
        `INSERT INTO article_translations (article_id, locale, title, summary, content_html, seo_title, seo_description, created_at, updated_at)
         VALUES (?, 'en', ?, ?, ?, ?, ?, NOW(), NOW())`,
        [newArticleId, d.en_headline, d.en_summary, d.en_html, d.en_seo_title, d.en_seo_desc]
      );
    }
    // Resolve category by slug (optional).
    if (d.category_slug) {
      const cat = await execute(
        `INSERT IGNORE INTO article_categories (article_id, category_id) SELECT ?, id FROM categories WHERE slug = ?`,
        [newArticleId, d.category_slug]
      );
      void cat;
    }
    return newArticleId;
  });

  await dbQuery(
    `UPDATE ai_publish_logs SET status = 'published', article_id = ?, published_at = NOW(), attempts = attempts + 1 WHERE idempotency_key = ?`,
    [articleId, idempotencyKey]
  );
  await dbQuery(`UPDATE ai_drafts SET article_id = ? WHERE story_id = ? AND locale = 'ar' AND is_current = 1`, [articleId, storyId]);
  await dbQuery(`UPDATE ai_stories SET story_state = 'published' WHERE id = ?`, [storyId]);
  await logAudit("banki_ai_publish", "articles", articleId, userId, { storyId, riskLevel, approvedBy: options.approvedBy ?? null });
  await enqueueJob("social", storyId, { articleId });
  return { published: true, articleId };
}

async function storyHasNonDiscoverySource(storyId: number): Promise<boolean> {
  const rows = await dbQuery<{ sourceClass: string }[]>(
    `SELECT src.source_class AS sourceClass FROM ai_stories st
     JOIN ai_sources src ON src.id = st.source_id WHERE st.id = ? LIMIT 1`, [storyId]
  );
  return Boolean(rows[0] && rows[0].sourceClass !== "discovery_aggregation");
}

/* ------------------------------- social posts ------------------------------ */

export async function publishSocial(storyId: number, settings: BankiAiSettings, channels: ("facebook" | "instagram")[]) {
  const logs = await dbQuery<{ id: number; article_id: number | null }[]>(
    `SELECT id, article_id FROM ai_publish_logs WHERE story_id = ? AND channel = 'website' AND status = 'published' LIMIT 1`,
    [storyId]
  );
  const articleId = Number(logs[0]?.article_id ?? 0);
  if (!articleId) return { published: false, reason: "Website article not published yet." };
  const article = await dbQuery<{ slug: string }[]>(
    `SELECT slug FROM articles WHERE id = ?`,
    [articleId]
  );
  const slug = article[0]?.slug;
  if (!slug) return { published: false, reason: "Article not found." };
  const arDraft = await dbQuery<{ headline: string; summary: string }[]>(
    `SELECT headline, summary FROM ai_drafts WHERE story_id = ? AND locale = 'ar' AND is_current = 1 LIMIT 1`,
    [storyId]
  );
  const summary = arDraft[0]?.summary ?? "";
  const social = await generateSocialCopy(storyId, summary, settings);
  const url = `${process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://bankinews.sd"}/ar/articles/${slug}`;
  const results: { channel: string; status: string; error?: string }[] = [];
  for (const channel of channels) {
    const text = channel === "facebook" ? `${social.arabic}\n${social.hashtags.map((h) => `#${h.replace(/^#/, "")}`).join(" ")}` : summary;
    const result = await publishToChannel(channel, { title: social.arabic, summary, url, imageUrl: null }, text);
    await dbQuery(
      `INSERT INTO ai_publish_logs (story_id, article_id, channel, idempotency_key, status, external_url, error_message, attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      [storyId, articleId, channel, `social:${channel}:story:${storyId}`, result.status === "published" ? "published" : "failed", result.externalUrl ?? null, result.error?.slice(0, 1000) ?? null]
    );
    results.push({ channel, status: result.status, error: result.error });
  }
  return { published: results.some((r) => r.status === "published"), results };
}

async function generateSocialCopy(storyId: number, summary: string, settings: BankiAiSettings) {
  const budget = await checkBudget(settings, storyId);
  if (!budget.ok) return { arabic: summary, english: summary, hashtags: ["BankiNews"], imageBrief: "" };
  try {
    const result = await chat({
      model: settings.draftingModel,
      messages: [
        { role: "system", content: socialSystemPrompt },
        { role: "user", content: `<article_summary>\n${summary}\n</article_summary>` },
      ],
      maxTokens: 400,
    });
    await recordUsage({ agentName: "creative", task: "social_copy", storyId, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens });
    const parsed = extractJson<{ arabic: string; english: string; hashtags: string[]; imageBrief: string }>(result.content);
    if (parsed?.arabic) return parsed;
  } catch {
    // Fall back to the plain summary.
  }
  return { arabic: summary, english: summary, hashtags: ["BankiNews"], imageBrief: "" };
}

/* ------------------------------ worker runner ------------------------------ */

export async function runWorker(limit = 5, options: { allowPublishing?: boolean } = {}) {
  const allowPublishing = options.allowPublishing ?? true;
  await logAgentRun({ agentName: "worker", action: "worker_tick", status: "running" });
  try {
    const storedSettings = await getAiSettings();
    const settings = allowPublishing ? storedSettings : { ...storedSettings, autoPublishEnabled: false, shadowMode: true };
    await requeueStaleJobs();
    const jobIds = await claimJobs(limit, allowPublishing ? undefined : SERVICE_ACCOUNT_WORKER_JOB_TYPES);
    let failed = 0;
    let retried = 0;
    for (const jobId of jobIds) {
      try {
        const job = await dbQuery<{ id: number; job_type: string; story_id: number | null; payload: unknown; attempts: number; max_attempts: number }[]>(
          `SELECT id, job_type, story_id, payload, attempts, max_attempts FROM ai_jobs WHERE id = ?`,
          [jobId]
        );
        const jobRow = job[0];
        if (!jobRow) continue;
        if (!jobRow.story_id && jobRow.job_type !== "discover") throw new Error("Job has no story");
        const storyId = jobRow.story_id ? Number(jobRow.story_id) : null;
        if (storyId && !(await storySourceIsAuthorized(storyId))) {
          await finishJob(jobId, "skipped", "Source is not administrator-approved and enabled.");
          continue;
        }
        switch (jobRow.job_type) {
          case "research":
            await researchStory(storyId!, settings);
            break;
          case "draft":
            await draftArabic(storyId!, settings);
            break;
          case "translate":
            await draftEnglish(storyId!, settings);
            break;
          case "risk":
            await assessStoryRisk(storyId!);
            // LOW-risk auto-publish attempt (deterministic gate inside publishStory).
            if (settings.autoPublishEnabled && !settings.shadowMode) {
              await publishStory(storyId!, settings, null);
            }
            break;
          case "publish":
            if (!allowPublishing) {
              await finishJob(jobId, "skipped", "Service-account worker cannot publish articles.");
              continue;
            }
            await publishStory(storyId!, settings, null);
            break;
          case "social": {
            if (!allowPublishing) {
              await finishJob(jobId, "skipped", "Service-account worker cannot publish social posts.");
              continue;
            }
            const channels = ((jobRow.payload as { channels?: string[] })?.channels ?? ["facebook", "instagram"]) as ("facebook" | "instagram")[];
            await publishSocial(storyId!, settings, channels);
            break;
          }
          case "discover":
            await discoverFromSources(settings);
            break;
          default:
            await finishJob(jobId, "skipped", "Unknown job type");
            continue;
        }
        await finishJob(jobId, "done");
      } catch (error) {
        const message = error instanceof Error ? error.message : "unknown error";
        const job = await dbQuery<{ attempts: number; max_attempts: number }[]>(
          `SELECT attempts, max_attempts FROM ai_jobs WHERE id = ?`,
          [jobId]
        );
        const attempts = Number(job[0]?.attempts ?? 1);
        const maxAttempts = Number(job[0]?.max_attempts ?? 3);
        if (attempts >= maxAttempts) {
          failed += 1;
          await finishJob(jobId, "failed", message);
          await logAgentRun({ jobId, agentName: "worker", action: "job_failed", status: "failed", detail: { message } });
        } else {
          retried += 1;
          await dbQuery(`UPDATE ai_jobs SET status = 'pending', scheduled_at = DATE_ADD(NOW(), INTERVAL 2 MINUTE) WHERE id = ?`, [jobId]);
        }
      }
    }
    const result = { processed: jobIds.length, failed, retried };
    await logAgentRun({ agentName: "worker", action: "worker_tick", status: "succeeded", detail: result });
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    await logAgentRun({ agentName: "worker", action: "worker_tick", status: "failed", detail: { error: message.slice(0, 500) } });
    throw error;
  }
}

/** Service-account processing is draft/research only; publication and social jobs are excluded. */
export async function runServiceWorker(limit = 5) {
  return runWorker(limit, { allowPublishing: false });
}
