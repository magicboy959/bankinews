import { test } from "node:test";
import assert from "node:assert/strict";
import { assessRisk, HIGH_RISK_KEYWORDS, BLOCKED_KEYWORDS } from "@/lib/ai/risk";
import { hashUrl, isLikelyDuplicate, normalizeUrlForHash, titleSimilarity } from "@/lib/ai/dedupe";
import { estimateCostUsd, MODEL_PRICES } from "@/lib/ai/budget";
import { parseAiSettings, DEFAULT_AI_SETTINGS } from "@/lib/ai/config";
import { parseFeed, SERVICE_ACCOUNT_WORKER_JOB_TYPES } from "@/lib/ai/newsroom";
import { sourceRegistrationSchema, isAdministratorApprovedSource } from "@/lib/ai/source-registry";
import { isPublicIpAddress, validatePublicHttpsUrl } from "@/lib/ai/source-security";
import { collectSourceItems, isAllowedByRobots, parseWebsiteLinks } from "@/lib/ai/source-collectors";
import { runOpenAiSmokeTest } from "@/lib/ai/openai";
import { z } from "zod";

test("service-account newsroom worker can process only non-publishing job types", () => {
  assert.deepEqual(SERVICE_ACCOUNT_WORKER_JOB_TYPES, ["discover", "research", "draft", "translate", "risk"]);
  assert.equal(SERVICE_ACCOUNT_WORKER_JOB_TYPES.includes("publish"), false);
  assert.equal(SERVICE_ACCOUNT_WORKER_JOB_TYPES.includes("social"), false);
});

// Mirrors of the (non-exported) route schemas — kept in sync for validation tests.
// (Route files must not export extra symbols under Next.js route type checks.)
const bankiAiApprovalSchema = z.object({
  storyId: z.number().int().positive(),
  decision: z.enum(["approved", "rejected", "requested_changes"]),
  note: z.string().max(1000).optional(),
});

const baseInput = {
  title: "Central Bank of Sudan announces new licensing framework",
  contentHtml: "<p>The central bank issued routine operational guidance for commercial banks.</p>",
  sourceUrls: ["https://cbos.gov.sd/notice-1"],
  evidenceTypes: ["confirmed"],
  verificationConfidence: "high" as const,
  conflictCount: 0,
};

test("low risk routine financial news is auto-publish eligible", () => {
  const assessment = assessRisk(baseInput);
  assert.equal(assessment.riskLevel, "low");
  assert.equal(assessment.autoPublishEligible, true);
});

test("high-risk stories are never auto-publish eligible even when everything else passes", () => {
  for (const keyword of ["fraud", "احتيال", "insolvency"]) {
    const assessment = assessRisk({ ...baseInput, title: `Bank X faces ${keyword} allegations` });
    assert.equal(assessment.riskLevel, "high");
    assert.equal(assessment.autoPublishEligible, false);
  }
});

test("political/conflict topics are high risk", () => {
  const assessment = assessRisk({ ...baseInput, contentHtml: "<p>The RSF advance affected bank operations in Khartoum.</p>" });
  assert.equal(assessment.riskLevel, "high");
  assert.equal(assessment.autoPublishEligible, false);
});

test("blocked keywords produce BLOCKED level", () => {
  const assessment = assessRisk({ ...baseInput, title: "Casualties reported as conflict escalates near bank branch" });
  assert.equal(assessment.riskLevel, "blocked");
  assert.equal(assessment.autoPublishEligible, false);
});

test("allegation evidence forces high risk", () => {
  const assessment = assessRisk({ ...baseInput, evidenceTypes: ["confirmed", "allegation"] });
  assert.equal(assessment.riskLevel, "high");
  assert.equal(assessment.autoPublishEligible, false);
});

test("rumor evidence is blocked outright", () => {
  const assessment = assessRisk({ ...baseInput, evidenceTypes: ["rumor"] });
  assert.equal(assessment.riskLevel, "blocked");
});

test("missing sources or weak verification prevent auto publishing", () => {
  assert.equal(assessRisk({ ...baseInput, sourceUrls: [] }).autoPublishEligible, false);
  assert.equal(assessRisk({ ...baseInput, verificationConfidence: "medium" }).autoPublishEligible, false);
  assert.equal(assessRisk({ ...baseInput, conflictCount: 1 }).riskLevel, "high");
});

test("risk rules are deterministic", () => {
  const one = assessRisk(baseInput);
  const two = assessRisk(baseInput);
  assert.deepEqual(one, two);
});

test("keyword policy lists are non-empty and distinct", () => {
  assert.ok(HIGH_RISK_KEYWORDS.length > 3);
  assert.ok(BLOCKED_KEYWORDS.length > 3);
  assert.ok(!HIGH_RISK_KEYWORDS.some((k) => BLOCKED_KEYWORDS.includes(k)));
});

/* ------------------------------ dedupe tests ------------------------------ */

