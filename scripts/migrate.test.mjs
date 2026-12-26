import assert from "node:assert/strict";
import test from "node:test";
import { analyzeHistoricalSchema, analyzeLegacyLedger, analyzeLegacyMigrationPreflight, buildMigrationPlan, mergeTlsEnvironment, parseArgs, validateDbConfig } from "./migrate.mjs";

const testEnv = {
  BANKINEWS_DB_ENV: "test",
  DB_HOST: "127.0.0.1",
  DB_PORT: "3307",
  DB_NAME: "bankinews_test",
  DB_USER: "bankinews_test",
  DB_PASSWORD: "synthetic-test-password",
  DB_TEST_INSTANCE_ID: "local-test-instance",
  DB_SSL: "false",
};

test("migration CLI requires explicit environment selection", () => {
  assert.throws(() => parseArgs([]), /explicit --db-env-file/);
  assert.deepEqual(parseArgs(["--db-env-file", ".env.test.local", "--test", "--dry-run"]), {
    envFile: ".env.test.local", testMode: true, command: "migrate", dryRun: true, help: false,
  });
});

test("migration TLS overrides may come from process env without overriding DB identity or credentials", () => {
  const fileEnv = { DB_HOST: "db.example.test", DB_NAME: "bankinews", DB_USER: "migration", DB_PASSWORD: "file-secret", DB_SSL: "false" };
  const merged = mergeTlsEnvironment(fileEnv, {
    DB_HOST: "other.example.test",
    DB_PASSWORD: "other-secret",
    DB_SSL: "true",
    DB_SSL_CA_PEM: "verified-ca-pem",
    DB_SSL_VERIFY_MODE: "pin",
    DB_SSL_CERT_SHA256: "a".repeat(64),
  });
  assert.equal(merged.DB_HOST, "db.example.test");
  assert.equal(merged.DB_PASSWORD, "file-secret");
  assert.equal(merged.DB_SSL, "true");
  assert.equal(merged.DB_SSL_CA_PEM, "verified-ca-pem");
  assert.equal(merged.DB_SSL_VERIFY_MODE, "pin");
});

test("test mode accepts only explicit loopback test identity and private environment file", () => {
  assert.equal(validateDbConfig(testEnv, { testMode: true, envFileMode: 0o600 }).database, "bankinews_test");
  assert.throws(() => validateDbConfig({ ...testEnv, DB_HOST: "db.example.invalid" }, { testMode: true, envFileMode: 0o600 }), /loopback/);
  assert.throws(() => validateDbConfig({ ...testEnv, DB_NAME: "bankinews" }, { testMode: true, envFileMode: 0o600 }), /requires DB_NAME/);
  assert.throws(() => validateDbConfig({ ...testEnv, DB_TEST_INSTANCE_ID: "" }, { testMode: true, envFileMode: 0o600 }), /DB_TEST_INSTANCE_ID/);
  assert.throws(() => validateDbConfig(testEnv, { testMode: true, envFileMode: 0o644 }), /owner-only/);
});

test("remote databases require verified TLS CA configuration", () => {
  const remote = { DB_HOST: "db.example.invalid", DB_PORT: "3306", DB_NAME: "bankinews", DB_USER: "migration", DB_PASSWORD: "dummy" };
  assert.throws(() => validateDbConfig(remote), /DB_SSL=true/);
  assert.equal(validateDbConfig({ ...remote, DB_SSL: "true", DB_SSL_CA: "/tmp/test-ca.pem" }).host, "db.example.invalid");
});

test("migration planning preserves order and detects checksum, state, gap, and unknown-entry inconsistencies", () => {
  const migrations = [
    { fileName: "001_initial.sql", checksum: "a" },
    { fileName: "002_newsroom.sql", checksum: "b" },
    { fileName: "003_accounts.sql", checksum: "c" },
  ];
  const fresh = buildMigrationPlan(migrations, []);
  assert.deepEqual(fresh.pending.map((m) => m.fileName), migrations.map((m) => m.fileName));
  assert.deepEqual(fresh.inconsistent, []);

  const mismatch = buildMigrationPlan(migrations, [
    { file_name: "001_initial.sql", checksum: "changed", state: "applied" },
  ]);
  assert.ok(mismatch.inconsistent.some((item) => item.includes("checksum mismatch")));

  const partial = buildMigrationPlan(migrations, [
    { file_name: "001_initial.sql", checksum: "a", state: "applied" },
    { file_name: "002_newsroom.sql", checksum: "b", state: "failed" },
  ]);
  assert.ok(partial.inconsistent.some((item) => item.includes("state=failed")));

  const gap = buildMigrationPlan(migrations, [
    { file_name: "001_initial.sql", checksum: "a", state: "applied" },
    { file_name: "003_accounts.sql", checksum: "c", state: "applied" },
  ]);
  assert.ok(gap.inconsistent.some((item) => item.includes("missing before a later")));

  const unknown = buildMigrationPlan(migrations, [
    { file_name: "099_unknown.sql", checksum: "x", state: "applied" },
  ]);
  assert.ok(unknown.inconsistent.some((item) => item.includes("no migration file")));
});

