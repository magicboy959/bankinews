ALTER TABLE advertising_orders
  ADD COLUMN report_delivery_status ENUM('pending','sending','sent','failed') NOT NULL DEFAULT 'pending',
  ADD COLUMN report_sent_at DATETIME NULL,
  ADD COLUMN report_attempted_at DATETIME NULL,
  ADD COLUMN report_delivery_error VARCHAR(1000) NULL;

CREATE INDEX idx_advertising_report_delivery
  ON advertising_orders (report_delivery_status, report_attempted_at);
