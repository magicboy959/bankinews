import { databaseTlsOptions as createDatabaseTlsOptions } from "../src/lib/db/tls-security.mjs";

export function databaseTlsOptions(env, envDirectory = process.cwd(), readCa) {
  return createDatabaseTlsOptions(env, { envDirectory, ...(readCa ? { readCa } : {}) });
}
