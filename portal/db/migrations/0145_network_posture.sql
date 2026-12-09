-- Phase 8: Network, Wireless & Hypervisor Posture tables (EPIC-047 §5).
-- Reuses fleet_devices, device_source_links, and device_facts from migration 0144.

CREATE TABLE IF NOT EXISTS network_scope (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  address TEXT NOT NULL,
  label TEXT,
  confirmed_by TEXT NOT NULL,
  confirmed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, address)
);

CREATE INDEX IF NOT EXISTS idx_network_scope_tenant ON network_scope (tenant_id);

CREATE TABLE IF NOT EXISTS exposure_findings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  address TEXT NOT NULL,
  port INTEGER NOT NULL,
  protocol TEXT NOT NULL DEFAULT 'tcp',
  service TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  accepted INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  accepted_by TEXT,
  accepted_at TEXT,
  UNIQUE (tenant_id, address, port, protocol)
);

CREATE INDEX IF NOT EXISTS idx_exposure_findings_tenant ON exposure_findings (tenant_id, state, accepted);

CREATE TABLE IF NOT EXISTS firmware_references (
  id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  model TEXT NOT NULL,
  latest_version TEXT NOT NULL,
  end_of_support_at TEXT,
  source TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (vendor, model)
);

CREATE TABLE IF NOT EXISTS network_boundaries (
  tenant_id TEXT PRIMARY KEY,
  description TEXT NOT NULL DEFAULT '',
  diagram_artifact_id TEXT,
  boundary_device_ids_json TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
