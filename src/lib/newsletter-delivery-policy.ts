export function isNewsletterDeliveryEnabled(value: unknown = process.env.BANKINEWS_NEWSLETTER_DELIVERY_ENABLED) {
  return typeof value === "string" && value.trim().toLowerCase() === "true";
}
