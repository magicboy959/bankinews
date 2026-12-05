# BankiNews Sudan

Production-oriented bilingual (Arabic/English) banking and fintech news platform for Sudan, built with Next.js App Router, TypeScript, Tailwind CSS, and direct MySQL access.

## Stack

- Next.js 16 App Router + TypeScript
- Tailwind CSS
- MySQL (external server) + mysql2 (no Prisma)
- Route Handlers for API
- Secure custom JWT session cookies (HTTP-only)
- Zod request validation
- Cloudinary-ready media metadata flow
- GA4 + Microsoft Clarity integration hooks

## Key Features Implemented

- URL locale routing: /ar and /en
- Arabic default routing and RTL/LTR layout handling
- Banking news homepage with structured sections
- News listing and article pages
- Banks and products profile pages
- Exchange-rates section with informational disclaimer
- Secure admin area at /admin with login and role guard
- Core API endpoints for auth, articles, categories, tags, banks, products, jobs, rates, comments, newsletter, contact, search, homepage, media, analytics, admin users
- SQL migration with required core tables and relations
- Seed script for demonstration bilingual content
- Sitemap, news sitemap, RSS, robots

## Project Structure

- src/app/[locale]
- src/app/admin
- src/app/api
- src/components
- src/lib/auth
- src/lib/db
- src/lib/i18n
- src/lib/seo
- src/lib/validation
- src/services
- src/types
- sql
- scripts

## Local Setup

1. Install dependencies:

```bash
npm install
```

2. Create env file:

```bash
cp .env.example .env
```

3. Configure external MySQL credentials in .env.

4. Run migration:

```bash
npm run db:migrate
```

The migrator now tracks applied SQL files in a `schema_migrations` table and only applies new files once. On an existing database that predates migration tracking, the first run records a baseline instead of replaying all historical SQL files.

5. Seed demonstration data:

```bash
npm run db:seed
```

6. Start dev server:

```bash
npm run dev
```

7. Open:

- Arabic: http://localhost:3000/ar
- English: http://localhost:3000/en
- Admin: http://localhost:3000/admin/login

## Demo Admin Account

- Email: admin@bankinews.demo
- Password: value of SEED_ADMIN_PASSWORD (default ChangeMe123!)

Change credentials immediately in production.

## Build and Production

```bash
npm run build
npm run start
```

## Deployment on Vercel

- Deploy Next.js app to Vercel.
- Keep MySQL on external managed host.
- Ensure external DB allows remote connections from deployment region.
- Prefer SSL DB connections (DB_SSL=true where supported).
- Use a dedicated limited-privilege DB user.
- Configure all secrets in Vercel Environment Variables.

### Production release checklist

1. Rotate any credential that has appeared in logs, chat, screenshots, or source history.
2. Set `NEXT_PUBLIC_APP_URL=https://www.bankinews.com` for Production before building.
3. Set unique secrets of at least 32 characters for `AUTH_SECRET` and `CRON_SECRET`.
4. Configure the database variables and run `npm run db:migrate` against the production database.
5. Configure only the publishing integrations that are ready; keep all access tokens server-only and never prefix them with `NEXT_PUBLIC_`.
6. Run `npm run check:release` with the production environment loaded.
7. Deploy, then smoke-test `/ar`, `/ar/news`, `/ar/products`, `/ar/fintech`, `/robots.txt`, `/sitemap.xml`, Admin login, newsletter signup, and read-only social connection checks.

Vercel Cron authenticates `/api/cron/marketing-campaigns/send-due` with `Authorization: Bearer $CRON_SECRET`. Never place the cron secret in `vercel.json` or a query string.

## External MySQL Notes

- Use pooled connections.
- Keep connection limits conservative for serverless workloads.
- Add DB indexes for query-heavy fields (included in schema).
- Run periodic backups and point-in-time recovery where available.

## Security Notes

- Password hashing with bcrypt
- HTTP-only session cookie
- Zod validation on request payloads
- Parameterized SQL queries (no raw interpolation for user values)
- Role-based authorization checks in admin APIs
- Security headers configured in next.config.ts

## Editorial and Compliance Notes

- Demonstration content is clearly labeled and non-official.
- Exchange-rate seed entries are demonstration-only and not live rates.
- Do not request or collect passwords, OTPs, PINs, CVV, or full card data.
- Product pages must direct users to verified official bank websites for applications.

## Cloudinary Integration

The platform stores media metadata in MySQL and is ready for Cloudinary credential wiring through environment variables.

## Analytics

- Set NEXT_PUBLIC_GA4_ID for Google Analytics 4
- Set NEXT_PUBLIC_CLARITY_ID for Microsoft Clarity

## AI Writing Helper

- Set GOOGLE_AI_API_KEY to enable Google AI article editing and Image Studio photo generation/editing
- Optionally set GOOGLE_AI_TEXT_MODEL and GOOGLE_AI_IMAGE_MODEL to override the default Gemini models

## Publish Everywhere

The Admin **Publish Everywhere** screen can publish an article to the website, Facebook Page, Instagram professional account, X, Telegram channel, and LinkedIn organization from one reviewed preview. Configure the platform credentials documented in `.env.example`.

