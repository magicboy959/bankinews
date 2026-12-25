import { readFile } from "node:fs/promises";
import path from "node:path";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export async function databaseTlsOptions(env, envDirectory = process.cwd(), readCa = readFile) {
  const host = String(env.DB_HOST ?? "").trim();
  const port = Number(env.DB_PORT ?? 3306);
  const database = String(env.DB_NAME ?? "").trim();
  const enabled = String(env.DB_SSL ?? "false").toLowerCase() === "true";
  if (!host) throw new Error("Database host configuration is missing.");

  if (enabled) {
    const caPath = String(env.DB_SSL_CA ?? "").trim();
    if (!caPath) throw new Error("Database TLS requires DB_SSL_CA.");
    try {
      const ca = await readCa(path.resolve(envDirectory, caPath));
      if (!ca.length) throw new Error("empty CA");
      return { ca, rejectUnauthorized: true };
    } catch {
      throw new Error("Database TLS CA certificate could not be loaded.");
    }
  }

  const isolatedTest = env.BANKINEWS_DB_ENV === "test" && LOCAL_HOSTS.has(host)
    && database === "bankinews_test" && port === 3307
    && env.DB_TEST_INSTANCE_ID === "bankinews-local-test-v1";
  if (!isolatedTest) throw new Error("Non-TLS database access is restricted to the isolated local test database.");
  return undefined;
}
