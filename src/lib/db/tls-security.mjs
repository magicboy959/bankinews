import { createHash, timingSafeEqual, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import path from "node:path";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const CERTIFICATE_PATTERN = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;

function parseCaBundle(value) {
  const pem = Buffer.isBuffer(value) ? value.toString("utf8") : String(value ?? "");
  const blocks = pem.match(CERTIFICATE_PATTERN) ?? [];
  const remainder = pem.replace(CERTIFICATE_PATTERN, "").trim();
  if (!blocks.length || remainder) throw new Error("invalid CA bundle");
  for (const block of blocks) {
    const certificate = new X509Certificate(block);
    if (!certificate.ca) throw new Error("certificate is not a CA");
  }
  return Buffer.from(pem);
}

function parseSha256Pins(value) {
  const entries = String(value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  if (entries.length < 1 || entries.length > 2) throw new Error("invalid certificate pin count");
  const pins = entries.map((entry) => {
    const normalized = entry.replaceAll(":", "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(normalized)) throw new Error("invalid certificate pin");
    return Buffer.from(normalized, "hex");
  });
  return pins;
}

/** @param {string} configuredPins */
export function createCertificatePinVerifier(configuredPins) {
  const expectedPins = parseSha256Pins(configuredPins);
  return (_hostname, certificate) => {
    if (!Buffer.isBuffer(certificate?.raw)) {
      return new Error("Database server certificate is unavailable for pin verification.");
    }
    const actual = createHash("sha256").update(certificate.raw).digest();
    const matches = expectedPins.some((expected) => timingSafeEqual(actual, expected));
    return matches ? undefined : new Error("Database server certificate SHA-256 pin mismatch.");
  };
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {{envDirectory?: string, readCa?: (filePath: string) => Uint8Array}} options
 * @returns {undefined | {ca: Buffer, rejectUnauthorized: true, minVersion: "TLSv1.2", verifyIdentity: boolean, checkServerIdentity?: (hostname: string, certificate: {raw?: Uint8Array}) => Error | undefined}}
 */
export function databaseTlsOptions(env, { envDirectory = process.cwd(), readCa = readFileSync } = {}) {
  const host = String(env.DB_HOST ?? "").trim();
  const port = Number(env.DB_PORT ?? 3306);
  const database = String(env.DB_NAME ?? "").trim();
  const enabled = String(env.DB_SSL ?? "false").trim().toLowerCase() === "true";
  if (!host || (isIP(host) === 0 && !/^[a-z0-9.-]+$/i.test(host))) {
    throw new Error("Database host configuration is invalid.");
  }

  if (!enabled) {
    const isolatedTest = env.BANKINEWS_DB_ENV === "test" && LOCAL_HOSTS.has(host)
      && database === "bankinews_test" && port === 3307
      && env.DB_TEST_INSTANCE_ID === "bankinews-local-test-v1";
    if (!isolatedTest) throw new Error("Non-TLS database access is restricted to the isolated local test database.");
    return undefined;
  }

  const caPath = String(env.DB_SSL_CA ?? "").trim();
  const caPem = String(env.DB_SSL_CA_PEM ?? "").replaceAll("\\n", "\n").trim();
  if (Boolean(caPath) === Boolean(caPem)) {
    throw new Error("Configure exactly one of DB_SSL_CA or DB_SSL_CA_PEM.");
  }
  let ca;
  try {
    ca = parseCaBundle(caPem || readCa(path.resolve(envDirectory, caPath)));
  } catch {
    throw new Error("Database TLS CA certificate could not be loaded or validated.");
  }

  const verifyMode = String(env.DB_SSL_VERIFY_MODE ?? "hostname").trim().toLowerCase();
  if (verifyMode !== "hostname" && verifyMode !== "pin") {
    throw new Error("DB_SSL_VERIFY_MODE must be hostname or pin.");
  }
  const configuredPins = String(env.DB_SSL_CERT_SHA256 ?? "").trim();
  if (verifyMode === "pin" && !configuredPins) {
    throw new Error("DB_SSL_CERT_SHA256 is required for pin verification.");
  }
  if (verifyMode === "hostname" && configuredPins) {
    throw new Error("DB_SSL_CERT_SHA256 must be unset when hostname verification is selected.");
  }

  const options = {
    ca,
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
    verifyIdentity: verifyMode === "hostname",
  };
  if (verifyMode === "pin") {
    options.checkServerIdentity = createCertificatePinVerifier(configuredPins);
  }
  return options;
}
