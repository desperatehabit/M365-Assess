-- 0140_framework_control_decisions.sql — recorded operator decisions across all compliance frameworks.
-- Forward-only: its number can never change once applied. Every statement is
-- idempotent so the file can be re-applied.
--
-- Stores per-tenant, per-framework, per-control decisions (implemented, not-implemented,
-- accepted-risk, not-applicable) along with justification, evidence links, owner, review
-- date, and optional framework-specific metadata JSON (e.g. HIPAA Required/Addressable
-- rationale, PCI compensating control note, ISO 27001 SoA justification).

CREATE TABLE IF NOT EXISTS framework_control_decisions (
  tenantId      TEXT NOT NULL,
  frameworkId   TEXT NOT NULL,
  controlId     TEXT NOT NULL,
  decision      TEXT NOT NULL,
  justification TEXT NOT NULL DEFAULT '',
  evidence      TEXT NOT NULL DEFAULT '[]',
  owner         TEXT,
  reviewDate    TEXT,
  metadata      TEXT NOT NULL DEFAULT '{}',
  updatedBy     TEXT NOT NULL,
  updatedAt     TEXT NOT NULL,
  PRIMARY KEY (tenantId, frameworkId, controlId)
);

CREATE INDEX IF NOT EXISTS idx_framework_decisions_tenant
  ON framework_control_decisions (tenantId, frameworkId);

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (140, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
