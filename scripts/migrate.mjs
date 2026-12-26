import fs from "node:fs/promises";
import mysql from "mysql2/promise";
import { createHash } from "node:crypto";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { databaseTlsOptions } from "./db-connection-security.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SQL_DIR = path.join(ROOT, "sql");
const LEDGER = "schema_migrations";
const FORWARD_LEDGER = "schema_migrations_v2";
const LOCK_NAME = "bankinews-schema-migration-v1";
const TEST_DB_NAME = "bankinews_test";
const TEST_DB_PORT = 3307;
const TEST_DB_USER = "bankinews_test";
const REQUIRED_LEDGER_COLUMNS = ["file_name", "checksum", "state", "started_at", "applied_at", "error_code"];
const LEGACY_LEDGER_COLUMNS = ["id", "file_name", "applied_at"];
const TLS_ENV_KEYS = ["DB_SSL", "DB_SSL_CA", "DB_SSL_CA_PEM", "DB_SSL_VERIFY_MODE", "DB_SSL_CERT_SHA256"];
const LEGACY_MIGRATION_PREFLIGHT_TABLES = {
  "031_banki_service_accounts.sql": [
    "service_accounts",
    "service_account_credentials",
    "service_account_permissions",
    "service_account_request_nonces",
    "service_account_rate_limits",
    "service_account_idempotency",
    "service_account_audit_events",
  ],
  "032_service_account_archive_source_class.sql": [],
};
const LEGACY_MIGRATION_PREFLIGHT_COLUMNS = {
  "032_service_account_archive_source_class.sql": [
    { table: "service_accounts", column: "is_archived" },
    { table: "ai_sources", column: "source_class" },
  ],
};
const HISTORICAL_SCHEMA_RECONCILIATION = {
  "014_add_article_featured_flag.sql": {
    checksum: "caae19d885488c95d3f579d8cef32612bf9c210e1e2110925a38e941b000ebe5",
    columns: [{ name: "is_featured", type: "tinyint(1)", nullable: "NO", defaultValue: "0" }],
    index: { name: "idx_articles_featured_published", columns: ["is_featured", "published_at"] },
  },
  "015_add_article_source_verification.sql": {
    checksum: "3bd0da11e6615d8ce7e2e1f6a9823d4da74b870a6defb5114ed63b090ba98919",
    columns: [
      { name: "source_verification_status", type: "enum('unverified','editorial_review','official')", nullable: "NO", defaultValue: "unverified" },
      { name: "source_last_verified_at", type: "date", nullable: "YES", defaultValue: null },
    ],
    index: { name: "idx_articles_source_verification", columns: ["source_verification_status", "source_last_verified_at"] },
  },
};

export function parseArgs(argv) {
  const args = { envFile: null, testMode: false, command: "migrate", dryRun: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--db-env-file") {
      args.envFile = argv[++i] ?? null;
    } else if (arg.startsWith("--db-env-file=")) {
      args.envFile = arg.slice("--db-env-file=".length);
    } else if (arg === "--test") {
      args.testMode = true;
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--status" || arg === "status") {
      args.command = "status";
    } else if (arg === "migrate") {
      args.command = "migrate";
    } else if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else {
      throw new Error(`Unknown migration option: ${arg}`);
    }
  }
  if (!args.help && !args.envFile) throw new Error("An explicit --db-env-file is required; implicit .env loading is disabled.");
  if (args.testMode && !args.envFile) throw new Error("Test mode requires an explicit test environment file.");
  if (args.command === "status" && args.dryRun) throw new Error("Use either --status or --dry-run, not both.");
  return args;
}

export function mergeTlsEnvironment(fileEnv, processEnv = process.env) {
  const merged = { ...fileEnv };
  for (const key of TLS_ENV_KEYS) {
    if (Object.hasOwn(processEnv, key)) merged[key] = processEnv[key];
  }
  return merged;
}

