CREATE TABLE IF NOT EXISTS advertising_orders (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  company_name VARCHAR(255) NOT NULL,
  company_type ENUM('bank','fintech','money_transfer','other') NOT NULL,
  contact_name VARCHAR(160) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(50) NOT NULL,
  campaign_name VARCHAR(255) NOT NULL,
  placement ENUM('homepage_banner','article_top','article_middle','article_sidebar','category_page','mobile_banner','newsletter_sponsor') NOT NULL,
  image_url VARCHAR(1000) NOT NULL,
  destination_url VARCHAR(1000) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  advertiser_note TEXT NULL,
  quote_amount DECIMAL(12,2) NULL,
  quote_currency CHAR(3) NOT NULL DEFAULT 'USD',
  invoice_reference VARCHAR(100) NULL,
  payment_reference VARCHAR(255) NULL,
  status ENUM('pending_review','awaiting_payment','paid','active','rejected','cancelled','completed') NOT NULL DEFAULT 'pending_review',
  advertisement_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  paid_at DATETIME NULL,
  UNIQUE KEY uq_advertising_orders_ad (advertisement_id),
  INDEX idx_advertising_orders_status_created (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE advertisements
  MODIFY COLUMN image_url VARCHAR(1000) NOT NULL,
  MODIFY COLUMN destination_url VARCHAR(1000) NOT NULL,
  ADD COLUMN order_id BIGINT UNSIGNED NULL,
  ADD UNIQUE KEY uq_advertisement_order (order_id),
  ADD INDEX idx_advertisements_serving (placement, status, start_date, end_date),
  ADD CONSTRAINT fk_advertisement_order FOREIGN KEY (order_id) REFERENCES advertising_orders(id) ON DELETE SET NULL;
