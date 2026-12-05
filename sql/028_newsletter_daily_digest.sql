-- Newsletter consent, preferences, content snapshots, and recipient-level delivery tracking.

ALTER TABLE newsletter_subscribers
  ADD COLUMN frequency ENUM('daily','weekly') NOT NULL DEFAULT 'daily' AFTER preferred_language,
  ADD COLUMN breaking_alerts_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER frequency,
  ADD COLUMN subscription_source VARCHAR(80) NOT NULL DEFAULT 'website' AFTER breaking_alerts_enabled,
  ADD COLUMN category_preferences JSON NULL AFTER subscription_source,
  ADD COLUMN confirmation_token_hash CHAR(64) NULL AFTER double_opt_in_token,
  ADD COLUMN confirmation_expires_at DATETIME NULL AFTER confirmation_token_hash,
  ADD COLUMN confirmation_sent_at DATETIME NULL AFTER confirmation_expires_at,
  ADD COLUMN confirmed_at DATETIME NULL AFTER consent_at,
  ADD COLUMN suppression_reason ENUM('bounce','complaint','admin') NULL AFTER unsubscribed_at,
  ADD INDEX idx_newsletter_status_frequency (status, frequency),
  ADD INDEX idx_newsletter_confirmation_expiry (confirmation_expires_at);

UPDATE newsletter_subscribers
SET confirmed_at = COALESCE(subscribed_at, created_at)
WHERE status = 'active' AND confirmed_at IS NULL;

