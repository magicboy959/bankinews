import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { databaseTlsOptions } from "./db-connection-security.mjs";

const testCa = readFileSync(new URL("./fixtures/mysql-test-ca.pem", import.meta.url));
const isolated = {
  BANKINEWS_DB_ENV: "test",
  DB_HOST: "127.0.0.1",
  DB_PORT: "3307",
  DB_NAME: "bankinews_test",
  DB_TEST_INSTANCE_ID: "bankinews-local-test-v1",
  DB_SSL: "false",
};

test("non-TLS is accepted only for the explicitly marked isolated DB", () => {
  assert.equal(databaseTlsOptions(isolated), undefined);
  assert.throws(() => databaseTlsOptions({ ...isolated, DB_NAME: "production" }), /isolated local test database/);
  assert.throws(() => databaseTlsOptions({ ...isolated, DB_HOST: "db.example.invalid" }), /isolated local test database/);
  assert.throws(() => databaseTlsOptions({ ...isolated, DB_TEST_INSTANCE_ID: "wrong" }), /isolated local test database/);
});

test("hostname mode loads a local CA file and keeps chain plus hostname verification enabled", () => {
  const tls = databaseTlsOptions(
    { DB_HOST: "db.example.invalid", DB_SSL: "true", DB_SSL_CA: "mysql-ca.pem" },
    "/tmp/config",
    () => testCa,
  );
  assert.equal(tls.rejectUnauthorized, true);
  assert.equal(tls.verifyIdentity, true);
  assert.equal(tls.minVersion, "TLSv1.2");
  assert.deepEqual(tls.ca, testCa);
  assert.throws(() => databaseTlsOptions({ DB_HOST: "db.example.invalid", DB_SSL: "true" }), /exactly one/);
  assert.throws(() => databaseTlsOptions({ DB_HOST: "db.example.invalid", DB_SSL: "false" }), /isolated local test database/);
});

test("Vercel PEM config enables chain-verified leaf pinning before authentication", () => {
  const leafDer = Buffer.from("synthetic MySQL leaf DER certificate");
  const pin = createHash("sha256").update(leafDer).digest("hex");
  const tls = databaseTlsOptions({
    DB_HOST: "db.example.invalid",
    DB_SSL: "true",
    DB_SSL_CA_PEM: testCa.toString("utf8"),
    DB_SSL_VERIFY_MODE: "pin",
    DB_SSL_CERT_SHA256: pin,
  });
  assert.equal(tls.rejectUnauthorized, true);
  assert.equal(tls.verifyIdentity, false);
  assert.equal(tls.minVersion, "TLSv1.2");
  assert.deepEqual(tls.ca, Buffer.from(testCa.toString("utf8").trim()));
  assert.equal(tls.checkServerIdentity("db.example.invalid", { raw: leafDer }), undefined);
  assert.match(tls.checkServerIdentity("db.example.invalid", { raw: Buffer.from("different certificate") }).message, /pin mismatch/);
  assert.match(tls.checkServerIdentity("db.example.invalid", {}).message, /unavailable/);
});

test("pin parsing accepts one or two SHA-256 DER fingerprints and fails closed otherwise", () => {
  const leaf1 = Buffer.from("leaf one");
  const leaf2 = Buffer.from("leaf two");
  const pin1 = createHash("sha256").update(leaf1).digest("hex");
  const pin2 = createHash("sha256").update(leaf2).digest("hex").match(/../g).join(":").toUpperCase();
  const verifier = databaseTlsOptions({
    DB_HOST: "db.example.invalid",
    DB_SSL: "true",
    DB_SSL_CA_PEM: testCa.toString("utf8"),
    DB_SSL_VERIFY_MODE: "pin",
    DB_SSL_CERT_SHA256: `${pin1}, ${pin2}`,
  }).checkServerIdentity;
  assert.equal(verifier("db.example.invalid", { raw: leaf1 }), undefined);
  assert.equal(verifier("db.example.invalid", { raw: leaf2 }), undefined);
  assert.throws(() => databaseTlsOptions({
    DB_HOST: "db.example.invalid", DB_SSL: "true", DB_SSL_CA_PEM: testCa.toString("utf8"),
    DB_SSL_VERIFY_MODE: "pin", DB_SSL_CERT_SHA256: "not-a-sha256-pin",
  }), /invalid certificate pin/);
  assert.throws(() => databaseTlsOptions({
    DB_HOST: "db.example.invalid", DB_SSL: "true", DB_SSL_CA_PEM: testCa.toString("utf8"),
    DB_SSL_VERIFY_MODE: "pin", DB_SSL_CERT_SHA256: `${pin1},${pin2},${pin1}`,
  }), /invalid certificate pin count/);
});

test("conflicting, invalid, or unreadable CA configuration fails closed without path details", () => {
  assert.throws(() => databaseTlsOptions({
    DB_HOST: "db.example.invalid", DB_SSL: "true", DB_SSL_CA: "ca.pem", DB_SSL_CA_PEM: testCa.toString("utf8"),
  }), /exactly one/);
  assert.throws(() => databaseTlsOptions({
    DB_HOST: "db.example.invalid", DB_SSL: "true", DB_SSL_CA_PEM: "not a certificate",
  }), /CA certificate could not be loaded or validated/);
  assert.throws(() => databaseTlsOptions(
    { DB_HOST: "db.example.invalid", DB_SSL: "true", DB_SSL_CA: path.join("/private", "ca.pem") },
    "/tmp",
    () => { throw new Error("sensitive filesystem detail"); },
  ), (error) => error.message === "Database TLS CA certificate could not be loaded or validated.");
  assert.throws(() => databaseTlsOptions({
    DB_HOST: "db.example.invalid", DB_SSL: "true", DB_SSL_CA_PEM: testCa.toString("utf8"),
    DB_SSL_VERIFY_MODE: "pin",
  }), /DB_SSL_CERT_SHA256 is required/);
  assert.throws(() => databaseTlsOptions({
    DB_HOST: "db.example.invalid", DB_SSL: "true", DB_SSL_CA_PEM: testCa.toString("utf8"),
    DB_SSL_VERIFY_MODE: "hostname", DB_SSL_CERT_SHA256: "a".repeat(64),
  }), /must be unset/);
});
