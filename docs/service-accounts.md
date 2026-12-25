# BankiNews service accounts

This feature provides dedicated machine identities under `/api/service/v1`. It does not create an account, apply the SQL migration, deploy, publish an article, or send a newsletter.

## Authentication and storage

- Tokens use `bnk_live_<token-uuid>.<256-bit-random-secret>` and are sent as `Authorization: Bearer …` over HTTPS. Every request also carries a 60-second timestamp and a unique nonce; consumed nonce hashes are retained for 10 minutes to reject exact request replays.
- The application database stores the token UUID, a non-secret display hint, and a SHA-256 digest of the random secret. The raw token is returned only by account creation or rotation and is not included in logs.
- The admin page is limited to `super_admin`. Creation and rotation return the raw token once. Rotation revokes every previously active token for that service account in the same transaction. Individual revocation and account disablement are also available.
- Set an expiry during creation or rotation when appropriate. Expired, revoked, or disabled credentials return a generic `401`; missing scopes return `403`; the per-token rate limit is 60 requests per minute and returns `429` with `Retry-After`.
- Service requests and admin lifecycle changes are recorded in `service_account_audit_events`; admin actions are also written to the existing `audit_logs` table. Subscriber rows and SMTP credentials are not queried by the service-account API.

## Production database TLS

- Every non-loopback database connection must set `DB_SSL=true` and exactly one trusted CA source: `DB_SSL_CA` (a readable PEM file) or `DB_SSL_CA_PEM` (inline PEM for hosted runtimes). Configure either standard hostname verification or certificate pinning with `DB_SSL_VERIFY_MODE`; pinning requires the provider-verified leaf certificate fingerprint in `DB_SSL_CERT_SHA256`. See [database TLS certificate pinning](database-tls-pinning.md) for fail-closed behavior and rotation steps.
- Do not use self-signed certificates without installing the issuing CA through the approved secret/configuration channel. Never set `rejectUnauthorized=false`.
- Non-TLS is accepted only for the isolated local test database when `BANKINEWS_DB_ENV=test`, host is loopback, database is `bankinews_test`, port is `3307`, and `DB_TEST_INSTANCE_ID=bankinews-local-test-v1`. This marker is an isolation check, not a production credential.
- Do not include CA private keys or database credentials in the repository. The CA certificate is public trust material, but should still be provisioned through the deployment’s approved configuration mechanism.
- FTP-over-TLS uses Node’s default certificate verification. The FTP server must present a certificate trusted by the runtime; upload/delete failures return sanitized messages.

## Scopes

The selectable scopes are `sources:read`, `articles:read`, `articles:create`, `articles:edit`, `articles:publish`, `newsroom:read`, `newsroom:process`, `exchange_rates:read`, `exchange_rates:manage`, `newsletters:read`, `newsletters:draft`, `newsletters:send`, `sources:manage`, `subscribers:manage`, and `settings:manage`.

Default grants are source/article/newsroom/rates/newsletter read, draft, and processing scopes. `articles:publish`, `newsletters:send`, `sources:manage`, `subscribers:manage`, and `settings:manage` are not granted by default. `newsroom:read` and `newsletters:read` remain separate optional capabilities in addition to the 13 requested operational scopes. Adding a scope to the catalog does not itself provide an API endpoint or enable it for an account.

The three new scopes are reserved for bounded service routes. Source management must not elevate trust, alter verified identity without administrator approval, or permanently delete records. Subscriber workflows must preserve consent, unsubscribe, and suppression; bulk export and destructive actions require a separate administrator approval path. Settings management must be limited to an allowlist of operational schedule/processing keys and administrator-defined bounds; authentication, security, administrator identities, credentials, database, SMTP, and billing settings are out of scope. These endpoints are not production-enabled by this scope-catalog change.

## Operational capability and endpoint gap register

