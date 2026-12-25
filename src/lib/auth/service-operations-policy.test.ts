import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isServiceSideEffectEnabled, parseOperationalSettingUpdate, serviceNewsletterBatchSize } from "@/lib/auth/service-operations-policy";

describe("bounded service operations policy", () => {
  it("keeps publish and newsletter sending independently disabled by default", () => {
    assert.equal(isServiceSideEffectEnabled("article_publish", {}), false);
    assert.equal(isServiceSideEffectEnabled("newsletter_send", {}), false);
    assert.equal(isServiceSideEffectEnabled("article_publish", { BANKINEWS_SERVICE_ARTICLE_PUBLISH_ENABLED: "true" }), true);
    assert.equal(isServiceSideEffectEnabled("article_publish", { BANKINEWS_SERVICE_NEWSLETTER_SEND_ENABLED: "true" }), false);
    assert.equal(isServiceSideEffectEnabled("newsletter_send", { BANKINEWS_SERVICE_NEWSLETTER_SEND_ENABLED: "TRUE" }), true);
  });

  it("clamps the newsletter service batch size and rejects invalid values", () => {
    assert.equal(serviceNewsletterBatchSize({}), 10);
    assert.equal(serviceNewsletterBatchSize({ BANKINEWS_SERVICE_NEWSLETTER_BATCH_SIZE: "99" }), 25);
    assert.equal(serviceNewsletterBatchSize({ BANKINEWS_SERVICE_NEWSLETTER_BATCH_SIZE: "0" }), 10);
    assert.equal(serviceNewsletterBatchSize({ BANKINEWS_SERVICE_NEWSLETTER_BATCH_SIZE: "nope" }), 10);
  });

  it("allows only bounded processing settings and rejects security or automation keys", () => {
    assert.deepEqual(parseOperationalSettingUpdate("banki_ai", { maxStoriesPerRun: 8 }), { key: "banki_ai", value: { maxStoriesPerRun: 8 } });
    assert.equal(parseOperationalSettingUpdate("banki_ai", { maxStoriesPerRun: 9 }), null);
    assert.equal(parseOperationalSettingUpdate("banki_ai", { autoPublishEnabled: true }), null);
    assert.equal(parseOperationalSettingUpdate("newsletter", { dailyGenerationTime: "08:00", dailyDeliveryTime: "09:00" })?.key, "newsletter");
    assert.equal(parseOperationalSettingUpdate("newsletter", { automaticSending: true }), null);
    assert.equal(parseOperationalSettingUpdate("smtp", { password: "secret" }), null);
  });
});
