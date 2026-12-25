import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { databaseTlsOptions } from "./tls-security.mjs";

const testCa = readFileSync(new URL("../../../scripts/fixtures/mysql-test-ca.pem", import.meta.url));

const testDb = {
  DB_HOST: "127.0.0.1",
  DB_PORT: "3307",
  DB_NAME: "bankinews_test",
  BANKINEWS_DB_ENV: "test",
  DB_TEST_INSTANCE_ID: "bankinews-local-test-v1",
  DB_SSL: "false",
};

describe("database TLS configuration and fingerprint verification", () => {
  it("allows non-TLS only for the marked isolated local test database", () => {
    assert.equal(databaseTlsOptions(testDb), undefined);
    assert.throws(() => databaseTlsOptions({ ...testDb, DB_TEST_INSTANCE_ID: "wrong" }), /isolated local test database/);
    assert.throws(() => databaseTlsOptions({ ...testDb, DB_HOST: "db.example.test" }), /isolated local test database/);
    assert.throws(() => databaseTlsOptions({ ...testDb, DB_NAME: "production" }), /isolated local test database/);
  });

  it("loads a trusted CA and requires certificate-chain plus hostname verification by default", () => {
    const options = databaseTlsOptions({
      DB_HOST: "db.example.test", DB_SSL: "true", DB_SSL_CA: "mysql-ca.pem",
    }, { readCa: () => testCa });
    assert.ok(options);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.verifyIdentity, true);
    assert.equal(options.minVersion, "TLSv1.2");
    assert.deepEqual(options.ca, testCa);
    assert.throws(() => databaseTlsOptions({ DB_HOST: "db.example.test", DB_SSL: "true" }), /exactly one/);
  });

  it("uses Vercel PEM config and creates a leaf-certificate pin callback", () => {
    const leafDer = Buffer.from("synthetic leaf DER");
    const pin = createHash("sha256").update(leafDer).digest("hex");
    const options = databaseTlsOptions({
      DB_HOST: "db.example.test",
      DB_SSL: "true",
      DB_SSL_CA_PEM: testCa.toString("utf8"),
      DB_SSL_VERIFY_MODE: "pin",
      DB_SSL_CERT_SHA256: pin,
    });
    assert.ok(options);
    assert.ok(options.checkServerIdentity);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.verifyIdentity, false);
    const verifyPin = options.checkServerIdentity;
    assert.equal(verifyPin("db.example.test", { raw: leafDer }), undefined);
    const mismatch = verifyPin("db.example.test", { raw: Buffer.from("other leaf") });
    assert.ok(mismatch instanceof Error);
    assert.match(mismatch.message, /pin mismatch/);
  });

  it("rejects malformed, missing, and conflicting pin/CA configuration", () => {
    assert.throws(() => databaseTlsOptions({
      DB_HOST: "db.example.test", DB_SSL: "true", DB_SSL_CA_PEM: testCa.toString("utf8"),
      DB_SSL_VERIFY_MODE: "pin", DB_SSL_CERT_SHA256: "bad",
    }), /invalid certificate pin/);
    assert.throws(() => databaseTlsOptions({
      DB_HOST: "db.example.test", DB_SSL: "true", DB_SSL_CA_PEM: testCa.toString("utf8"),
      DB_SSL_VERIFY_MODE: "pin",
    }), /DB_SSL_CERT_SHA256 is required/);
    assert.throws(() => databaseTlsOptions({
      DB_HOST: "db.example.test", DB_SSL: "true", DB_SSL_CA: "ca.pem", DB_SSL_CA_PEM: testCa.toString("utf8"),
    }), /exactly one/);
    assert.throws(() => databaseTlsOptions({
      DB_HOST: "db.example.test", DB_SSL: "true", DB_SSL_CA_PEM: testCa.toString("utf8"),
      DB_SSL_VERIFY_MODE: "hostname", DB_SSL_CERT_SHA256: "a".repeat(64),
    }), /must be unset/);
  });

  it("does not expose certificate details on CA read failure", () => {
    assert.throws(
      () => databaseTlsOptions({ DB_HOST: "db.example.test", DB_SSL: "true", DB_SSL_CA: "/secret/path" }, {
        readCa: () => { throw new Error("sensitive filesystem detail"); },
      }),
      (error: unknown) => error instanceof Error && error.message === "Database TLS CA certificate could not be loaded or validated.",
    );
  });
});
