ALTER TABLE job_translations
  ADD COLUMN organization VARCHAR(255) NULL,
  ADD COLUMN location VARCHAR(180) NULL,
  ADD COLUMN employment_type VARCHAR(120) NULL;

UPDATE job_translations jt
INNER JOIN jobs j ON j.id = jt.job_id
SET jt.organization = j.organization,
    jt.location = j.location,
    jt.employment_type = j.employment_type;

ALTER TABLE job_translations
  MODIFY COLUMN organization VARCHAR(255) NOT NULL,
  MODIFY COLUMN location VARCHAR(180) NOT NULL,
  MODIFY COLUMN employment_type VARCHAR(120) NOT NULL;
