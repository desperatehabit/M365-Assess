-- 0141_tenant_framework_enrolments.sql — per-client compliance framework enrolment opt-in.
-- Forward-only: its number can never change once applied. Every statement is
-- idempotent so the file can be re-applied.
--
-- Records which compliance frameworks each client is actively enrolled in (for example,
-- CIS Controls v8 IG1 for every standard MSP client, plus CMMC L2 or HIPAA for regulated
-- clients), along with an optional target profile and scope note.

CREATE TABLE IF NOT EXISTS tenant_framework_enrolments (
  tenantId      TEXT NOT NULL,
  frameworkId   TEXT NOT NULL,
  targetProfile TEXT,
  scopeNote     TEXT NOT NULL DEFAULT '',
  enrolledBy    TEXT NOT NULL,
  enrolledAt    TEXT NOT NULL,
  updatedBy     TEXT NOT NULL,
  updatedAt     TEXT NOT NULL,
  PRIMARY KEY (tenantId, frameworkId)
);

CREATE INDEX IF NOT EXISTS idx_framework_enrolments_tenant
  ON tenant_framework_enrolments (tenantId);

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (141, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
