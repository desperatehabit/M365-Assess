-- Phase 7A: Approved RMM Script Allow-List & Gated Dispatch (EPIC-045 §5, §8, §9).
-- Script dispatch stays OFF by default per connection (rmm_connections.dispatch_enabled = 0),
-- requires explicit per-script approval (rmm_scripts.approved = 1), and archives audited
-- output into the Evidence Locker (evidence_artifact_id).

CREATE TABLE IF NOT EXISTS rmm_scripts (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES rmm_connections(id) ON DELETE CASCADE,
  external_script_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  approved INTEGER NOT NULL DEFAULT 0,
  approved_by TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (connection_id, external_script_id)
);

CREATE INDEX IF NOT EXISTS idx_rmm_scripts_connection ON rmm_scripts (connection_id, approved);

CREATE TABLE IF NOT EXISTS rmm_dispatches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  device_id TEXT NOT NULL REFERENCES fleet_devices(id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES rmm_connections(id) ON DELETE CASCADE,
  script_id TEXT NOT NULL REFERENCES rmm_scripts(id) ON DELETE CASCADE,
  external_device_id TEXT NOT NULL,
  external_script_id TEXT NOT NULL,
  run_ref TEXT,
  params_json TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'queued',
  output TEXT NOT NULL DEFAULT '',
  evidence_artifact_id TEXT,
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_rmm_dispatches_tenant_device ON rmm_dispatches (tenant_id, device_id, requested_at DESC);