export function validateDbConfig(env, { testMode = false, envFileMode = 0o600 } = {}) {
  const host = String(env.DB_HOST ?? "").trim();
  const database = String(env.DB_NAME ?? "").trim();
  const user = String(env.DB_USER ?? "").trim();
  const port = Number(env.DB_PORT ?? 3306);
  const password = String(env.DB_PASSWORD ?? "");
  const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
  if (!host || !database || !user || !password || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Database configuration is incomplete or invalid.");
  }
  if (testMode) {
    if ((env.BANKINEWS_DB_ENV ?? "") !== "test") throw new Error("Test environment file must set BANKINEWS_DB_ENV=test.");
    if (!localHosts.has(host)) throw new Error("Test mode only accepts a loopback DB_HOST.");
    if (database !== TEST_DB_NAME || port !== TEST_DB_PORT || user !== TEST_DB_USER) {
      throw new Error("Test mode requires DB_NAME=bankinews_test, DB_PORT=3307, and DB_USER=bankinews_test.");
    }
    if (!String(env.DB_TEST_INSTANCE_ID ?? "").trim()) throw new Error("Test mode requires DB_TEST_INSTANCE_ID for database identity verification.");
    if ((env.DB_SSL ?? "false").toLowerCase() === "true") throw new Error("The localhost test database must use the dedicated loopback-only connection, not remote TLS configuration.");
    if ((envFileMode & 0o077) !== 0) throw new Error("Test environment file permissions must be owner-only (0600 or stricter).");
  } else if (!localHosts.has(host)) {
    const hasCaPath = Boolean(String(env.DB_SSL_CA ?? "").trim());
    const hasCaPem = Boolean(String(env.DB_SSL_CA_PEM ?? "").trim());
    if ((env.DB_SSL ?? "false").toLowerCase() !== "true" || hasCaPath === hasCaPem) {
      throw new Error("Remote database connections require DB_SSL=true and exactly one trusted DB_SSL_CA or DB_SSL_CA_PEM.");
    }
    const verifyMode = String(env.DB_SSL_VERIFY_MODE ?? "hostname").trim().toLowerCase();
    if (verifyMode !== "hostname" && verifyMode !== "pin") throw new Error("DB_SSL_VERIFY_MODE must be hostname or pin.");
    if (verifyMode === "pin" && !String(env.DB_SSL_CERT_SHA256 ?? "").trim()) throw new Error("DB_SSL_CERT_SHA256 is required for pin verification.");
    if (verifyMode === "hostname" && String(env.DB_SSL_CERT_SHA256 ?? "").trim()) throw new Error("DB_SSL_CERT_SHA256 must be unset when hostname verification is selected.");
  }
  return { host, database, user, port, password, testMode, dbTestInstanceId: env.DB_TEST_INSTANCE_ID ?? null };
}

export function buildMigrationPlan(migrations, ledgerRows, { legacyAppliedNames = [] } = {}) {
  const known = [...migrations].sort((a, b) => a.fileName.localeCompare(b.fileName));
  const byName = new Map(known.map((migration) => [migration.fileName, migration]));
  const applied = new Map(ledgerRows.map((row) => [String(row.file_name), row]));
  const legacyApplied = new Set(legacyAppliedNames);
  const unknown = [...applied.keys()].filter((name) => !byName.has(name));
  const inconsistent = [];
  const ledgerNameCounts = new Map();
  for (const row of ledgerRows) {
    const name = String(row.file_name ?? "");
    ledgerNameCounts.set(name, (ledgerNameCounts.get(name) ?? 0) + 1);
  }
  for (const [name, count] of ledgerNameCounts) {
    if (count > 1) inconsistent.push(`${name || "<empty>"}: duplicate forward ledger entry`);
  }
  for (const [name, row] of applied) {
    if (legacyApplied.has(name)) inconsistent.push(`${name}: recorded in both legacy and forward ledgers`);
    if (row.state !== "applied") inconsistent.push(`${name}: state=${row.state ?? "missing"}`);
    const migration = byName.get(name);
    if (migration && row.state === "applied" && row.checksum !== migration.checksum) inconsistent.push(`${name}: checksum mismatch`);
  }
  const combinedApplied = new Set([...legacyApplied, ...applied.keys()]);
  const appliedKnown = known.map((m) => m.fileName).filter((name) => combinedApplied.has(name));
  if (appliedKnown.length) {
    const lastApplied = Math.max(...appliedKnown.map((name) => known.findIndex((m) => m.fileName === name)));
    for (let i = 0; i <= lastApplied; i += 1) {
      const name = known[i].fileName;
      if (!combinedApplied.has(name)) inconsistent.push(`${name}: missing before a later recorded migration`);
    }
  }
  for (const name of unknown) inconsistent.push(`${name}: ledger entry has no migration file`);
  const pending = known.filter((m) => !combinedApplied.has(m.fileName));
  return { pending, inconsistent, unknown, appliedCount: appliedKnown.length };
}