CREATE TABLE IF NOT EXISTS newsletter_categories (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(120) NOT NULL UNIQUE,
  name_ar VARCHAR(200) NOT NULL,
  name_en VARCHAR(200) NOT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_newsletter_categories_active_sort (is_active, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO newsletter_categories (slug, name_ar, name_en, sort_order) VALUES
  ('banking-news', 'آخر الأخبار المصرفية الموثوقة', 'Verified Banking News', 10),
  ('sudanese-banks', 'أخبار البنوك السودانية والمؤسسات المالية', 'Sudanese Banks & Financial Institutions', 20),
  ('banking-products', 'المنتجات والخدمات المصرفية الجديدة', 'New Banking Products & Services', 30),
  ('digital-banking', 'تحديثات الخدمات المصرفية الرقمية وتطبيقات البنوك', 'Digital Banking & Banking Apps', 40),
  ('economic-analysis', 'التحليلات والتقارير الاقتصادية', 'Economic Analysis & Reports', 50),
  ('cybersecurity', 'تنبيهات الأمن السيبراني والاحتيال المالي', 'Cybersecurity & Financial Fraud Alerts', 60),
  ('financial-education', 'أدلة ومقالات توعوية لاتخاذ قرارات مالية أفضل', 'Financial Education & Guides', 70),
  ('transfers-markets', 'أخبار التحويلات المالية والأسواق العالمية', 'Money Transfers & Global Markets', 80),
  ('exchange-rates', 'أسعار العملات ومؤشرات الصرف', 'Exchange Rates & FX Indicators', 90),
  ('regulation', 'قرارات البنك المركزي والتشريعات المصرفية', 'Central Bank Decisions & Banking Regulation', 100)
ON DUPLICATE KEY UPDATE name_ar = VALUES(name_ar), name_en = VALUES(name_en);

INSERT INTO settings (setting_key, setting_value, updated_at)
VALUES ('newsletter', JSON_OBJECT(
  'timeZone', 'Africa/Khartoum',
  'dailySendTime', '07:00',
  'weeklyDay', 1,
  'weeklySendTime', '07:00',
  'automaticGeneration', false,
  'automaticSending', false,
  'maxRecipientsPerCampaign', 2000
), NOW())
ON DUPLICATE KEY UPDATE setting_key = VALUES(setting_key);

CREATE TABLE IF NOT EXISTS newsletter_subscriber_preferences (
  subscriber_id BIGINT UNSIGNED NOT NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (subscriber_id, category_id),
  CONSTRAINT fk_newsletter_preferences_subscriber FOREIGN KEY (subscriber_id) REFERENCES newsletter_subscribers(id) ON DELETE CASCADE,
  CONSTRAINT fk_newsletter_preferences_category FOREIGN KEY (category_id) REFERENCES newsletter_categories(id) ON DELETE CASCADE,
  INDEX idx_newsletter_preferences_category (category_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS newsletter_consents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  subscriber_id BIGINT UNSIGNED NOT NULL,
  event_type ENUM('requested','confirmed','preferences_updated','unsubscribed','resubscribed','suppressed') NOT NULL,
  source VARCHAR(80) NOT NULL,
  consent_text_version VARCHAR(40) NULL,
  ip_hash CHAR(64) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_newsletter_consents_subscriber FOREIGN KEY (subscriber_id) REFERENCES newsletter_subscribers(id) ON DELETE CASCADE,
  INDEX idx_newsletter_consents_subscriber_created (subscriber_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS newsletter_suppressions (
  email_normalized VARCHAR(255) PRIMARY KEY,
  reason ENUM('bounce','complaint','admin','unsubscribe') NOT NULL,
  source VARCHAR(80) NOT NULL DEFAULT 'internal',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_newsletter_suppressions_reason (reason, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE marketing_campaigns
  MODIFY COLUMN status ENUM('draft','generating','ready_for_review','approved','scheduled','sending','sent','partially_failed','failed','cancelled') NOT NULL DEFAULT 'draft',
  ADD COLUMN campaign_type ENUM('daily_digest','weekly_report','breaking_alert','financial_education','industry_brief','custom') NOT NULL DEFAULT 'custom' AFTER subject,
  ADD COLUMN language ENUM('ar','en') NOT NULL DEFAULT 'ar' AFTER campaign_type,
  ADD COLUMN preview_text VARCHAR(255) NULL AFTER subject,
  ADD COLUMN approved_by BIGINT UNSIGNED NULL AFTER created_by,
  ADD COLUMN approved_at DATETIME NULL AFTER approved_by,
  ADD COLUMN cancelled_at DATETIME NULL AFTER approved_at,
  ADD COLUMN idempotency_key CHAR(64) NULL AFTER cancelled_at,
  ADD CONSTRAINT fk_marketing_campaign_approver FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL,
  ADD UNIQUE KEY uq_marketing_campaign_idempotency (idempotency_key),
  ADD INDEX idx_marketing_campaign_type_language (campaign_type, language, status);

CREATE TABLE IF NOT EXISTS newsletter_campaign_articles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  campaign_id BIGINT UNSIGNED NOT NULL,
  article_id BIGINT UNSIGNED NULL,
  article_locale ENUM('ar','en') NOT NULL,
  category_id BIGINT UNSIGNED NULL,
  headline_snapshot VARCHAR(255) NOT NULL,
  summary_snapshot VARCHAR(1200) NOT NULL,
  article_url_snapshot VARCHAR(700) NOT NULL,
  published_at_snapshot DATETIME NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_newsletter_campaign_articles_campaign FOREIGN KEY (campaign_id) REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  CONSTRAINT fk_newsletter_campaign_articles_article FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE SET NULL,
  CONSTRAINT fk_newsletter_campaign_articles_category FOREIGN KEY (category_id) REFERENCES newsletter_categories(id) ON DELETE SET NULL,
  UNIQUE KEY uq_newsletter_campaign_article_locale (campaign_id, article_id, article_locale),
  INDEX idx_newsletter_campaign_articles_order (campaign_id, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS newsletter_deliveries (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  campaign_id BIGINT UNSIGNED NOT NULL,
  subscriber_id BIGINT UNSIGNED NOT NULL,
  email_snapshot VARCHAR(255) NOT NULL,
  status ENUM('queued','sending','accepted','delivered','bounced','complained','failed','suppressed') NOT NULL DEFAULT 'queued',
  attempt_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  provider VARCHAR(80) NULL,
  provider_message_id VARCHAR(255) NULL,
  error_message VARCHAR(500) NULL,
  accepted_at DATETIME NULL,
  delivered_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_newsletter_deliveries_campaign FOREIGN KEY (campaign_id) REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  CONSTRAINT fk_newsletter_deliveries_subscriber FOREIGN KEY (subscriber_id) REFERENCES newsletter_subscribers(id) ON DELETE RESTRICT,
  UNIQUE KEY uq_newsletter_delivery_campaign_subscriber (campaign_id, subscriber_id),
  INDEX idx_newsletter_deliveries_status (status, updated_at),
  INDEX idx_newsletter_deliveries_subscriber (subscriber_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS newsletter_provider_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider VARCHAR(80) NOT NULL,
  provider_event_id VARCHAR(255) NOT NULL,
  provider_message_id VARCHAR(255) NULL,
  event_type ENUM('accepted','delivered','bounce','complaint','click','open','unsubscribe','unknown') NOT NULL,
  email_normalized VARCHAR(255) NULL,
  payload JSON NULL,
  processed_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_newsletter_provider_event (provider, provider_event_id),
  INDEX idx_newsletter_provider_message (provider, provider_message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS newsletter_templates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  template_key VARCHAR(120) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  language ENUM('ar','en') NOT NULL,
  html_content MEDIUMTEXT NOT NULL,
  text_content MEDIUMTEXT NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_newsletter_templates_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS newsletter_request_limits (
  request_key CHAR(64) PRIMARY KEY,
  window_started_at DATETIME NOT NULL,
  request_count SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_newsletter_request_limits_window (window_started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
