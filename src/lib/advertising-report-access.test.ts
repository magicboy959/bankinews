import test from "node:test";
import assert from "node:assert/strict";
import { buildAdvertisingReportToken, verifyAdvertisingReportToken } from "./advertising-report-access";

process.env.AUTH_SECRET = "unit-test-report-secret-long-enough-to-sign-links";

test("private advertiser report links verify their campaign and version", () => {
  const token = buildAdvertisingReportToken({ id: 41, endDate: "2027-01-31", reportAccessVersion: 3 });
  assert.deepEqual(verifyAdvertisingReportToken(token), { orderId: 41, version: 3, expiresAt: Math.floor(Date.parse("2028-01-31T23:59:59Z") / 1000) });
  assert.equal(verifyAdvertisingReportToken(token.replace("41.3.", "41.4.")), null);
});

test("private advertiser report links expire after their access period", () => {
  const token = buildAdvertisingReportToken({ id: 42, endDate: "2020-01-01", reportAccessVersion: 1 });
  assert.equal(verifyAdvertisingReportToken(token), null);
});
