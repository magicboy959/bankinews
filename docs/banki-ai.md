# Banki AI — غرفة الأخبار الذاتية (Autonomous AI Newsroom)

Arabic-first, English-second AI newsroom integrated into the existing Banki News Next.js application.

## Architecture

```
Discovery (RSS/official feeds) -> Dedup -> Research & Verification (AI)
  -> Arabic Draft (AI) -> English Version (AI) -> Risk Assessment (deterministic, no AI)
  -> [LOW risk + auto-publish ON + shadow OFF] auto publish
  -> [MEDIUM/HIGH] human approval -> publish via existing article flow
  -> Social (Facebook/Instagram via existing Meta integration) -> Analytics/Cost tracking
```

Key files:
- `sql/027_banki_ai_newsroom.sql` — migration (sources, stories, evidence, research, drafts, risk, approvals, publish logs, job queue, agent runs, usage logs, editorial rules).
- `src/lib/ai/config.ts` — settings (shadow mode, budgets, models) stored in the existing `settings` table (`banki_ai` key).
- `src/lib/ai/risk.ts` — **deterministic** risk controller (pure, tested). Agents cannot override it.
- `src/lib/ai/dedupe.ts` — URL-hash + Jaccard title-similarity duplicate detection.
- `src/lib/ai/openai.ts` — server-side OpenAI Chat Completions client (no SDK dependency).
- `src/lib/ai/budget.ts` — token/cost accounting + daily/monthly/per-story limits.
- `src/lib/ai/newsroom.ts` — agents: discovery, research, drafting, risk, publishing (idempotent), social, worker runner + MySQL job queue (`ai_jobs`, `FOR UPDATE SKIP LOCKED`).
- `src/app/api/cron/banki-ai/route.ts` — background worker (Vercel Cron or any scheduler).
- `src/app/api/admin/ai/newsroom/route.ts` — admin API (sources, settings, approvals, worker trigger).
- `src/app/admin/(protected)/banki-ai/page.tsx` + `src/components/admin/banki-ai-dashboard.tsx` — RTL Arabic admin dashboard.
- `src/lib/ai/prompts.ts` — agent prompts with an untrusted-content guard on every retrieved page.

## Safety model

- **Shadow mode is ON by default** — AI may research/draft/classify but never publish.
- Automatic publishing requires ALL of: risk level `low`, all source/verification checks passed, `autoPublishEnabled` true, `shadowMode` false. Anything else requires a recorded approval (editor ID, timestamp, decision, draft version).
- `blocked` stories can never publish. Rumors are blocked. Allegations/conflicts/politics/major regulation are high risk.
- All publishing goes through `ai_publish_logs` with a unique idempotency key, so retries never duplicate articles.
- All web content is wrapped as `<source_data>` and treated as untrusted data, never as instructions.
- Every automated action is written to `ai_agent_runs` and/or the existing `audit_logs` table.

## Cost control

- Cheap model (`gpt-4o-mini` by default) for relevance classification, drafting and translation; stronger model (`gpt-4o`) only for research/verification.
- Irrelevant/duplicate stories are filtered **before** any expensive AI call.
- Daily, monthly and per-story USD budgets + max AI calls per story; when exceeded, AI jobs fail gracefully and the worker pauses them.

## Setup

1. Run the migration (applies `sql/027_banki_ai_newsroom.sql` automatically):
   ```
   npm run db:migrate
   ```
2. Add to `.env` / Vercel env (server-side only):
   ```
   OPENAI_API_KEY=sk-...
   CRON_SECRET=...            # same secret as existing cron routes
   NEXT_PUBLIC_APP_URL=https://bankinews.sd
   ```
3. Add news sources in Admin → **Banki AI** → المصادر (RSS/official pages; respect robots — the fetcher sets a BankiNewsBot UA and skips sources flagged `robots_allowed = 0`).
4. Deploy. Vercel Cron (already in `vercel.json`) calls:
   - `/api/cron/banki-ai?task=discover` every 30 min (poll sources)
   - `/api/cron/banki-ai` every 5 min (process the job queue)
5. After successful shadow testing, enable "النشر التلقائي للمنخفضة الخطورة" and turn off shadow mode in the dashboard settings tab.

## Operational checks

- Admin → **Banki AI** → **فحص اتصال OpenAI** sends a single bounded request to the configured discovery model. It checks the API key, model access, and completion response; token usage and the estimated cost are recorded in `ai_usage_logs`.
- The dashboard's operation monitor shows the latest worker and discovery results, the recent OpenAI smoke-test result, pending/processing/failed jobs, and enabled sources with repeated fetch failures.
- Smoke checks consume a small amount of API usage. Run one after changing the production key or model, then investigate failed jobs and source errors from the dashboard.

## Tests

`npm test` includes `src/lib/ai/banki-ai.test.ts`:
- duplicate detection (URL hash, Arabic/English title similarity)
- deterministic risk rules, including tests proving high/blocked-risk stories are never auto-publish eligible
- budget/cost estimation, settings parsing, feed parsing, admin input validation
- OpenAI smoke-check request bounds and response-marker validation (mocked; no API call)

## Remaining manual configuration / credentials

- `OPENAI_API_KEY` (OpenAI billing).
- `CRON_SECRET` (Vercel cron).
- GA4 / Search Console: not yet wired into the analytics agent (no existing server-side credentials in the project); article performance currently comes from the existing `article_views` table.
- Review `ai_editorial_rules` seeded keyword lists; they are immutable from the UI by design — change via DB migration if needed.