export function analyzeLegacyLedger(migrations, legacyRows) {
  const known = [...migrations].sort((a, b) => a.fileName.localeCompare(b.fileName));
  const knownNames = new Set(known.map((migration) => migration.fileName));
  const names = legacyRows.map((row) => String(row.file_name ?? ""));
  const counts = new Map();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const applied = new Set(names);
  const inconsistent = [];
  for (const [name, count] of counts) {
    if (!name || !knownNames.has(name)) inconsistent.push(`${name || "<empty>"}: legacy ledger entry has no migration file`);
    if (count > 1) inconsistent.push(`${name}: duplicate legacy ledger entry`);
  }
  for (const row of legacyRows) {
    if (!row.applied_at) inconsistent.push(`${String(row.file_name ?? "<empty>")}: missing legacy applied timestamp`);
  }
  const appliedKnown = known.filter((migration) => applied.has(migration.fileName));
  for (let index = 0; index < appliedKnown.length; index += 1) {
    if (appliedKnown[index].fileName !== known[index]?.fileName) {
      inconsistent.push(`${appliedKnown[index].fileName}: gap in legacy migration prefix`);
    }
  }
  return {
    applied: appliedKnown.map((migration) => migration.fileName),
    appliedCount: appliedKnown.length,
    pending: known.filter((migration) => !applied.has(migration.fileName)),
    inconsistent,
    checksumStatus: "unavailable",
    checksumsVerified: false,
  };
}

export function analyzeLegacyMigrationPreflight(fileName, presentTables, presentColumns = []) {
  const expectedTables = LEGACY_MIGRATION_PREFLIGHT_TABLES[fileName];
  const expectedColumns = LEGACY_MIGRATION_PREFLIGHT_COLUMNS[fileName];
  if (!expectedTables && !expectedColumns) return { safe: false, reason: "no explicit legacy-ledger schema preflight exists" };
  const expected = new Set(expectedTables);
  const present = [...new Set(presentTables.map(String).filter((name) => expected.has(name)))].sort();
  const expectedColumnNames = new Set((expectedColumns ?? []).map(({ table, column }) => `${table}.${column}`));
  const presentColumnNames = [...new Set(presentColumns.map(String).filter((name) => expectedColumnNames.has(name)))].sort();
  if (present.length) return { safe: false, reason: "target tables already exist; partial application review required", present };
  if (presentColumnNames.length) return { safe: false, reason: "target columns already exist; partial application review required", presentColumns: presentColumnNames };
  return { safe: true, reason: null, present: [], presentColumns: [] };
}

export function analyzeHistoricalSchema(fileName, columnRows, indexRows) {
  const spec = HISTORICAL_SCHEMA_RECONCILIATION[fileName];
  if (!spec) throw new Error("No historical schema reconciliation is defined for this migration.");
  const columns = new Map(columnRows.map((row) => [String(row.columnName), row]));
  const problems = [];
  const missingColumns = [];
  for (const expected of spec.columns) {
    const actual = columns.get(expected.name);
    if (!actual) { missingColumns.push(expected.name); continue; }
    const type = String(actual.columnType ?? "").toLowerCase();
    const nullable = String(actual.isNullable ?? "").toUpperCase();
    const defaultValue = actual.columnDefault == null ? null : String(actual.columnDefault).toLowerCase();
    const expectedDefault = expected.defaultValue == null ? null : String(expected.defaultValue).toLowerCase();
    if (type !== expected.type || nullable !== expected.nullable || defaultValue !== expectedDefault) {
      problems.push(`${expected.name}: existing column definition does not match the historical migration.`);
    }
  }
  const groupedIndexes = new Map();
  for (const row of indexRows) {
    const name = String(row.indexName);
    const values = groupedIndexes.get(name) ?? [];
    values[Number(row.sequence) - 1] = String(row.columnName);
    groupedIndexes.set(name, values);
  }
  const actualIndex = groupedIndexes.get(spec.index.name)?.filter(Boolean) ?? null;
  if (actualIndex && (actualIndex.length !== spec.index.columns.length || actualIndex.some((column, i) => column !== spec.index.columns[i]))) {
    problems.push(`${spec.index.name}: existing index definition does not match the historical migration.`);
  }
  return {
    compatible: problems.length === 0,
    complete: problems.length === 0 && missingColumns.length === 0 && actualIndex !== null,
    missingColumns,
    missingIndex: actualIndex === null,
    problems,
  };
}