test("014 and 015 schema reconciliation requires exact definitions and identifies missing effects", () => {
  const featuredColumn = [{ columnName: "is_featured", columnType: "tinyint(1)", isNullable: "NO", columnDefault: "0" }];
  const featuredIndex = [
    { indexName: "idx_articles_featured_published", sequence: 1, columnName: "is_featured" },
    { indexName: "idx_articles_featured_published", sequence: 2, columnName: "published_at" },
  ];
  assert.deepEqual(analyzeHistoricalSchema("014_add_article_featured_flag.sql", featuredColumn, featuredIndex), {
    compatible: true, complete: true, missingColumns: [], missingIndex: false, problems: [],
  });
  const partial = analyzeHistoricalSchema("014_add_article_featured_flag.sql", featuredColumn, []);
  assert.equal(partial.compatible, true);
  assert.equal(partial.complete, false);
  assert.equal(partial.missingIndex, true);

  const sourceColumns = [
    { columnName: "source_verification_status", columnType: "enum('unverified','editorial_review','official')", isNullable: "NO", columnDefault: "unverified" },
  ];
  const legacy = analyzeHistoricalSchema("015_add_article_source_verification.sql", sourceColumns, []);
  assert.equal(legacy.compatible, true);
  assert.deepEqual(legacy.missingColumns, ["source_last_verified_at"]);
  assert.equal(legacy.missingIndex, true);

  const mismatch = analyzeHistoricalSchema("014_add_article_featured_flag.sql", [{ ...featuredColumn[0], columnType: "varchar(1)" }], []);
  assert.equal(mismatch.compatible, false);
  assert.match(mismatch.problems[0], /does not match/);
});

test("modified historical migration checksums remain a hard ledger inconsistency", () => {
  const result = buildMigrationPlan(
    [{ fileName: "014_add_article_featured_flag.sql", checksum: "original" }],
    [{ file_name: "014_add_article_featured_flag.sql", checksum: "modified", state: "applied" }],
  );
  assert.deepEqual(result.inconsistent, ["014_add_article_featured_flag.sql: checksum mismatch"]);
});

test("legacy filename-only ledger reports a known prefix without inventing checksums or allowing execution", () => {
  const migrations = [
    { fileName: "001_initial.sql", checksum: "a" },
    { fileName: "002_newsroom.sql", checksum: "b" },
    { fileName: "003_accounts.sql", checksum: "c" },
  ];
  const result = analyzeLegacyLedger(migrations, [
    { file_name: "001_initial.sql", applied_at: "2026-01-01 00:00:00" },
    { file_name: "002_newsroom.sql", applied_at: "2026-01-02 00:00:00" },
  ]);
  assert.deepEqual(result.applied, ["001_initial.sql", "002_newsroom.sql"]);
  assert.deepEqual(result.pending.map((item) => item.fileName), ["003_accounts.sql"]);
  assert.equal(result.checksumStatus, "unavailable");
  assert.equal(result.checksumsVerified, false);
  assert.deepEqual(result.inconsistent, []);
});

test("legacy filename-only ledger rejects gaps, unknown entries, duplicates, and missing timestamps", () => {
  const migrations = [
    { fileName: "001_initial.sql", checksum: "a" },
    { fileName: "002_newsroom.sql", checksum: "b" },
    { fileName: "003_accounts.sql", checksum: "c" },
  ];
  const result = analyzeLegacyLedger(migrations, [
    { file_name: "001_initial.sql", applied_at: "2026-01-01 00:00:00" },
    { file_name: "003_accounts.sql", applied_at: null },
    { file_name: "003_accounts.sql", applied_at: "2026-01-03 00:00:00" },
    { file_name: "099_unknown.sql", applied_at: "2026-01-04 00:00:00" },
  ]);
  assert.ok(result.inconsistent.some((item) => item.includes("gap in legacy migration prefix")));
  assert.ok(result.inconsistent.some((item) => item.includes("no migration file")));
  assert.ok(result.inconsistent.some((item) => item.includes("duplicate legacy ledger entry")));
  assert.ok(result.inconsistent.some((item) => item.includes("missing legacy applied timestamp")));
  assert.equal(result.checksumsVerified, false);
});

