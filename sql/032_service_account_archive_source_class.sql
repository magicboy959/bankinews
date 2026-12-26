ALTER TABLE service_accounts
  ADD COLUMN is_archived TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active;

ALTER TABLE ai_sources
  ADD COLUMN source_class ENUM('official_primary','independent_news_media','discovery_aggregation')
    NOT NULL DEFAULT 'discovery_aggregation' AFTER source_type;

UPDATE service_accounts
SET is_active = 0, is_archived = 1, updated_at = NOW()
WHERE id = 2 AND name = 'Hunger Automation';

UPDATE ai_sources
SET source_class = 'discovery_aggregation', is_official = 0, is_enabled = 0
WHERE url LIKE 'https://news.google.com/rss/%';

UPDATE ai_sources
SET source_class = 'independent_news_media'
WHERE platform = 'rss' AND url NOT LIKE 'https://news.google.com/rss/%';