async function loadExplicitEnv(file) {
  const absolute = path.resolve(ROOT, file);
  const stat = await fs.stat(absolute);
  if (!stat.isFile()) throw new Error("The explicit environment path is not a regular file.");
  const parsed = mergeTlsEnvironment(parseEnv(await fs.readFile(absolute, "utf8")));
  return { absolute, env: parsed, mode: stat.mode & 0o777 };
}

async function getMigrationFiles() {
  const names = (await fs.readdir(SQL_DIR)).filter((name) => /^\d{3}_[a-z0-9_-]+\.sql$/i.test(name)).sort();
  return Promise.all(names.map(async (fileName) => {
    const sql = await fs.readFile(path.join(SQL_DIR, fileName), "utf8");
    return { fileName, sql, checksum: createHash("sha256").update(sql).digest("hex") };
  }));
}

async function verifyDatabaseIdentity(connection, config) {
  const [rows] = await connection.query("SELECT DATABASE() AS databaseName, @@hostname AS serverHost, @@port AS serverPort, VERSION() AS version");
  const identity = rows?.[0];
  if (!identity || identity.databaseName !== config.database) throw new Error("Connected database identity did not match the explicitly selected database.");
  if (config.testMode) {
    if (Number(identity.serverPort) !== 3306) throw new Error("Connected test server reported an unexpected MySQL service port.");
    let markerRows;
    try {
      [markerRows] = await connection.query("SELECT instance_id AS instanceId FROM bankinews_test_instance_identity LIMIT 2");
    } catch {
      throw new Error("Isolated test identity marker is missing; refusing database access.");
    }
    if (markerRows.length !== 1 || markerRows[0].instanceId !== config.dbTestInstanceId) {
      throw new Error("Isolated test identity marker did not match the test environment file.");
    }
  }
  return identity;
}

async function tableExists(connection, tableName) {
  const [rows] = await connection.query(
    "SELECT COUNT(*) AS found FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
    [tableName],
  );
  return Number(rows[0]?.found ?? 0) > 0;
}

async function ledgerColumns(connection, tableName) {
  const [rows] = await connection.query(
    "SELECT COLUMN_NAME AS columnName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
    [tableName],
  );
  return new Set(rows.map((row) => String(row.columnName)));
}

async function readLedger(connection, migrations) {
  const originalExists = await tableExists(connection, LEDGER);
  const forwardExists = await tableExists(connection, FORWARD_LEDGER);
  if (!originalExists) {
    if (forwardExists) throw new Error("Forward migration ledger exists without its original ledger; manual review required.");
    return { exists: false, rows: [], ledgerName: LEDGER };
  }
  const columns = await ledgerColumns(connection, LEDGER);
  const missing = REQUIRED_LEDGER_COLUMNS.filter((name) => !columns.has(name));
  if (missing.length) {
    const isKnownLegacyShape = columns.size === LEGACY_LEDGER_COLUMNS.length
      && LEGACY_LEDGER_COLUMNS.every((name) => columns.has(name));
    if (!isKnownLegacyShape) {
      throw new Error(`Migration ledger schema is legacy/incompatible; missing required columns: ${missing.join(", ")}. Manual review required.`);
    }
    const [legacyRows] = await connection.query(`SELECT file_name, applied_at FROM ${LEDGER} ORDER BY file_name`);
    const legacyStatus = analyzeLegacyLedger(migrations, legacyRows);
    let rows = [];
    if (forwardExists) {
      const forwardColumns = await ledgerColumns(connection, FORWARD_LEDGER);
      const forwardMissing = REQUIRED_LEDGER_COLUMNS.filter((name) => !forwardColumns.has(name));
      if (forwardMissing.length) throw new Error(`Forward migration ledger is incompatible; missing required columns: ${forwardMissing.join(", ")}.`);
      [rows] = await connection.query(`SELECT ${REQUIRED_LEDGER_COLUMNS.join(", ")} FROM ${FORWARD_LEDGER} ORDER BY file_name`);
    }
    const plan = buildMigrationPlan(migrations, rows, { legacyAppliedNames: legacyStatus.applied });
    return { exists: true, rows, legacy: true, legacyStatus, plan, ledgerName: FORWARD_LEDGER, forwardExists };
  }
  if (forwardExists) throw new Error("Both current and legacy-forward migration ledgers exist; manual review required.");
  const [rows] = await connection.query(`SELECT ${REQUIRED_LEDGER_COLUMNS.join(", ")} FROM ${LEDGER} ORDER BY file_name`);
  const plan = buildMigrationPlan(migrations, rows);
  if (plan.inconsistent.length) throw new Error(`Migration ledger inconsistency detected: ${plan.inconsistent.join("; ")}`);
  return { exists: true, rows };
}

