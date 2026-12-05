export const sellableAdPlacements = [
  "homepage_banner",
  "article_top",
  "article_sidebar",
  "category_page",
  "mobile_banner",
] as const;

export type SellableAdPlacement = (typeof sellableAdPlacements)[number];

export const supportedAdCurrencies = ["USD", "SDG", "AED", "EGP"] as const;
export type AdCurrency = (typeof supportedAdCurrencies)[number];

export const adPlacementLabels: Record<SellableAdPlacement, { en: string; ar: string }> = {
  homepage_banner: { en: "Homepage banner", ar: "بانر الصفحة الرئيسية" },
  article_top: { en: "Top of article", ar: "أعلى المقال" },
  article_sidebar: { en: "Article sidebar", ar: "الشريط الجانبي للمقال" },
  category_page: { en: "Category page", ar: "صفحة التصنيف" },
  mobile_banner: { en: "Mobile banner", ar: "بانر الهاتف" },
};

export const adPlacementKeys = Object.keys(adPlacementLabels) as SellableAdPlacement[];
