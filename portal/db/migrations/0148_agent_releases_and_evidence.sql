-- Phase 7B: Agent Evidence Upload & Signed Release Channels (EPIC-048).
-- Tracks signed agent binary releases per channel (pilot -> all) with promotion history,
-- and on-device evidence artifacts uploaded via POST /v1/agent/evidence straight into
-- the tenant's Evidence Locker.

CREATE TABLE IF NOT EXISTS agent_releases (
  channel TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  artifacts_json TEXT NOT NULL DEFAULT '{}',
  min_supported_version TEXT,
  release_notes TEXT NOT NULL DEFAULT '',
  promoted_from TEXT,
  published_by TEXT NOT NULL,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_release_history (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  version TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_agent_release_history_at ON agent_release_history (at DESC);

CREATE TABLE IF NOT EXISTS agent_evidence_uploads (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES portal_agents(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  evidence_artifact_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  check_ids_json TEXT NOT NULL DEFAULT '[]',
  uploaded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_evidence_uploads_tenant ON agent_evidence_uploads (tenant_id, uploaded_at DESC);
