-- 0143_policies_and_poam.sql — Policy Documentation lifecycle & POA&M tracking (EPIC-046, Phase 9).
-- Forward-only: its number can never change once applied. Every statement is
-- idempotent so the file can be re-applied.

CREATE TABLE IF NOT EXISTS policy_documents (
  id             TEXT PRIMARY KEY,
  tenantId       TEXT NOT NULL,
  templateId     TEXT,
  title          TEXT NOT NULL,
  category       TEXT NOT NULL DEFAULT 'Governance',
  state          TEXT NOT NULL DEFAULT 'draft',
  owner          TEXT,
  body           TEXT NOT NULL DEFAULT '',
  currentVersion INTEGER NOT NULL DEFAULT 0,
  approvedBy     TEXT,
  approvedAt     TEXT,
  nextReviewDate TEXT,
  checkIds       TEXT NOT NULL DEFAULT '[]',
  updatedBy      TEXT NOT NULL,
  updatedAt      TEXT NOT NULL,
  createdAt      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_policy_documents_tenant
  ON policy_documents (tenantId, state);

CREATE TABLE IF NOT EXISTS policy_versions (
  id                 TEXT PRIMARY KEY,
  documentId         TEXT NOT NULL,
  versionNumber      INTEGER NOT NULL,
  body               TEXT NOT NULL,
  sha256             TEXT NOT NULL,
  approvedBy         TEXT,
  approvedAt         TEXT,
  evidenceArtifactId TEXT,
  createdBy          TEXT NOT NULL,
  createdAt          TEXT NOT NULL,
  UNIQUE (documentId, versionNumber),
  FOREIGN KEY (documentId) REFERENCES policy_documents (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS policy_control_map (
  documentId  TEXT NOT NULL,
  frameworkId TEXT NOT NULL,
  controlId   TEXT NOT NULL,
  PRIMARY KEY (documentId, frameworkId, controlId),
  FOREIGN KEY (documentId) REFERENCES policy_documents (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_policy_control_map_target
  ON policy_control_map (frameworkId, controlId);

CREATE TABLE IF NOT EXISTS poam_items (
  id                 TEXT PRIMARY KEY,
  tenantId           TEXT NOT NULL,
  frameworkId        TEXT NOT NULL,
  controlId          TEXT NOT NULL,
  controlTitle       TEXT NOT NULL DEFAULT '',
  weakness           TEXT NOT NULL,
  remediationPlan    TEXT NOT NULL DEFAULT '',
  severity           TEXT NOT NULL DEFAULT 'medium',
  state              TEXT NOT NULL DEFAULT 'open',
  owner              TEXT,
  dueDate            TEXT,
  remediationPlanId  TEXT,
  evidenceArtifactId TEXT,
  closedAt           TEXT,
  closedBy           TEXT,
  createdBy          TEXT NOT NULL,
  createdAt          TEXT NOT NULL,
  updatedBy          TEXT NOT NULL,
  updatedAt          TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_poam_items_tenant
  ON poam_items (tenantId, state, dueDate);

CREATE TABLE IF NOT EXISTS poam_milestones (
  id          TEXT PRIMARY KEY,
  itemId      TEXT NOT NULL,
  description TEXT NOT NULL,
  dueDate     TEXT,
  doneAt      TEXT,
  FOREIGN KEY (itemId) REFERENCES poam_items (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_poam_milestones_item
  ON poam_milestones (itemId);

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (143, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
