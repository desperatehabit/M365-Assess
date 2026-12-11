-- 0151_compliance_model_decisions.sql — Compliance model decisions from 2026-12-11 (MASTER_PLAN Phase 3 closeout).
-- Forward-only: its number can never change once applied.
--
-- 1. First-class `inherited` control state metadata on framework_control_decisions:
--    provider (e.g. "Microsoft 365 FedRAMP High") and Customer Responsibility Matrix (CRM) reference.
-- 2. Full NIST SP 800-171A Rev. 2 objective-level CMMC Level 2 tracking (320 assessment objectives):
--    per-tenant, per-objective status, assessor notes, and evidence references.
-- 3. Operator-recorded policy approval metadata on policy_documents and policy_versions:
--    linked signed-approval Evidence Locker artifact, approval notes, and recording operator.

ALTER TABLE framework_control_decisions
  ADD COLUMN inheritedProvider TEXT;

ALTER TABLE framework_control_decisions
  ADD COLUMN crmReference TEXT;

CREATE TABLE IF NOT EXISTS ssp_objective_responses (
  tenantId    TEXT NOT NULL,
  objectiveId TEXT NOT NULL,
  practiceId  TEXT NOT NULL,
  status      TEXT NOT NULL,
  notes       TEXT NOT NULL DEFAULT '',
  evidence    TEXT NOT NULL DEFAULT '[]',
  assessedBy  TEXT,
  assessedAt  TEXT,
  updatedBy   TEXT NOT NULL,
  updatedAt   TEXT NOT NULL,
  PRIMARY KEY (tenantId, objectiveId)
);

CREATE INDEX IF NOT EXISTS idx_ssp_objective_responses_tenant_practice
  ON ssp_objective_responses (tenantId, practiceId);

ALTER TABLE policy_documents
  ADD COLUMN approvalEvidenceArtifactId TEXT;

ALTER TABLE policy_documents
  ADD COLUMN approvalNotes TEXT;

ALTER TABLE policy_documents
  ADD COLUMN approvedRecordedBy TEXT;

ALTER TABLE policy_versions
  ADD COLUMN approvalEvidenceArtifactId TEXT;

ALTER TABLE policy_versions
  ADD COLUMN approvalNotes TEXT;

ALTER TABLE policy_versions
  ADD COLUMN approvedRecordedBy TEXT;

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (151, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
