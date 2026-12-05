CREATE TABLE IF NOT EXISTS ad_placement_rates (
  placement ENUM('homepage_banner','article_top','article_middle','article_sidebar','category_page','mobile_banner','newsletter_sponsor') NOT NULL PRIMARY KEY,
  price_per_day DECIMAL(12,2) NOT NULL DEFAULT 0,
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  max_concurrent_campaigns SMALLINT UNSIGNED NOT NULL DEFAULT 3,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO ad_placement_rates (placement, price_per_day, currency, max_concurrent_campaigns, enabled) VALUES
  ('homepage_banner', 0, 'USD', 3, 0),
  ('article_top', 0, 'USD', 3, 0),
  ('article_middle', 0, 'USD', 3, 0),
  ('article_sidebar', 0, 'USD', 3, 0),
  ('category_page', 0, 'USD', 3, 0),
  ('mobile_banner', 0, 'USD', 3, 0),
  ('newsletter_sponsor', 0, 'USD', 3, 0);
