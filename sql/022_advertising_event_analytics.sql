CREATE TABLE IF NOT EXISTS advertisement_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  advertisement_id BIGINT UNSIGNED NOT NULL,
  event_type ENUM('impression','click') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_advertisement_events_ad FOREIGN KEY (advertisement_id) REFERENCES advertisements(id) ON DELETE CASCADE,
  INDEX idx_ad_events_ad_created_type (advertisement_id, created_at, event_type),
  INDEX idx_ad_events_created_type (created_at, event_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
