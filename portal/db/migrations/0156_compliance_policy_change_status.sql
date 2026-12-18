-- 0156_compliance_policy_change_status.sql — T-0999 Purview writes report their real outcome.
-- Forward-only: its number can never change once applied.
--
-- A Purview change (DLP, label, label publishing, sensitive information type, retention,
-- compliance-template deploy) is queued to a write worker. The history row is recorded
-- when the change is queued, so it starts `pending` and carries the job id; the job's
-- outcome then moves it to `applied`, `failed` or `dry_run` exactly once.
--
-- Rows written before this migration were recorded when the change was only queued and
-- no worker ever ran it, so they are marked `unverified`, never `applied`.
--
-- History stays append-only: the update trigger is replaced by one that lets a pending
-- row record its outcome (status, statusDetail, statusAt) and rejects every other change.

ALTER TABLE compliance_policy_changes
  ADD COLUMN status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (status IN ('pending', 'applied', 'failed', 'dry_run', 'unverified'));

ALTER TABLE compliance_policy_changes
  ADD COLUMN jobId TEXT;

ALTER TABLE compliance_policy_changes
  ADD COLUMN statusDetail TEXT;

ALTER TABLE compliance_policy_changes
  ADD COLUMN statusAt TEXT;

CREATE INDEX IF NOT EXISTS idx_compliance_policy_changes_job
  ON compliance_policy_changes (jobId);

DROP TRIGGER IF EXISTS compliance_policy_changes_no_update;

CREATE TRIGGER IF NOT EXISTS compliance_policy_changes_no_update
BEFORE UPDATE ON compliance_policy_changes
WHEN OLD.status <> 'pending'
  OR NEW.status = 'pending'
  OR NEW.id IS NOT OLD.id
  OR NEW.tenantId IS NOT OLD.tenantId
  OR NEW.area IS NOT OLD.area
  OR NEW.policyId IS NOT OLD.policyId
  OR NEW.at IS NOT OLD.at
  OR NEW."by" IS NOT OLD."by"
  OR NEW."before" IS NOT OLD."before"
  OR NEW."after" IS NOT OLD."after"
  OR NEW.createdAt IS NOT OLD.createdAt
  OR NEW.jobId IS NOT OLD.jobId
BEGIN
  SELECT RAISE(ABORT, 'compliance_policy_changes is append-only; only a pending change may record its outcome');
END;

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (156, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