test("url normalization strips tracking params and trailing slashes", () => {
  assert.equal(
    normalizeUrlForHash("https://www.example.com/news/story/?utm_source=x&utm_medium=y"),
    "example.com/news/story"
  );
});

test("same article under different tracking URLs hashes identically", () => {
  assert.equal(
    hashUrl("https://example.com/a/story?utm_campaign=fb"),
    hashUrl("https://example.com/a/story")
  );
});

test("different stories hash differently", () => {
  assert.notEqual(hashUrl("https://example.com/a/one"), hashUrl("https://example.com/a/two"));
});

test("identical Arabic titles are detected as duplicates", () => {
  assert.ok(isLikelyDuplicate("البنك المركزي السوداني يرفع سعر الصرف", "البنك المركزي السوداني يرفع سعر الصرف اليوم"));
});

test("unrelated titles are not duplicates", () => {
  assert.equal(isLikelyDuplicate("البنك المركزي يرفع الفائدة", "مباراة كأس العالم تنتهي بالتعادل"), false);
});

test("titleSimilarity is symmetric and bounded", () => {
  const a = "Sudan central bank raises policy rate";
  const b = "Sudan central bank raises policy rate again";
  const s1 = titleSimilarity(a, b);
  assert.equal(s1, titleSimilarity(b, a));
  assert.ok(s1 > 0 && s1 <= 1);
});

/* ------------------------------ budget tests ------------------------------ */

test("cost estimation uses model pricing table", () => {
  const cheap = estimateCostUsd("gpt-4o-mini", 1_000_000, 0);
  const expensive = estimateCostUsd("gpt-4o", 1_000_000, 0);
  assert.ok(cheap < expensive);
  assert.equal(cheap, MODEL_PRICES["gpt-4o-mini"][0]);
  assert.equal(estimateCostUsd("unknown-model", 0, 1_000_000), MODEL_PRICES["gpt-4o"][1]);
});

/* ----------------------------- settings tests ----------------------------- */

test("settings parsing preserves shadow mode default", () => {
  const parsed = parseAiSettings({});
  assert.equal(parsed.shadowMode, true);
  assert.equal(parsed.autoPublishEnabled, false);
  assert.deepEqual(parsed, DEFAULT_AI_SETTINGS);
});

test("settings parsing accepts explicit values", () => {
  const parsed = parseAiSettings({ shadowMode: false, autoPublishEnabled: true, dailyBudgetUsd: 5 });
  assert.equal(parsed.shadowMode, false);
  assert.equal(parsed.autoPublishEnabled, true);
  assert.equal(parsed.dailyBudgetUsd, 5);
  // Unspecified fields fall back to defaults.
  assert.equal(parsed.monthlyBudgetUsd, DEFAULT_AI_SETTINGS.monthlyBudgetUsd);
});

/* ------------------------------ feed parsing ------------------------------ */

test("RSS and Atom feeds parse into normalized items", () => {
  const rss = `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[Bank raises rates]]></title><link>https://example.com/a?utm_source=x</link>
    <description>Rate decision details</description><pubDate>Tue, 01 Jul 2025 09:00:00 GMT</pubDate></item>
    <item><title>Second item</title><link>https://example.com/b</link></item>
  </channel></rss>`;
  const items = parseFeed(rss);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "Bank raises rates");
  assert.equal(items[0].link, "https://example.com/a?utm_source=x");
  assert.ok(items[0].publishedAt instanceof Date);

  const atom = `<?xml version="1.0"?><feed>
    <entry><title>Atom item</title><link href="https://example.com/c"/><summary>Summary text</summary>
    <updated>2025-07-02T10:00:00Z</updated></entry></feed>`;
  const atomItems = parseFeed(atom);
  assert.equal(atomItems.length, 1);
  assert.equal(atomItems[0].link, "https://example.com/c");
});

/* ---------------------------- validation schemas --------------------------- */

test("administrator source registration requires bilingual organization identity and valid interval", () => {
  assert.equal(sourceRegistrationSchema.safeParse({ nameEn: "X", url: "not-a-url", platform: "rss" }).success, false);
  assert.equal(sourceRegistrationSchema.safeParse({ nameAr: "بنك", nameEn: "Bank", url: "https://example.com/feed", platform: "rss", pollingIntervalMinutes: 1 }).success, false);
  const valid = sourceRegistrationSchema.safeParse({ nameAr: "بنك", nameEn: "Bank", url: "https://example.com/feed", platform: "rss", isEnabled: true, isOfficial: true });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.language, "ar");
    assert.equal(valid.data.pollingIntervalMinutes, 60);
    assert.equal("isEnabled" in valid.data, false);
    assert.equal("isOfficial" in valid.data, false);
  }
});

