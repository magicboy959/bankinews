import assert from "node:assert/strict";
import test from "node:test";
import { databaseTlsOptions } from "./db-connection-security.mjs";

const isolated = {
  BANKINEWS_DB_ENV: "test",
  DB_HOST: "127.0.0.1",
  DB_PORT: "3307",
  DB_NAME: "bankinews_test",
  DB_TEST_INSTANCE_ID: "bankinews-local-test-v1",
  DB_SSL: "false",
};

test("seed/admin connection policy permits only the explicitly marked isolated DB without TLS", async () => {
  assert.equal(await databaseTlsOptions(isolated), undefined);
  await assert.rejects(databaseTlsOptions({ ...isolated, DB_NAME: "production" }), /isolated local test database/);
  await assert.rejects(databaseTlsOptions({ ...isolated, DB_HOST: "db.example.invalid" }), /isolated local test database/);
  await assert.rejects(databaseTlsOptions({ ...isolated, DB_TEST_INSTANCE_ID: "wrong" }), /isolated local test database/);
});

test("remote TLS requires a readable trusted CA and always verifies it", async () => {
  const tls = await databaseTlsOptions(
    { DB_HOST: "db.example.invalid", DB_SSL: "true", DB_SSL_CA: "/ca.pem" },
    "/tmp",
    async () => Buffer.from("synthetic ca"),
  );
  assert.equal(tls.rejectUnauthorized, true);
  assert.ok(Buffer.isBuffer(tls.ca));
  await assert.rejects(databaseTlsOptions({ DB_HOST: "db.example.invalid", DB_SSL: "true" }), /requires DB_SSL_CA/);
  await assert.rejects(databaseTlsOptions({ DB_HOST: "db.example.invalid", DB_SSL: "false" }), /isolated local test database/);
});