| Capability | Existing service API | Remaining endpoint / governance work |
| --- | --- | --- |
| Read approved sources and article content | `GET /sources`, `GET /articles`, `GET /articles/[id]` | Existing endpoints use independent read scopes and exclude subscriber PII. |
| Draft creation/edit, newsroom processing/evidence | Existing article-draft, newsroom, story routes | Existing worker intentionally excludes publishing/social job types. |
| Exchange-rate read/manage | Existing exchange-rate routes | Review observation provenance, category separation, and stale/conflict response semantics before granting operationally. |
| Newsletter draft/status | Existing newsletter-drafts and article/status read routes | No sending service endpoint yet. |
| Publish articles | `POST /articles/[id]/publish` | Website-only; requires current source verification, Arabic and English content with SEO fields, successful source/risk checks, and recorded administrator approval for non-low risk. No social provider is called. Requires `BANKINEWS_SERVICE_ARTICLE_PUBLISH_ENABLED=true`; absent/false returns 503. Scope alone is insufficient. |
| Send newsletters | `POST /newsletters/[id]/send` | Requires an administrator-approved campaign, rechecks current eligible recipients and the configured audience cap, respects consent/language/suppression through the existing sender, and sends at most 25 deliveries per request (default 10). Requires the separate `BANKINEWS_SERVICE_NEWSLETTER_SEND_ENABLED=true`; absent/false returns 503. Scope alone is insufficient. |
| Manage sources | `GET/POST /sources`, `PATCH /sources/[id]` (`sources:manage`) | New sources/organizations are created disabled and unverified after HTTPS/public destination validation. Existing sources may have polling interval adjusted or be disabled. Service API cannot verify, elevate trust, change identity, re-enable, revoke, or delete sources; those remain administrator-only. |
| Manage subscribers | `GET /subscribers`, `POST /subscribers/preferences`, `POST /subscribers/unsubscribe` (`subscribers:manage`) | GET is aggregate-only. Preference changes require the existing signed preference token; unsubscribe requires the existing signed, email-bound unsubscribe token and writes a suppression/consent record. No list/PII read, implicit subscription, resubscribe, bulk export, suppression override, or delete. |
| Manage operational settings | `GET/PUT /settings` (`settings:manage`) | Allowlist is limited to newsroom schedule and `maxStoriesPerRun` (1–8), and newsletter schedule fields; newsletter timezone is held at `Asia/Dubai`. Rejects all unknown keys, automation/publishing toggles, credentials, auth/security, administrator, DB, SMTP, and billing settings. Changes are audited and use idempotency. |

The existing administrator-only UI/routes for subscriber exports, source verification/trust decisions, settings outside the allowlist, newsletter approval, and social distribution remain unavailable to service accounts. Do not forward a machine token to those routes. The privileged scopes remain ungranted by default. The two environment kill switches are independent and are not set by this implementation; do not enable either in production without separate approval. No production service account or permission is activated by these source changes.

## OpenClaw/macOS client

After a super-admin creates a token, add it manually using **Keychain Access** as a generic password:

- Service: `com.bankinews.hunger`
- Account: `service-token`
- Password: the one-time token shown by the admin page

Do not put the token in shell history, source files, `.env`, Git, prompts, or chat. The reusable client reads the Keychain item via macOS `security find-generic-password`; it never prints the token.

Set only the non-secret API origin, for example:

```sh
export BANKINEWS_API_BASE_URL=https://www.bankinews.com
node scripts/bankinews-client.mjs health
node scripts/bankinews-client.mjs sources
```

The client also exports `bankinewsRequest()` for trusted local integration code. POST requests use a stable `Idempotency-Key` for retries; the API stores the key hash, request hash, and response for seven days. A request still marked `processing` returns `409` rather than being repeated. GET, PUT, and DELETE may be retried; POST is retried only through the idempotency facility. Redirects are rejected.

## Local checks

```sh
npx tsx --test src/lib/auth/service-account.test.ts
npx tsx --test src/lib/auth/service-operations-policy.test.ts
npx tsc --noEmit
npx eslint src/lib/auth/service-account.ts src/lib/auth/service-account-crypto.ts src/lib/auth/service-account-permissions.ts src/lib/auth/service-account-policy.ts src/lib/auth/service-account.test.ts src/app/api/admin/service-accounts src/app/api/service/v1 src/components/admin/service-accounts-manager.tsx scripts/bankinews-client.mjs
```

The migration is `sql/031_banki_service_accounts.sql`. It must be reviewed and applied separately; this implementation does not execute it.