function printLegacyStatus(migrations, status, forwardRows, { dryRun = false } = {}) {
  const plan = buildMigrationPlan(migrations, forwardRows, { legacyAppliedNames: status.applied });
  const inconsistent = [...status.inconsistent, ...plan.inconsistent];
  console.log(`Applied migrations: ${plan.appliedCount}/${migrations.length}`);
  console.log(`Legacy history: ${status.appliedCount} filename-only entries; historical checksums unavailable and unchanged.`);
  if (inconsistent.length) {
    console.log("Legacy migration inconsistencies:");
    for (const item of inconsistent) console.log(`  ${item}`);
  } else if (plan.pending.length === 0) {
    console.log("Pending migrations: none");
  } else {
    console.log(`Pending migrations${dryRun ? " (dry run)" : ""}:`);
    for (const migration of plan.pending) console.log(`  ${migration.fileName} sha256:${migration.checksum}`);
  }
  console.log("New migrations use the separate checksummed forward ledger; no legacy row is backfilled or rewritten.");
  return { ...plan, inconsistent };
}

async function createLedger(connection, tableName = LEDGER) {
  if (![LEDGER, FORWARD_LEDGER].includes(tableName)) throw new Error("Unrecognized migration ledger target.");
  await connection.query(`CREATE TABLE IF NOT EXISTS ${tableName} (
    file_name VARCHAR(255) NOT NULL PRIMARY KEY,
    checksum CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    state ENUM('applying','applied','failed') NOT NULL,
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    applied_at TIMESTAMP NULL,
    error_code VARCHAR(64) NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

function printPlan(migrations, ledgerRows, { dryRun = false, legacyAppliedNames = [] } = {}) {
  const plan = buildMigrationPlan(migrations, ledgerRows, { legacyAppliedNames });
  if (plan.inconsistent.length) throw new Error(`Migration ledger inconsistency detected: ${plan.inconsistent.join("; ")}`);
  console.log(`Applied migrations: ${plan.appliedCount}/${migrations.length}`);
  if (legacyAppliedNames.length) console.log(`Legacy history: ${legacyAppliedNames.length} filename-only entries; checksums unavailable and preserved.`);
  if (plan.pending.length === 0) console.log("Pending migrations: none");
  else {
    console.log(`Pending migrations${dryRun ? " (dry run)" : ""}:`);
    for (const migration of plan.pending) console.log(`  ${migration.fileName} sha256:${migration.checksum}`);
  }
  return plan;
}

async function connect(config, env, envFilePath) {
  const ssl = databaseTlsOptions(env, path.dirname(envFilePath));
  return mysql.createConnection({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    ssl,
    multipleStatements: true,
    connectTimeout: 5000,
  });
}

async function acquireLock(connection) {
  const [rows] = await connection.query("SELECT GET_LOCK(?, 0) AS acquired", [LOCK_NAME]);
  if (Number(rows?.[0]?.acquired) !== 1) throw new Error("Another migration runner holds the database lock; no migrations were applied.");
}

async function verifyLegacyMigrationPreflight(connection, migration) {
  const expectedTables = LEGACY_MIGRATION_PREFLIGHT_TABLES[migration.fileName];
  const expectedColumns = LEGACY_MIGRATION_PREFLIGHT_COLUMNS[migration.fileName] ?? [];
  if (!expectedTables) throw new Error(`No legacy-ledger schema preflight is defined for ${migration.fileName}; refusing execution.`);
  const tableRows = expectedTables.length
    ? (await connection.query(
      `SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${expectedTables.map(() => "?").join(",")})`,
      expectedTables,
    ))[0]
    : [];
  const columnRows = expectedColumns.length
    ? (await connection.query(
      `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND (${expectedColumns.map(() => "(TABLE_NAME = ? AND COLUMN_NAME = ?)").join(" OR ")})`,
      expectedColumns.flatMap(({ table, column }) => [table, column]),
    ))[0]
    : [];
  const result = analyzeLegacyMigrationPreflight(
    migration.fileName,
    tableRows.map((row) => row.tableName),
    columnRows.map((row) => `${row.tableName}.${row.columnName}`),
  );
  if (!result.safe) throw new Error(`Pending legacy migration ${migration.fileName} is unsafe: ${result.reason} (${result.present?.join(", ") || result.presentColumns?.join(", ") || "unknown"}).`);
}

async function applyMigrations(connection, migrations, ledgerRows, { ledgerName = LEDGER, legacyAppliedNames = [] } = {}) {
  if (![LEDGER, FORWARD_LEDGER].includes(ledgerName)) throw new Error("Unrecognized migration ledger target.");
  let plan = printPlan(migrations, ledgerRows, { legacyAppliedNames });
  for (const migration of plan.pending) {
    if (ledgerName === FORWARD_LEDGER) await verifyLegacyMigrationPreflight(connection, migration);
    await connection.execute(
      `INSERT INTO ${ledgerName} (file_name, checksum, state, started_at, applied_at, error_code) VALUES (?, ?, 'applying', NOW(), NULL, NULL)`,
      [migration.fileName, migration.checksum],
    );
    try {
      const historical = HISTORICAL_SCHEMA_RECONCILIATION[migration.fileName];
      if (historical) {
        if (migration.checksum !== historical.checksum) throw new Error("Historical migration checksum is not the committed original.");
        await reconcileHistoricalSchema(connection, migration.fileName);
      } else {
        await connection.query(migration.sql);
      }
      await connection.execute(`UPDATE ${ledgerName} SET state='applied', applied_at=NOW(), error_code=NULL WHERE file_name=?`, [migration.fileName]);
      console.log(`Applied: ${migration.fileName}`);
    } catch (error) {
      const code = String(error?.code ?? "MIGRATION_ERROR").slice(0, 64);
      try { await connection.execute(`UPDATE ${ledgerName} SET state='failed', error_code=? WHERE file_name=?`, [code, migration.fileName]); } catch {}
      throw new Error(`Migration failed for ${migration.fileName} (code ${code}); details omitted. Inspect the isolated database before retrying.`);
    }
    const [rows] = await connection.query(`SELECT ${REQUIRED_LEDGER_COLUMNS.join(", ")} FROM ${ledgerName} ORDER BY file_name`);
    plan = printPlan(migrations, rows, { legacyAppliedNames });
  }
  return plan;
}

async function readHistoricalSchema(connection, fileName) {
  const spec = HISTORICAL_SCHEMA_RECONCILIATION[fileName];
  const names = spec.columns.map((column) => column.name);
  const [columnRows] = await connection.query(
    `SELECT COLUMN_NAME AS columnName, COLUMN_TYPE AS columnType, IS_NULLABLE AS isNullable, COLUMN_DEFAULT AS columnDefault
     FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'articles'
       AND COLUMN_NAME IN (${names.map(() => "?").join(",")})`, names,
  );
  const [indexRows] = await connection.query(
    `SELECT INDEX_NAME AS indexName, SEQ_IN_INDEX AS sequence, COLUMN_NAME AS columnName
     FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'articles' AND INDEX_NAME = ?`, [spec.index.name],
  );
  return analyzeHistoricalSchema(fileName, columnRows, indexRows);
}

async function reconcileHistoricalSchema(connection, fileName) {
  let state = await readHistoricalSchema(connection, fileName);
  if (!state.compatible) throw new Error(state.problems.join("; "));
  if (fileName === "014_add_article_featured_flag.sql" && state.missingColumns.includes("is_featured")) {
    await connection.query("ALTER TABLE articles ADD COLUMN is_featured TINYINT(1) NOT NULL DEFAULT 0 AFTER is_breaking");
  }
  if (fileName === "015_add_article_source_verification.sql") {
    if (state.missingColumns.includes("source_verification_status")) {
      await connection.query("ALTER TABLE articles ADD COLUMN source_verification_status ENUM('unverified','editorial_review','official') NOT NULL DEFAULT 'unverified' AFTER source_attribution");
    }
    state = await readHistoricalSchema(connection, fileName);
    if (!state.compatible) throw new Error(state.problems.join("; "));
    if (state.missingColumns.includes("source_last_verified_at")) {
      await connection.query("ALTER TABLE articles ADD COLUMN source_last_verified_at DATE NULL AFTER source_verification_status");
    }
  }
  state = await readHistoricalSchema(connection, fileName);
  if (!state.compatible) throw new Error(state.problems.join("; "));
  if (state.missingIndex) {
    const spec = HISTORICAL_SCHEMA_RECONCILIATION[fileName];
    await connection.query(`ALTER TABLE articles ADD INDEX ${spec.index.name} (${spec.index.columns.join(", ")})`);
  }
  state = await readHistoricalSchema(connection, fileName);
  if (!state.compatible || !state.complete) throw new Error("Historical migration effects could not be fully verified after reconciliation.");
  console.log(`Schema-attested historical migration: ${fileName}`);
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log("Usage: node scripts/migrate.mjs --db-env-file <path> [--test] [--status | --dry-run | migrate]");
    return 0;
  }
  const { absolute: envFilePath, env, mode } = await loadExplicitEnv(args.envFile);
  const config = validateDbConfig(env, { testMode: args.testMode, envFileMode: mode });
  const migrations = await getMigrationFiles();
  let connection;
  try {
    connection = await connect(config, env, envFilePath);
  } catch {
    throw new Error("Database connection failed; connection details were omitted.");
  }
  try {
    const identity = await verifyDatabaseIdentity(connection, config);
    console.log(`Verified database: ${identity.databaseName}; server version ${identity.version}; testMode=${config.testMode}`);
    const ledger = await readLedger(connection, migrations);
    if (ledger.legacy) {
      let legacyPlan = printLegacyStatus(migrations, ledger.legacyStatus, ledger.rows, { dryRun: args.dryRun });
      if (legacyPlan.inconsistent.length) throw new Error("Legacy migration ledgers are inconsistent; manual schema and ledger review required.");
      if (args.command === "status" || args.dryRun || legacyPlan.pending.length === 0) return 0;
      await acquireLock(connection);
      const refreshed = await readLedger(connection, migrations);
      if (!refreshed.legacy || refreshed.legacyStatus.inconsistent.length) {
        throw new Error("Legacy ledger changed or became inconsistent before migration; no migration was applied.");
      }
      legacyPlan = printLegacyStatus(migrations, refreshed.legacyStatus, refreshed.rows);
      if (legacyPlan.inconsistent.length) throw new Error("Legacy migration ledgers are inconsistent; manual review required.");
      if (legacyPlan.pending.length === 0) return 0;
      for (const migration of legacyPlan.pending) await verifyLegacyMigrationPreflight(connection, migration);
      if (!refreshed.forwardExists) await createLedger(connection, FORWARD_LEDGER);
      const current = await readLedger(connection, migrations);
      if (!current.legacy || current.legacyStatus.inconsistent.length || current.plan.inconsistent.length) {
        throw new Error("Forward migration ledger failed validation; no migration was applied.");
      }
      await applyMigrations(connection, migrations, current.rows, {
        ledgerName: FORWARD_LEDGER,
        legacyAppliedNames: current.legacyStatus.applied,
      });
      return 0;
    }
    if (args.command === "status") {
      printPlan(migrations, ledger.rows);
      return 0;
    }
    if (args.dryRun) {
      printPlan(migrations, ledger.rows, { dryRun: true });
      return 0;
    }
    await acquireLock(connection);
    const refreshedLedger = await readLedger(connection, migrations);
    if (!refreshedLedger.exists) await createLedger(connection);
    const currentLedger = await readLedger(connection, migrations);
    await applyMigrations(connection, migrations, currentLedger.rows, { ledgerName: LEDGER });
    return 0;
  } finally {
    if (connection) {
      try { await connection.query("SELECT RELEASE_LOCK(?)", [LOCK_NAME]); } catch {}
      await connection.end();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Migration runner failed; details omitted.");
    process.exitCode = 1;
  });
}