test("source authorization requires verified administrator, enabled status, and allowed access", () => {
  const base = { verificationStatus: "verified", isEnabled: 1, verifiedBy: 7, verifiedAt: "2026-12-24 10:00:00", robotsAllowed: 1 };
  assert.equal(isAdministratorApprovedSource(base), true);
  assert.equal(isAdministratorApprovedSource({ ...base, verificationStatus: "unverified" }), false);
  assert.equal(isAdministratorApprovedSource({ ...base, isEnabled: 0 }), false);
  assert.equal(isAdministratorApprovedSource({ ...base, verifiedBy: null }), false);
  assert.equal(isAdministratorApprovedSource({ ...base, robotsAllowed: 0 }), false);
});

test("public source URL checks reject internal destinations and unsupported schemes", () => {
  for (const address of ["127.0.0.1", "10.2.3.4", "172.16.0.2", "192.168.1.1", "169.254.169.254", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPublicIpAddress(address), false, address);
  }
  assert.equal(isPublicIpAddress("8.8.8.8"), true);
  assert.throws(() => validatePublicHttpsUrl("http://example.com/feed"));
  assert.throws(() => validatePublicHttpsUrl("https://user:pass@example.com/feed"));
  assert.throws(() => validatePublicHttpsUrl("https://127.0.0.1/feed"));
  assert.equal(validatePublicHttpsUrl("https://example.com/feed#latest").hash, "");
});

test("website source parser keeps only same-origin HTTPS article links", () => {
  const items = parseWebsiteLinks(`<main><a href="/news/one">Bank announces a new service</a><a href="https://other.example/story">External item</a><a href="javascript:alert(1)">Unsafe link title</a></main>`, "https://bank.example/", 10);
  assert.equal(items.length, 1);
  assert.equal(items[0].link, "https://bank.example/news/one");
});

test("robots rules are enforced with longest matching allow/disallow path", () => {
  const rules = `User-agent: *\nDisallow: /private/\nAllow: /private/public/\n`;
  assert.equal(isAllowedByRobots(rules, new URL("https://bank.example/private/statement")), false);
  assert.equal(isAllowedByRobots(rules, new URL("https://bank.example/private/public/notice")), true);
});

test("Facebook source collector fails closed when authorized Graph API access is unavailable", async (t) => {
  const previousToken = process.env.META_GRAPH_ACCESS_TOKEN;
  const previousVersion = process.env.META_GRAPH_API_VERSION;
  delete process.env.META_GRAPH_ACCESS_TOKEN;
  delete process.env.META_GRAPH_API_VERSION;
  t.after(() => {
    if (previousToken === undefined) delete process.env.META_GRAPH_ACCESS_TOKEN;
    else process.env.META_GRAPH_ACCESS_TOKEN = previousToken;
    if (previousVersion === undefined) delete process.env.META_GRAPH_API_VERSION;
    else process.env.META_GRAPH_API_VERSION = previousVersion;
  });
  await assert.rejects(
    collectSourceItems({ id: 1, name: "Example", url: "https://www.facebook.com/example", platform: "facebook", platformObjectId: "12345", language: "en", categorySlug: null }, parseFeed),
    /Authorized Meta Graph API access is not configured/
  );
});

test("approval schema enforces decision enum", () => {
  assert.equal(bankiAiApprovalSchema.safeParse({ storyId: 1, decision: "maybe" }).success, false);
  assert.equal(bankiAiApprovalSchema.safeParse({ storyId: 1, decision: "approved" }).success, true);
});

test("OpenAI smoke check sends a bounded request and reports token usage", async (t) => {
  const previousKey = process.env.OPENAI_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.OPENAI_API_KEY = "test-key";
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body)) as { max_tokens: number; temperature: number; model: string };
    assert.equal(request.model, "gpt-4o-mini");
    assert.equal(request.max_tokens, 16);
    assert.equal(request.temperature, 0);
    return new Response(JSON.stringify({
      model: "gpt-4o-mini",
      choices: [{ message: { content: "BANKI_AI_SMOKE_OK" } }],
      usage: { prompt_tokens: 18, completion_tokens: 5 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });

  assert.deepEqual(await runOpenAiSmokeTest("gpt-4o-mini"), {
    model: "gpt-4o-mini",
    inputTokens: 18,
    outputTokens: 5,
    passed: true,
  });
});

test("OpenAI smoke check rejects unexpected model output", async (t) => {
  const previousKey = process.env.OPENAI_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.OPENAI_API_KEY = "test-key";
  globalThis.fetch = async () => new Response(JSON.stringify({
    model: "gpt-4o-mini",
    choices: [{ message: { content: "unrelated response" } }],
    usage: { prompt_tokens: 18, completion_tokens: 5 },
  }), { status: 200, headers: { "Content-Type": "application/json" } });
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });

  assert.deepEqual(await runOpenAiSmokeTest("gpt-4o-mini"), {
    model: "gpt-4o-mini",
    inputTokens: 18,
    outputTokens: 5,
    passed: false,
  });
});
