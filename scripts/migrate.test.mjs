import assert from "node:assert/strict";
import test from "node:test";
import { analyzeHistoricalSchema, buildMigrationPlan, parseArgs, validateDbConfig } from "./migrate.mjs";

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
