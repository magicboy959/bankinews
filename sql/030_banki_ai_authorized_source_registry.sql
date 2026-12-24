-- Administrator-authorized Banki AI source registry.
-- Existing rows are deliberately disabled/unverified until an administrator reviews them.

CREATE TABLE IF NOT EXISTS ai_organizations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name_ar VARCHAR(200) NOT NULL,
  name_en VARCHAR(200) NOT NULL,
  category ENUM('regulator','bank','financial_institution','news','other') NOT NULL DEFAULT 'other',
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_organizations_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_ai_organizations_category (category),
  INDEX idx_ai_organizations_names (name_ar, name_en)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE ai_sources
  ADD COLUMN organization_id BIGINT UNSIGNED NULL AFTER id,
  MODIFY COLUMN url VARCHAR(1000) NOT NULL,
  ADD COLUMN platform ENUM('facebook','website','rss','other') NOT NULL DEFAULT 'other' AFTER url,
  ADD COLUMN platform_object_id VARCHAR(255) NULL AFTER platform,
  ADD COLUMN verification_status ENUM('unverified','verified','revoked') NOT NULL DEFAULT 'unverified' AFTER is_official,
  ADD COLUMN registered_by BIGINT UNSIGNED NULL AFTER verification_status,
  ADD COLUMN verified_by BIGINT UNSIGNED NULL AFTER registered_by,
  ADD COLUMN verified_at DATETIME NULL AFTER verified_by,
  ADD COLUMN last_checked_at DATETIME NULL AFTER verified_at,
  ADD COLUMN access_status ENUM('not_checked','ok','unauthorized','restricted','blocked','error') NOT NULL DEFAULT 'not_checked' AFTER last_checked_at,
  ADD CONSTRAINT fk_ai_sources_organization FOREIGN KEY (organization_id) REFERENCES ai_organizations(id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_ai_sources_registered_by FOREIGN KEY (registered_by) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_ai_sources_verified_by FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL,
  ADD INDEX idx_ai_sources_authorized_poll (verification_status, is_enabled, last_checked_at);

-- Do not infer administrator approval from legacy is_official/trust_level values.
UPDATE ai_sources
SET is_enabled = 0,
    verification_status = 'unverified',
    access_status = 'not_checked';

CREATE TABLE IF NOT EXISTS ai_source_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source_id BIGINT UNSIGNED NOT NULL,
  story_id BIGINT UNSIGNED NULL,
  provider_item_id VARCHAR(255) NULL,
  item_url VARCHAR(1000) NOT NULL,
  title VARCHAR(700) NOT NULL,
  content_excerpt TEXT NULL,
  content_hash CHAR(64) NOT NULL,
  published_at DATETIME NULL,
  retrieved_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  item_status ENUM('captured','story_created','duplicate','rejected') NOT NULL DEFAULT 'captured',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_source_items_source FOREIGN KEY (source_id) REFERENCES ai_sources(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ai_source_items_story FOREIGN KEY (story_id) REFERENCES ai_stories(id) ON DELETE SET NULL,
  UNIQUE KEY uq_ai_source_item_provider (source_id, provider_item_id),
  UNIQUE KEY uq_ai_source_item_hash (source_id, content_hash),
  INDEX idx_ai_source_items_source_published (source_id, published_at),
  INDEX idx_ai_source_items_story (story_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
