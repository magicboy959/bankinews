USE bankinews_test;
CREATE TABLE bankinews_test_instance_identity (
  singleton TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  instance_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  CONSTRAINT chk_bankinews_test_instance_singleton CHECK (singleton = 1)
) ENGINE=InnoDB;
INSERT INTO bankinews_test_instance_identity (singleton, instance_id)
VALUES (1, 'bankinews-local-test-v1');
