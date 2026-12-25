-- Dedicated, least-privilege machine identities for BankiNews integrations.
-- Store only a one-way digest of each high-entropy bearer-token secret.

CREATE TABLE IF NOT EXISTS service_accounts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  purpose VARCHAR(500) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_service_accounts_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_service_accounts_active (is_active, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS service_account_credentials (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  token_id CHAR(36) NOT NULL UNIQUE,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token_hint VARCHAR(32) NOT NULL,
  label VARCHAR(120) NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NULL,
  revoked_at DATETIME NULL,
  last_used_at DATETIME NULL,
  CONSTRAINT fk_service_credentials_account FOREIGN KEY (account_id) REFERENCES service_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_service_credentials_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_service_credentials_account_state (account_id, revoked_at, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS service_account_permissions (
  account_id BIGINT UNSIGNED NOT NULL,
  permission VARCHAR(80) NOT NULL,
  is_granted TINYINT(1) NOT NULL DEFAULT 0,
  updated_by BIGINT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, permission),
  CONSTRAINT fk_service_permissions_account FOREIGN KEY (account_id) REFERENCES service_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_service_permissions_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS service_account_request_nonces (
  credential_id BIGINT UNSIGNED NOT NULL,
  nonce_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (credential_id, nonce_hash),
  CONSTRAINT fk_service_nonces_credential FOREIGN KEY (credential_id) REFERENCES service_account_credentials(id) ON DELETE CASCADE,
  INDEX idx_service_nonces_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS service_account_rate_limits (
  rate_key CHAR(64) PRIMARY KEY,
  window_started_at DATETIME NOT NULL,
  request_count SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_service_rate_limit_window (window_started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS service_account_idempotency (
  account_id BIGINT UNSIGNED NOT NULL,
  key_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  endpoint VARCHAR(255) NOT NULL,
  request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state ENUM('processing','completed') NOT NULL DEFAULT 'processing',
  response_status SMALLINT UNSIGNED NULL,
  response_json MEDIUMTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  PRIMARY KEY (account_id, key_hash),
  CONSTRAINT fk_service_idempotency_account FOREIGN KEY (account_id) REFERENCES service_accounts(id) ON DELETE CASCADE,
  INDEX idx_service_idempotency_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS service_account_audit_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NULL,
  credential_id BIGINT UNSIGNED NULL,
  request_id CHAR(36) NOT NULL,
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(120) NULL,
  entity_id BIGINT UNSIGNED NULL,
  outcome ENUM('succeeded','denied','failed') NOT NULL,
  metadata JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_service_audit_account FOREIGN KEY (account_id) REFERENCES service_accounts(id) ON DELETE SET NULL,
  CONSTRAINT fk_service_audit_credential FOREIGN KEY (credential_id) REFERENCES service_account_credentials(id) ON DELETE SET NULL,
  INDEX idx_service_audit_account_time (account_id, created_at),
  INDEX idx_service_audit_entity (entity_type, entity_id),
  INDEX idx_service_audit_request (request_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
