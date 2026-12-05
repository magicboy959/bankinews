-- BANKI AI Newsroom (027)
-- Tables: ai_sources, ai_stories, ai_story_evidence, ai_research_reports,
--         ai_drafts, ai_risk_assessments, ai_approvals, ai_publish_logs,
--         ai_jobs (queue), ai_agent_runs, ai_usage_logs, ai_editorial_rules
-- Idempotent, matches existing conventions (utf8mb4, TIMESTAMP defaults, BIGINT UNSIGNED FKs).

CREATE TABLE IF NOT EXISTS ai_sources (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  url VARCHAR(500) NOT NULL,
  language ENUM('ar','en') NOT NULL DEFAULT 'ar',
  source_type ENUM('regulator','bank','financial_institution','media','rss','api','blog') NOT NULL DEFAULT 'media',
  category_slug VARCHAR(160) NULL,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  is_official TINYINT(1) NOT NULL DEFAULT 0,
  polling_interval_minutes INT UNSIGNED NOT NULL DEFAULT 60,
  trust_level ENUM('high','medium','low') NOT NULL DEFAULT 'medium',
  robots_allowed TINYINT(1) NOT NULL DEFAULT 1,
  last_polled_at DATETIME NULL,
  last_success_at DATETIME NULL,
  last_error VARCHAR(500) NULL,
  consecutive_failures INT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ai_sources_url (url(255)),
  INDEX idx_ai_sources_enabled_poll (is_enabled, polling_interval_minutes)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_stories (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source_id BIGINT UNSIGNED NOT NULL,
  external_url VARCHAR(700) NOT NULL,
  url_hash CHAR(64) NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NULL,
  language ENUM('ar','en') NOT NULL DEFAULT 'ar',
  published_at DATETIME NULL,
  discovered_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  relevance_score DECIMAL(5,2) NOT NULL DEFAULT 0,
  dedupe_state ENUM('new','duplicate','merged') NOT NULL DEFAULT 'new',
  duplicate_of_id BIGINT UNSIGNED NULL,
  story_state ENUM('discovered','researching','researched','drafting','drafted','risk_assessed','queued','published','rejected','archived') NOT NULL DEFAULT 'discovered',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_stories_source FOREIGN KEY (source_id) REFERENCES ai_sources(id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_stories_duplicate_of FOREIGN KEY (duplicate_of_id) REFERENCES ai_stories(id) ON DELETE SET NULL,
  UNIQUE KEY uq_ai_stories_url_hash (url_hash),
  INDEX idx_ai_stories_state (story_state, discovered_at),
  INDEX idx_ai_stories_dedupe (dedupe_state)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_story_evidence (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  story_id BIGINT UNSIGNED NOT NULL,
  source_url VARCHAR(700) NOT NULL,
  source_name VARCHAR(200) NOT NULL,
  claim TEXT NOT NULL,
  evidence_type ENUM('confirmed','allegation','rumor','conflict','corroboration') NOT NULL DEFAULT 'confirmed',
  extracted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_story_evidence_story FOREIGN KEY (story_id) REFERENCES ai_stories(id) ON DELETE CASCADE,
  INDEX idx_ai_story_evidence_story (story_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_research_reports (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  story_id BIGINT UNSIGNED NOT NULL,
  confidence ENUM('high','medium','low') NOT NULL DEFAULT 'low',
  verdict TEXT NOT NULL,
  conflicts JSON NULL,
  numbers_validated JSON NULL,
  dates_validated JSON NULL,
  model VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_research_story FOREIGN KEY (story_id) REFERENCES ai_stories(id) ON DELETE CASCADE,
  INDEX idx_ai_research_story (story_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_drafts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  story_id BIGINT UNSIGNED NOT NULL,
  article_id BIGINT UNSIGNED NULL,
  locale ENUM('ar','en') NOT NULL,
  version_no INT UNSIGNED NOT NULL DEFAULT 1,
  headline VARCHAR(255) NOT NULL,
  summary VARCHAR(1000) NOT NULL,
  content_html LONGTEXT NOT NULL,
  seo_title VARCHAR(255) NULL,
  seo_description VARCHAR(320) NULL,
  tags JSON NULL,
  category_slug VARCHAR(160) NULL,
  model VARCHAR(120) NULL,
  is_current TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_drafts_story FOREIGN KEY (story_id) REFERENCES ai_stories(id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_drafts_article FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE SET NULL,
  INDEX idx_ai_drafts_story_locale (story_id, locale, version_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_risk_assessments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  story_id BIGINT UNSIGNED NOT NULL,
  draft_id BIGINT UNSIGNED NULL,
  risk_level ENUM('low','medium','high','blocked') NOT NULL,
  reasons JSON NOT NULL,
  source_checks_passed TINYINT(1) NOT NULL DEFAULT 0,
  verification_passed TINYINT(1) NOT NULL DEFAULT 0,
  evaluated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_risk_story FOREIGN KEY (story_id) REFERENCES ai_stories(id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_risk_draft FOREIGN KEY (draft_id) REFERENCES ai_drafts(id) ON DELETE SET NULL,
  INDEX idx_ai_risk_story (story_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_approvals (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  story_id BIGINT UNSIGNED NOT NULL,
  draft_id BIGINT UNSIGNED NOT NULL,
  version_no INT UNSIGNED NOT NULL DEFAULT 1,
  decision ENUM('approved','rejected','requested_changes') NOT NULL,
  decided_by BIGINT UNSIGNED NOT NULL,
  decided_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  note VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_approvals_story FOREIGN KEY (story_id) REFERENCES ai_stories(id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_approvals_draft FOREIGN KEY (draft_id) REFERENCES ai_drafts(id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_approvals_user FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE RESTRICT,
  INDEX idx_ai_approvals_story (story_id, decided_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_publish_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  story_id BIGINT UNSIGNED NULL,
  article_id BIGINT UNSIGNED NULL,
  channel ENUM('website','facebook','instagram') NOT NULL,
  idempotency_key VARCHAR(190) NOT NULL,
  status ENUM('pending','published','failed','skipped') NOT NULL DEFAULT 'pending',
  external_id VARCHAR(500) NULL,
  external_url VARCHAR(1000) NULL,
  error_message VARCHAR(1000) NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  published_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ai_publish_idempotency (idempotency_key),
  INDEX idx_ai_publish_story (story_id),
  INDEX idx_ai_publish_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_jobs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_type ENUM('discover','research','draft','translate','risk','publish','social','analytics') NOT NULL,
  story_id BIGINT UNSIGNED NULL,
  payload JSON NULL,
  priority INT NOT NULL DEFAULT 100,
  status ENUM('pending','processing','done','failed','skipped') NOT NULL DEFAULT 'pending',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  max_attempts INT UNSIGNED NOT NULL DEFAULT 3,
  scheduled_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at DATETIME NULL,
  finished_at DATETIME NULL,
  error_message VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_jobs_story FOREIGN KEY (story_id) REFERENCES ai_stories(id) ON DELETE SET NULL,
  UNIQUE KEY uq_ai_jobs_active (job_type, story_id),
  INDEX idx_ai_jobs_pick (status, priority, scheduled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_agent_runs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_id BIGINT UNSIGNED NULL,
  story_id BIGINT UNSIGNED NULL,
  agent_name VARCHAR(80) NOT NULL,
  action VARCHAR(160) NOT NULL,
  model VARCHAR(120) NULL,
  status ENUM('running','succeeded','failed') NOT NULL,
  detail JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_agent_runs_job FOREIGN KEY (job_id) REFERENCES ai_jobs(id) ON DELETE SET NULL,
  INDEX idx_ai_agent_runs_story (story_id),
  INDEX idx_ai_agent_runs_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  agent_name VARCHAR(80) NOT NULL,
  task VARCHAR(160) NOT NULL,
  story_id BIGINT UNSIGNED NULL,
  model VARCHAR(120) NOT NULL,
  input_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  output_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  estimated_cost_usd DECIMAL(10,6) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ai_usage_created (created_at),
  INDEX idx_ai_usage_story (story_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_editorial_rules (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_key VARCHAR(120) NOT NULL UNIQUE,
  rule_value JSON NOT NULL,
  description VARCHAR(500) NULL,
  is_immutable TINYINT(1) NOT NULL DEFAULT 0,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_rules_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Seed settings (shadow mode on by default) + immutable safety rules.
INSERT INTO settings (setting_key, setting_value, updated_at)
VALUES (
  'banki_ai',
  JSON_OBJECT(
    'shadowMode', true,
    'autoPublishEnabled', false,
    'dailyBudgetUsd', 2.0,
    'monthlyBudgetUsd', 30.0,
    'perStoryCostLimitUsd', 0.4,
    'maxCallsPerStory', 12,
    'pauseWhenBudgetExceeded', true,
    'maxStoriesPerRun', 8,
    'discoveryModel', 'gpt-4o-mini',
    'researchModel', 'gpt-4o',
    'draftingModel', 'gpt-4o-mini',
    'translateModel', 'gpt-4o-mini',
    'schedules', JSON_OBJECT('discoveryCron', '*/30 * * * *', 'workerCron', '*/5 * * * *')
  ),
  NOW()
) ON DUPLICATE KEY UPDATE setting_value = setting_value;

INSERT INTO ai_editorial_rules (rule_key, rule_value, description, is_immutable) VALUES
  ('highRiskKeywords', JSON_ARRAY('insolvency','fraud','corruption','embezzlement','lawsuit','sanctions','bankruptcy','تزوير','احتيال','إفلاس','فضيحة','حرب','قتل'), 'Keywords that force HIGH risk', 1),
  ('blockedKeywords', JSON_ARRAY('casualty','death toll','massacre','إصابات','قتلى','مجزرة'), 'Keywords that force BLOCKED', 1),
  ('politicsConflictRegex', JSON_QUOTE('(?i)(war|conflict|army|rsf|saf|ceasefire|military|coup|politic)'), 'Political/conflict topic regex -> HIGH', 1),
  ('majorRegulationRegex', JSON_QUOTE('(?i)(licen[cs]e revoked|central bank directive|monetary policy change|seizure)'), 'Major regulatory change -> HIGH', 1),
  ('autoPublishMaxRisk', '"low"', 'Max risk level allowed for auto publishing (immutable)', 1)
ON DUPLICATE KEY UPDATE rule_value = rule_value;
