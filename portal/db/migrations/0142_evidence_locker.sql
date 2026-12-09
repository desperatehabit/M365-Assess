-- 0142_evidence_locker.sql — immutable content-addressed Evidence Locker (EPIC-043, Phase 5).
-- Forward-only: its number can never change once applied. Every statement is
-- idempotent so the file can be re-applied.
--
-- evidence_artifacts holds immutable metadata for hashed artifacts (bytes live in
-- the portal's artifact storage tier). No update or delete endpoint is exposed by
-- design; retention is managed by cleanup policy only.
-- evidence_links maps artifacts many-to-many to compliance frameworks & controls.
-- evidence_policies stores per-tenant/framework/control freshness intervals.
-- evidence_exports records every generated auditor ZIP package and its SHA-256.

CREATE TABLE IF NOT EXISTS evidence_artifacts (
  id          TEXT PRIMARY KEY,
  tenantId    TEXT NOT NULL,
  filename    TEXT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sha256      TEXT NOT NULL,
  mediaType   TEXT NOT NULL,
  sizeBytes   INTEGER NOT NULL,
  source      TEXT NOT NULL,
  sourceRef   TEXT,
  collectedAt TEXT NOT NULL,
  collectedBy TEXT NOT NULL,
  storageRef  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_evidence_artifacts_tenant
  ON evidence_artifacts (tenantId, collectedAt DESC);

CREATE INDEX IF NOT EXISTS idx_evidence_artifacts_hash
  ON evidence_artifacts (tenantId, sha256);

CREATE TABLE IF NOT EXISTS evidence_links (
  artifactId  TEXT NOT NULL,
  frameworkId TEXT NOT NULL,
  controlId   TEXT NOT NULL,
  checkId     TEXT,
  findingId   TEXT,
  PRIMARY KEY (artifactId, frameworkId, controlId),
  FOREIGN KEY (artifactId) REFERENCES evidence_artifacts (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_evidence_links_target
  ON evidence_links (frameworkId, controlId);

CREATE TABLE IF NOT EXISTS evidence_policies (
  tenantId     TEXT NOT NULL,
  frameworkId  TEXT NOT NULL,
  controlId    TEXT NOT NULL,
  intervalDays INTEGER NOT NULL,
  updatedBy    TEXT NOT NULL,
  updatedAt    TEXT NOT NULL,
  PRIMARY KEY (tenantId, frameworkId, controlId)
);

CREATE TABLE IF NOT EXISTS evidence_exports (
  id                TEXT PRIMARY KEY,
  tenantId          TEXT NOT NULL,
  frameworkId       TEXT NOT NULL,
  periodStart       TEXT,
  periodEnd         TEXT,
  includeSuperseded INTEGER NOT NULL DEFAULT 0,
  artifactCount     INTEGER NOT NULL,
  sha256            TEXT NOT NULL,
  sizeBytes         INTEGER NOT NULL,
  storageRef        TEXT NOT NULL,
  createdBy         TEXT NOT NULL,
  createdAt         TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_evidence_exports_tenant
  ON evidence_exports (tenantId, createdAt DESC);

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (142, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
