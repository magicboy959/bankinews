-- Seed user-requested RSS sources for the Banki AI newsroom.
-- Internal source types are media (publishers) and rss (aggregators).

INSERT INTO ai_sources
  (name, url, language, source_type, category_slug, is_enabled, is_official, polling_interval_minutes, trust_level)
VALUES
  ('Radio Dabanga', 'https://www.dabangasudan.org/en/feed', 'en', 'media', 'general', 1, 0, 60, 'medium'),
  ('Sudan Tribune', 'https://sudantribune.com/feed', 'en', 'media', 'general', 1, 0, 60, 'medium'),
  ('Sudanile', 'https://www.sudanile.com/feed', 'ar', 'media', 'general', 1, 0, 60, 'medium'),
  ('Google News - Sudan Banking', 'https://news.google.com/rss/search?q=Sudan+banking&hl=en&gl=US&ceid=US:en', 'en', 'rss', 'banking', 1, 0, 60, 'medium'),
  ('Google News - أخبار السودان', 'https://news.google.com/rss/search?q=السودان&hl=ar&gl=SD&ceid=SD:ar', 'ar', 'rss', 'general', 1, 0, 60, 'medium')
ON DUPLICATE KEY UPDATE
  name = VALUES(name),
  language = VALUES(language),
  source_type = VALUES(source_type),
  category_slug = VALUES(category_slug),
  is_enabled = VALUES(is_enabled),
  is_official = VALUES(is_official),
  polling_interval_minutes = VALUES(polling_interval_minutes),
  trust_level = VALUES(trust_level),
  consecutive_failures = 0,
  last_error = NULL;
