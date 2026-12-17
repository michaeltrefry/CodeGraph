-- A feature can be closed as no longer needed, with who closed it, when and why, and reopened (CG-184).
ALTER TABLE work_features ADD COLUMN IF NOT EXISTS closed_at DATETIME(6) NULL;
ALTER TABLE work_features ADD COLUMN IF NOT EXISTS closed_by VARCHAR(255) NULL;
ALTER TABLE work_features ADD COLUMN IF NOT EXISTS close_reason TEXT NULL;
