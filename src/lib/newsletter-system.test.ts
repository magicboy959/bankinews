import test from "node:test";
import assert from "node:assert/strict";
import { createNewsletterToken, hashNewsletterToken, matchesNewsletterTokenHash, verifyNewsletterToken } from "./newsletter-security";
import { parseNewsletterConfig } from "./newsletter-config";
import { nextZonedTime } from "./newsletter-schedule";
import { getNewsletterConfirmationMessage } from "./email/newsletter-confirmation";

test("newsletter confirmation tokens are signed, scoped, one-time hashable, and expire", (t) => {
  const previous = process.env.NEWSLETTER_TOKEN_SECRET;
  process.env.NEWSLETTER_TOKEN_SECRET = "newsletter-test-secret-with-at-least-32-chars";
  t.after(() => {
    if (previous === undefined) delete process.env.NEWSLETTER_TOKEN_SECRET;
    else process.env.NEWSLETTER_TOKEN_SECRET = previous;
  });

  const now = 1_800_000_000_000;
  const { token, expiresAt } = createNewsletterToken(42, "confirm", 3600, now);
  const tokenHash = hashNewsletterToken(token);
  assert.equal(verifyNewsletterToken(42, "confirm", token, now), true);
  assert.equal(verifyNewsletterToken(42, "preferences", token, now), false);
  assert.equal(verifyNewsletterToken(43, "confirm", token, now), false);
  assert.equal(verifyNewsletterToken(42, "confirm", `${token}x`, now), false);
  assert.equal(verifyNewsletterToken(42, "confirm", token, expiresAt.getTime()), false);
  assert.equal(matchesNewsletterTokenHash(token, tokenHash), true);
  assert.equal(matchesNewsletterTokenHash(token, `${tokenHash.slice(0, -1)}0`), false);
});

test("newsletter token generation fails closed without a strong server secret", (t) => {
  const previousTokenSecret = process.env.NEWSLETTER_TOKEN_SECRET;
  const previousAuthSecret = process.env.AUTH_SECRET;
  delete process.env.NEWSLETTER_TOKEN_SECRET;
  process.env.AUTH_SECRET = "short";
  t.after(() => {
    if (previousTokenSecret === undefined) delete process.env.NEWSLETTER_TOKEN_SECRET;
    else process.env.NEWSLETTER_TOKEN_SECRET = previousTokenSecret;
    if (previousAuthSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previousAuthSecret;
  });
  assert.throws(() => createNewsletterToken(1, "confirm"), /32-character/);
});

test("newsletter schedule parser validates values and reads automatic sending configuration", () => {
  const parsed = parseNewsletterConfig({ timeZone: "Asia/Dubai", dailyGenerationTime: "08:00", dailyDeliveryTime: "09:00", weeklyDay: 4, weeklyGenerationTime: "09:30", automaticGeneration: true, automaticSending: false, maxRecipientsPerCampaign: 500 });
  assert.equal(parsed.timeZone, "Asia/Dubai");
  assert.equal(parsed.dailyGenerationTime, "08:00");
  assert.equal(parsed.dailyDeliveryTime, "09:00");
  assert.equal(parsed.weeklyGenerationTime, "09:30");
  assert.equal(parsed.automaticGeneration, true);
  assert.equal(parsed.automaticSending, false);
  assert.equal(parsed.maxRecipientsPerCampaign, 500);
  const legacy = parseNewsletterConfig({ dailySendTime: "07:15", weeklySendTime: "06:45" });
  assert.equal(legacy.dailyGenerationTime, "07:15");
  assert.equal(legacy.dailyDeliveryTime, "09:00");
  assert.equal(legacy.weeklyGenerationTime, "06:45");
  const invalid = parseNewsletterConfig({ dailyGenerationTime: "25:90", dailyDeliveryTime: "noon", weeklyDay: 8, maxRecipientsPerCampaign: -1 });
  assert.equal(invalid.dailyGenerationTime, "08:00");
  assert.equal(invalid.dailyDeliveryTime, "09:00");
  assert.equal(invalid.weeklyDay, 1);
  assert.equal(invalid.maxRecipientsPerCampaign, 2000);
});

test("newsletter delivery time resolves to the configured timezone and rolls to the next day after its wall time", () => {
  const before = nextZonedTime("Asia/Dubai", "09:00", new Date("2026-12-24T04:59:00.000Z"));
  assert.equal(before.toISOString(), "2026-12-24T05:00:00.000Z");
  const after = nextZonedTime("Asia/Dubai", "09:00", new Date("2026-12-24T05:00:00.000Z"));
  assert.equal(after.toISOString(), "2026-12-25T05:00:00.000Z");
});

test("confirmation emails render explicit Arabic RTL and English LTR content", () => {
  const ar = getNewsletterConfirmationMessage("ar", "https://example.test/confirm");
  const en = getNewsletterConfirmationMessage("en", "https://example.test/confirm");
  assert.match(ar.html, /dir="rtl"/);
  assert.match(ar.text, /https:\/\/example\.test\/confirm/);
  assert.match(en.html, /dir="ltr"/);
  assert.match(en.text, /within 24 hours/);
});
