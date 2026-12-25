import assert from "node:assert/strict";
import test from "node:test";
import { isNewsletterDeliveryEnabled } from "./newsletter-delivery-policy";

test("newsletter delivery requires an explicit true deployment gate", () => {
  assert.equal(isNewsletterDeliveryEnabled(undefined), false);
  assert.equal(isNewsletterDeliveryEnabled(""), false);
  assert.equal(isNewsletterDeliveryEnabled("false"), false);
  assert.equal(isNewsletterDeliveryEnabled("1"), false);
  assert.equal(isNewsletterDeliveryEnabled("true"), true);
  assert.equal(isNewsletterDeliveryEnabled(" TRUE "), true);
});
