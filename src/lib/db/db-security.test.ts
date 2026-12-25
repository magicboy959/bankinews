import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { databaseTlsOptions } from "@/lib/db/pool";

const testDb = {
  DB_HOST: "127.0.0.1",
  DB_PORT: "3307",
  DB_NAME: "bankinews_test",
  BANKINEWS_DB_ENV: "test",
  DB_TEST_INSTANCE_ID: "bankinews-local-test-v1",
  DB_SSL: "false",
};

describe("database TLS configuration", () => {
  it("allows non-TLS only for the marked isolated local test database", () => {
    assert.equal(databaseTlsOptions(testDb), undefined);
    assert.throws(() => databaseTlsOptions({ ...testDb, DB_TEST_INSTANCE_ID: "wrong" }), /isolated local test database/);
    assert.throws(() => databaseTlsOptions({ ...testDb, DB_HOST: "db.example.test" }), /isolated local test database/);
    assert.throws(() => databaseTlsOptions({ ...testDb, DB_NAME: "production" }), /isolated local test database/);
  });

  it("requires and uses a trusted CA with certificate verification for TLS", () => {
    const ca = Buffer.from("synthetic-ca");
    const options = databaseTlsOptions({ DB_HOST: "db.example.test", DB_SSL: "true", DB_SSL_CA: "/synthetic/ca.pem" }, () => ca);
    assert.deepEqual(options, { ca, rejectUnauthorized: true });
    assert.throws(() => databaseTlsOptions({ DB_HOST: "db.example.test", DB_SSL: "true" }), /trusted DB_SSL_CA/);
    assert.throws(() => databaseTlsOptions({ DB_HOST: "db.example.test", DB_SSL: "false" }), /isolated local test database/);
  });

  it("does not expose certificate file details on read failure", () => {
    assert.throws(
      () => databaseTlsOptions({ DB_HOST: "db.example.test", DB_SSL: "true", DB_SSL_CA: "/secret/path" }, () => { throw new Error("sensitive filesystem detail"); }),
      (error: unknown) => error instanceof Error && error.message === "Database TLS CA certificate could not be loaded.",
    );
  });
});
