-- Phase 11: 6-year Evidence Locker retention policy support (EPIC-043 / MASTER_PLAN Phase 11).
-- Default retentionDays = 2190 (6 years) matching HIPAA, CMMC, and SOC 2 evidence preservation requirements.

ALTER TABLE evidence_policies
  ADD COLUMN retentionDays INTEGER NOT NULL DEFAULT 2190;
