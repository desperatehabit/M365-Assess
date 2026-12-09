-- Shared unified multi-surface Device, DeviceSourceLink, DeviceFact, RMM/Network
-- Connections & Client Mapping, Source Assignments, and First-Party Agent tables
-- (Phases 6/7/8 — EPIC-044, EPIC-045, EPIC-047, EPIC-048).

CREATE TABLE IF NOT EXISTS fleet_devices (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  platform TEXT NOT NULL,
  hostname TEXT NOT NULL,
  serial TEXT,
  mac_address TEXT,
  os_name TEXT,
  os_version TEXT,
  vendor TEXT,
  model TEXT,
  ip_address TEXT,
  last_seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fleet_devices_tenant ON fleet_devices (tenant_id, kind);
CREATE INDEX IF NOT EXISTS idx_fleet_devices_serial ON fleet_devices (tenant_id, serial);
CREATE INDEX IF NOT EXISTS idx_fleet_devices_hostname ON fleet_devices (tenant_id, lower(hostname));

CREATE TABLE IF NOT EXISTS device_source_links (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES fleet_devices(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  connection_id TEXT,
  external_name TEXT,
  last_synced_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_device_source_links_device ON device_source_links (device_id);
CREATE INDEX IF NOT EXISTS idx_device_source_links_tenant_source ON device_source_links (tenant_id, source);

CREATE TABLE IF NOT EXISTS device_facts (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES fleet_devices(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  fact_kind TEXT NOT NULL,
  check_id TEXT,
  status TEXT NOT NULL,
  summary TEXT NOT NULL,
  current_value TEXT,
  recommended_value TEXT,
  source TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  expires_at TEXT,
  raw_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_device_facts_device ON device_facts (device_id, fact_kind, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_facts_tenant_check ON device_facts (tenant_id, check_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS rmm_connections (
  id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  display_name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  secretRef TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  dispatch_enabled INTEGER NOT NULL DEFAULT 0,
  last_sync_at TEXT,
  last_sync_status TEXT NOT NULL DEFAULT 'never',
  last_sync_error TEXT,
  device_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rmm_client_maps (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES rmm_connections(id) ON DELETE CASCADE,
  external_org_id TEXT NOT NULL,
  external_org_name TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'endpoint',
  confidence_note TEXT,
  mapped_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (connection_id, external_org_id)
);

CREATE INDEX IF NOT EXISTS idx_rmm_client_maps_tenant ON rmm_client_maps (tenant_id);

CREATE TABLE IF NOT EXISTS tenant_source_assignments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  role TEXT NOT NULL,
  source TEXT NOT NULL,
  connection_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, role, source)
);

CREATE INDEX IF NOT EXISTS idx_tenant_source_assignments_tenant ON tenant_source_assignments (tenant_id);

CREATE TABLE IF NOT EXISTS agent_enrolment_tokens (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  label TEXT NOT NULL,
  secretHash TEXT NOT NULL UNIQUE,
  max_uses INTEGER NOT NULL DEFAULT 10,
  uses INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_enrolment_tokens_tenant ON agent_enrolment_tokens (tenant_id);

CREATE TABLE IF NOT EXISTS portal_agents (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES fleet_devices(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  version TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'endpoint',
  state TEXT NOT NULL DEFAULT 'active',
  secretHash TEXT NOT NULL UNIQUE,
  last_checkin_at TEXT,
  last_result_status TEXT,
  last_result_count INTEGER NOT NULL DEFAULT 0,
  enrolled_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_portal_agents_tenant ON portal_agents (tenant_id, state);
CREATE INDEX IF NOT EXISTS idx_portal_agents_device ON portal_agents (device_id);
