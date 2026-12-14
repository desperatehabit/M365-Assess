-- 0153_clients.sql — First-class MSP Clients (1 Client -> 0..N M365 Tenants),
-- per-framework M365 tenant scoping, and optional enclave/site tags on devices,
-- agents, enrolment tokens, and RMM client maps.
-- Forward-only: its number can never change once applied.

CREATE TABLE IF NOT EXISTS clients (
  id                             TEXT PRIMARY KEY,
  display_name                   TEXT NOT NULL,
  legal_name                     TEXT,
  status                         TEXT NOT NULL DEFAULT 'active'
                                   CHECK (status IN ('active', 'onboarding', 'paused', 'archived')),
  service_tier                   TEXT,
  industry                       TEXT,
  primary_contact_name           TEXT,
  primary_contact_email          TEXT,
  primary_contact_phone          TEXT,
  security_contact_name          TEXT,
  security_contact_email         TEXT,
  default_policy_approver_name   TEXT,
  default_policy_approver_title  TEXT,
  sites_json                     TEXT NOT NULL DEFAULT '[]',
  tags_json                      TEXT NOT NULL DEFAULT '[]',
  notes                          TEXT NOT NULL DEFAULT '',
  created_by                     TEXT NOT NULL,
  created_at                     TEXT NOT NULL,
  updated_at                     TEXT NOT NULL,
  deleted_at                     TEXT
);

CREATE INDEX IF NOT EXISTS idx_clients_deleted_at
  ON clients (deleted_at);

CREATE INDEX IF NOT EXISTS idx_clients_status
  ON clients (status, deleted_at);

CREATE TABLE IF NOT EXISTS client_tenants (
  client_id            TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  tenant_id            TEXT NOT NULL,
  label                TEXT NOT NULL DEFAULT '',
  role                 TEXT NOT NULL DEFAULT 'primary'
                         CHECK (role IN ('primary', 'commercial', 'gcc-high', 'cui-enclave', 'subsidiary', 'lab', 'other')),
  is_primary           INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  in_compliance_scope  INTEGER NOT NULL DEFAULT 1 CHECK (in_compliance_scope IN (0, 1)),
  is_cui_boundary      INTEGER NOT NULL DEFAULT 0 CHECK (is_cui_boundary IN (0, 1)),
  linked_by            TEXT NOT NULL,
  linked_at            TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  PRIMARY KEY (client_id, tenant_id),
  UNIQUE (tenant_id)
);

CREATE INDEX IF NOT EXISTS idx_client_tenants_client
  ON client_tenants (client_id, is_primary DESC);

CREATE INDEX IF NOT EXISTS idx_client_tenants_tenant
  ON client_tenants (tenant_id);

CREATE TABLE IF NOT EXISTS client_framework_scopes (
  client_id       TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  framework_id    TEXT NOT NULL,
  tenant_ids_json TEXT NOT NULL DEFAULT '[]',
  enclave_only    INTEGER NOT NULL DEFAULT 0 CHECK (enclave_only IN (0, 1)),
  updated_by      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  PRIMARY KEY (client_id, framework_id)
);

ALTER TABLE fleet_devices
  ADD COLUMN enclave_tenant_id TEXT;

ALTER TABLE fleet_devices
  ADD COLUMN site_label TEXT;

ALTER TABLE portal_agents
  ADD COLUMN enclave_tenant_id TEXT;

ALTER TABLE portal_agents
  ADD COLUMN site_label TEXT;

ALTER TABLE agent_enrolment_tokens
  ADD COLUMN enclave_tenant_id TEXT;

ALTER TABLE agent_enrolment_tokens
  ADD COLUMN site_label TEXT;

ALTER TABLE rmm_client_maps
  ADD COLUMN enclave_tenant_id TEXT;

ALTER TABLE rmm_client_maps
  ADD COLUMN site_label TEXT;

-- Idempotent backfill: every existing active tenant without a client gets a 1:1 Client wrapper
-- so existing single-tenant deployments immediately appear under /clients without data loss.
INSERT OR IGNORE INTO clients (
  id, display_name, legal_name, status, notes, created_by, created_at, updated_at
)
SELECT
  'cli_' || t.id,
  COALESCE(NULLIF(TRIM(t.displayName), ''), NULLIF(TRIM(t.defaultDomain), ''), t.id),
  NULL,
  'active',
  '',
  'system:migration-0153',
  t.createdAt,
  t.updatedAt
FROM tenants t
WHERE t.deletedAt IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM client_tenants ct WHERE ct.tenant_id = t.id
  );

INSERT OR IGNORE INTO client_tenants (
  client_id, tenant_id, label, role, is_primary, in_compliance_scope, is_cui_boundary,
  linked_by, linked_at, updated_at
)
SELECT
  'cli_' || t.id,
  t.id,
  COALESCE(NULLIF(TRIM(t.displayName), ''), NULLIF(TRIM(t.defaultDomain), ''), 'Primary M365'),
  'primary',
  1,
  1,
  0,
  'system:migration-0153',
  t.createdAt,
  t.updatedAt
FROM tenants t
WHERE t.deletedAt IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM client_tenants ct WHERE ct.tenant_id = t.id
  );

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (153, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
