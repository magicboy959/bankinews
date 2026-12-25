import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";

type DatabaseSecurityConfig = Record<string, string | undefined>;

export function databaseTlsOptions(env: DatabaseSecurityConfig, readCa: (path: string) => Uint8Array = (filePath) => readFileSync(filePath)) {
  const host = String(env.DB_HOST ?? "").trim();
  const port = Number(env.DB_PORT ?? 3306);
  const database = String(env.DB_NAME ?? "").trim();
  const sslEnabled = String(env.DB_SSL ?? "false").toLowerCase() === "true";
  const local = ["localhost", "127.0.0.1", "::1"].includes(host);

  if (!host || isIP(host) === 0 && !/^[a-z0-9.-]+$/i.test(host)) {
    throw new Error("Database host configuration is invalid.");
  }
  if (sslEnabled) {
    const caPath = String(env.DB_SSL_CA ?? "").trim();
    if (!caPath) throw new Error("Database TLS requires a trusted DB_SSL_CA certificate file.");
    try {
      const ca = Buffer.from(readCa(caPath));
      if (!ca.length) throw new Error("empty CA");
      return { ca, rejectUnauthorized: true as const };
    } catch {
      throw new Error("Database TLS CA certificate could not be loaded.");
    }
  }

  const isolatedTest = env.BANKINEWS_DB_ENV === "test" && local && database === "bankinews_test"
    && port === 3307 && env.DB_TEST_INSTANCE_ID === "bankinews-local-test-v1";
  if (!isolatedTest) throw new Error("Non-TLS database access is restricted to the isolated local test database.");
  return undefined;
}

let pool: Pool | undefined;

function createPool(): Pool {
  if (!process.env.DB_HOST) {
    throw new Error("Database environment variables are not configured.");
  }

  const configuredConnectionLimit = Number(process.env.DB_CONNECTION_LIMIT ?? 4);
  const safeConnectionLimit = Number.isFinite(configuredConnectionLimit)
    ? Math.min(Math.max(1, configuredConnectionLimit), 4)
    : 4;

  const ssl = databaseTlsOptions(process.env);
  return mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: safeConnectionLimit,
    maxIdle: 1,
    idleTimeout: Number(process.env.DB_IDLE_TIMEOUT_MS ?? 30000),
    queueLimit: 0,
    connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT_MS ?? 10000),
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    ssl,
  });
}

export function getPool(): Pool {
  if (!pool) {
    pool = createPool();
  }
  return pool;
}

export async function withConnection<T>(handler: (conn: PoolConnection) => Promise<T>): Promise<T> {
  let conn: PoolConnection;
  try { conn = await getPool().getConnection(); } catch {
    throw new Error("Database connection failed; connection details were omitted.");
  }
  try {
    return await handler(conn);
  } finally {
    conn.release();
  }
}

export type DbRow = RowDataPacket;
