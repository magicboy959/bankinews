ALTER TABLE advertising_orders
  ADD COLUMN payment_instructions TEXT NULL,
  ADD COLUMN invoice_delivery_status ENUM('not_sent','sent','failed') NOT NULL DEFAULT 'not_sent',
  ADD COLUMN invoice_sent_at DATETIME NULL,
  ADD COLUMN invoice_delivery_error VARCHAR(1000) NULL,
  ADD COLUMN payment_notice_status ENUM('not_sent','sent','failed') NOT NULL DEFAULT 'not_sent',
  ADD COLUMN payment_notice_sent_at DATETIME NULL,
  ADD COLUMN payment_notice_error VARCHAR(1000) NULL;