Facebook uses `META_PAGE_ID` and `META_PAGE_ACCESS_TOKEN`. Instagram is configured independently with `INSTAGRAM_USER_ID` and `INSTAGRAM_ACCESS_TOKEN`; never expose either access token through a `NEXT_PUBLIC_*` variable.

WhatsApp Channel updates use a manual copy/open handoff because Meta's official WhatsApp Business API does not provide an endpoint for publishing WhatsApp Channel updates. Unofficial WhatsApp Web automation is intentionally not used.

## Direct Advertising

- Advertisers submit campaign requests at `/ar/advertise` or `/en/advertise`; no card or bank credentials are collected.
- Staff configure each placement and currency's daily estimate and overlapping campaign limit in Admin → Advertising. Advertisers can choose USD (default), SDG, AED, or EGP. Requests reserve capacity for 7 days while awaiting review or payment.
- Staff review the company, creative, destination URL, placement, and dates, then set the final quote and invoice reference.
- Staff enter bank-transfer instructions on the quote; the system emails a branded invoice. After staff verify the transfer, they record its reference to activate the campaign and email a payment confirmation.
- Direct banners currently serve on the homepage, article top/sidebar, category pages, and mobile footer. Timestamped impression and click events power date-range reports and CSV exports in the advertising admin screen.
- After a paid campaign ends, the daily advertising cron emails the advertiser a delivery report with impressions, clicks, and click-through rate; failed reports are retried automatically. Configure the cron in Vercel and set `CRON_SECRET`.
- Payment confirmation emails include an expiring private report link so advertisers can follow campaign performance before it ends.
- Admin → Advertising can revoke a campaign report link and email a replacement if the link is shared accidentally.
- All five advertiser-facing placements are open in USD, SDG, AED, and EGP. Daily rates currently remain unset, so the form accepts requests and tells advertisers the estimate will follow after review; staff set the rates in the dashboard and issue the final manual quote. No online payment gateway is configured. The current CI workflow runs ESLint, unit tests, TypeScript checks, applies migrations to a temporary MySQL database, and builds the app.
- Configure SMTP with `EMAIL_OUTGOING_HOST`, `EMAIL_USERNAME`, `EMAIL_PASSWORD`, and `EMAIL_FROM` to deliver invoice and payment confirmation emails. Staff can retry failed messages from the campaign admin screen.

## Banki Daily Newsletter

- Run `npm run db:migrate` to apply `sql/028_newsletter_daily_digest.sql`. The migration extends the existing MySQL newsletter and campaign tables; this project does not use Prisma.
- Public signups are pending until the subscriber follows a signed, expiring email confirmation link. The API does not expose confirmation tokens or whether an address is already subscribed. Requests are limited by a hashed client address.
- The signup form is available in the footer and at `/ar/newsletter` or `/en/newsletter`. Subscribers can select Arabic or English, daily or weekly frequency, topics, and separately opt in to breaking alerts.
- Admin → **Newsletters** shows subscriber and delivery status, manages bilingual categories, configures generation schedules, edits and previews drafts, approves campaigns, and queues delivery in batches. Daily and weekly draft generation only selects published, recently source-verified articles. Sensitive Banki AI risk records are excluded unless the risk level is medium and a human approval exists. Original article headlines and links are retained in campaign snapshots.
- Scheduled generation is off by default. To enable it, configure the OpenAI key, SMTP variables, `NEWSLETTER_BASE_URL`, `NEWSLETTER_TOKEN_SECRET` (or a strong `AUTH_SECRET`), `NEWSLETTER_WEBHOOK_SECRET`, and `CRON_SECRET`; then enable automatic generation in the dashboard. The newsletter cron creates review drafts only. Automatic sending can deliver campaigns only after an administrator approves and schedules them; unreviewed AI drafts are never sent automatically.
- Email delivery currently supports the existing SMTP/Nodemailer adapter. A successful SMTP submission is recorded as **accepted**, not delivered. Delivery, bounce, and complaint statuses require a provider webhook at `/api/webhooks/newsletter` authenticated with `Authorization: Bearer $NEWSLETTER_WEBHOOK_SECRET`. The webhook event schema is provider-neutral; wire the provider's signature verification before production if the provider uses signed webhook requests.
- Every send uses a unique campaign/subscriber delivery record, checks confirmation and suppression state immediately before sending, includes unsubscribe and preference links, sends one-click unsubscribe headers, and retries temporary failures up to three attempts. Campaigns larger than 100 recipients require an explicit confirmation; the configured recipient cap also applies.
- Opening rates use image-pixel tracking and may be blocked or proxied by email clients. They are estimates, not proof of a human open or inbox placement.
- Test delivery from Admin → Settings → SMTP diagnostics before enabling signup campaigns. Do not claim delivery is operational until SMTP is configured and a test message has actually arrived.

The legacy Admin → Marketing campaign editor remains available. New drafts are held for review; sending is permitted only after administrator approval.

## Recommended Next Enhancements

- Add database-backed integration tests for advertiser ordering, editorial publishing, and campaign delivery.