test("forward checksummed ledger continues a legacy prefix without inventing legacy checksums", () => {
  const migrations = [
    { fileName: "001_initial.sql", checksum: "a" },
    { fileName: "002_newsroom.sql", checksum: "b" },
    { fileName: "003_accounts.sql", checksum: "c" },
  ];
  const legacy = analyzeLegacyLedger(migrations, [
    { file_name: "001_initial.sql", applied_at: "2026-01-01 00:00:00" },
    { file_name: "002_newsroom.sql", applied_at: "2026-01-02 00:00:00" },
  ]);
  const plan = buildMigrationPlan(migrations, [], { legacyAppliedNames: legacy.applied });
  assert.equal(plan.appliedCount, 2);
  assert.deepEqual(plan.pending.map((item) => item.fileName), ["003_accounts.sql"]);
  assert.deepEqual(plan.inconsistent, []);
});

test("forward ledger validates new migration checksums, ordering, and duplicate legacy entries", () => {
  const migrations = [
    { fileName: "001_initial.sql", checksum: "a" },
    { fileName: "002_newsroom.sql", checksum: "b" },
    { fileName: "003_accounts.sql", checksum: "c" },
  ];
  const complete = buildMigrationPlan(migrations, [
    { file_name: "003_accounts.sql", checksum: "c", state: "applied" },
  ], { legacyAppliedNames: ["001_initial.sql", "002_newsroom.sql"] });
  assert.equal(complete.appliedCount, 3);
  assert.deepEqual(complete.pending, []);
  assert.deepEqual(complete.inconsistent, []);

  const gap = buildMigrationPlan(migrations, [
    { file_name: "003_accounts.sql", checksum: "c", state: "applied" },
  ], { legacyAppliedNames: ["001_initial.sql"] });
  assert.ok(gap.inconsistent.some((item) => item.includes("missing before a later recorded migration")));

  const duplicate = buildMigrationPlan(migrations, [
    { file_name: "002_newsroom.sql", checksum: "b", state: "applied" },
  ], { legacyAppliedNames: ["001_initial.sql", "002_newsroom.sql"] });
  assert.ok(duplicate.inconsistent.some((item) => item.includes("recorded in both legacy and forward ledgers")));

  const mismatch = buildMigrationPlan(migrations, [
    { file_name: "003_accounts.sql", checksum: "wrong", state: "applied" },
  ], { legacyAppliedNames: ["001_initial.sql", "002_newsroom.sql"] });
  assert.ok(mismatch.inconsistent.some((item) => item.includes("checksum mismatch")));

  const duplicateForward = buildMigrationPlan(migrations, [
    { file_name: "003_accounts.sql", checksum: "c", state: "applied" },
    { file_name: "003_accounts.sql", checksum: "c", state: "applied" },
  ], { legacyAppliedNames: ["001_initial.sql", "002_newsroom.sql"] });
  assert.ok(duplicateForward.inconsistent.some((item) => item.includes("duplicate forward ledger entry")));
});

test("legacy migration preflight only permits an explicitly mapped migration with no target tables present", () => {
  assert.deepEqual(analyzeLegacyMigrationPreflight("031_banki_service_accounts.sql", []), {
    safe: true, reason: null, present: [], presentColumns: [],
  });
  const partial = analyzeLegacyMigrationPreflight("031_banki_service_accounts.sql", ["service_accounts"]);
  assert.equal(partial.safe, false);
  assert.deepEqual(partial.present, ["service_accounts"]);
  assert.deepEqual(analyzeLegacyMigrationPreflight("032_service_account_archive_source_class.sql", [], []), {
    safe: true, reason: null, present: [], presentColumns: [],
  });
  const partialColumn = analyzeLegacyMigrationPreflight("032_service_account_archive_source_class.sql", [], ["ai_sources.source_class"]);
  assert.equal(partialColumn.safe, false);
  assert.deepEqual(partialColumn.presentColumns, ["ai_sources.source_class"]);
  assert.equal(analyzeLegacyMigrationPreflight("032_unknown.sql", []).safe, false);
});
