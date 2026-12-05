ALTER TABLE ad_placement_rates
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (placement, currency);

INSERT IGNORE INTO ad_placement_rates
  (placement, price_per_day, currency, max_concurrent_campaigns, enabled)
SELECT base.placement, 0, currencies.currency, base.max_concurrent_campaigns, 1
FROM ad_placement_rates base
CROSS JOIN (
  SELECT 'SDG' AS currency
  UNION ALL SELECT 'AED'
  UNION ALL SELECT 'EGP'
) currencies
WHERE base.currency = 'USD'
  AND base.placement IN ('homepage_banner','article_top','article_sidebar','category_page','mobile_banner');

UPDATE ad_placement_rates
SET enabled = 1
WHERE placement IN ('homepage_banner','article_top','article_sidebar','category_page','mobile_banner')
  AND currency IN ('USD','SDG','AED','EGP');
