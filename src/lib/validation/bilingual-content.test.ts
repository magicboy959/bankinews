import test from "node:test";
import assert from "node:assert/strict";
import { bankSchema, jobSchema, productSchema } from "./schemas";

test("bank profiles accept independent Arabic and English descriptions", () => {
  const result = bankSchema.safeParse({
    slug: "example-bank",
    name: "بنك المثال",
    shortDescription: "يقدم البنك خدمات مصرفية للعملاء والشركات في السودان.",
    englishName: "Example Bank",
    englishShortDescription: "The bank provides banking services to consumers and businesses in Sudan.",
    officialWebsite: "https://example-bank.sd",
    showOnWebsite: true,
  });
  assert.equal(result.success, true);
});

test("product descriptions must have distinct Arabic and English content", () => {
  const sharedDescription = "This sample product description is long enough to satisfy validation.";
  const result = productSchema.safeParse({
    slug: "savings-product",
    bankId: 1,
    category: "savings",
    name: "حساب التوفير",
    description: sharedDescription,
    englishName: "Savings Account",
    englishDescription: sharedDescription,
    officialSourceUrl: "https://example-bank.sd/products/savings",
  });
  assert.equal(result.success, false);
});

test("jobs require separate Arabic and English listing details", () => {
  const sharedDescription = "This description is intentionally repeated in both language fields.";
  const result = jobSchema.safeParse({
    slug: "finance-officer",
    title: "مسؤول مالي",
    organization: "بنك المثال",
    location: "الخرطوم",
    employmentType: "دوام كامل",
    englishTitle: "Finance Officer",
    englishOrganization: "Example Bank",
    englishLocation: "Khartoum",
    englishEmploymentType: "Full time",
    applicationDeadline: "2027-01-31",
    description: sharedDescription,
    englishDescription: sharedDescription,
    officialApplicationUrl: "https://example-bank.sd/careers",
  });
  assert.equal(result.success, false);
});
