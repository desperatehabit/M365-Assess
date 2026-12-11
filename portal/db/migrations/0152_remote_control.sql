-- 0152_remote_control.sql — Embedded MeshCentral remote control & RustDesk fallback (ADR-0021 + 2026-12-11 defaults).
-- Forward-only: its number can never change once applied.
--
-- Security invariants:
--   - Global remote control and per-tenant remote control default to OFF (enabled = 0).
--   - Unattended access defaults to OFF per tenant and requires explicit client approval metadata.
--   - MeshCentral login token keys live in the portal OS credential store (only secretRef is stored here).
--   - Every session launch, closure, and recording archive is audited and recordings archive to Evidence Locker.

CREATE TABLE IF NOT EXISTS remote_control_config (
  id                          TEXT PRIMARY KEY,
  enabled                     INTEGER NOT NULL DEFAULT 0,
  provider                    TEXT NOT NULL DEFAULT 'meshcentral',
  meshcentralUrl              TEXT,
  meshcentralDomain           TEXT NOT NULL DEFAULT '',
  secretRef                   TEXT,
  meshcentralUser             TEXT NOT NULL DEFAULT 'portal-broker',
  rustdeskServerUrl           TEXT,
  tokenTtlSeconds             INTEGER NOT NULL DEFAULT 300,
  defaultRecordSessions       INTEGER NOT NULL DEFAULT 1,
  updatedBy                   TEXT NOT NULL,
  updatedAt                   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_remote_control_policies (
  tenantId             TEXT PRIMARY KEY,
  enabled              INTEGER NOT NULL DEFAULT 0,
  providerOverride     TEXT,
  meshGroupId          TEXT,
  meshGroupName        TEXT,
  allowAttended        INTEGER NOT NULL DEFAULT 1,
  allowUnattended      INTEGER NOT NULL DEFAULT 0,
  unattendedApprovedBy TEXT,
  unattendedApprovedAt TEXT,
  recordSessions       INTEGER NOT NULL DEFAULT 1,
  requireReason        INTEGER NOT NULL DEFAULT 1,
  deploymentMethod     TEXT NOT NULL DEFAULT 'intune',
  updatedBy            TEXT NOT NULL,
  updatedAt            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_remote_control_links (
  tenantId         TEXT NOT NULL,
  deviceId         TEXT NOT NULL,
  meshNodeId       TEXT,
  meshGroupId      TEXT,
  rustdeskId       TEXT,
  meshAgentVersion TEXT,
  online           INTEGER NOT NULL DEFAULT 0,
  lastSeenAt       TEXT,
  updatedBy        TEXT NOT NULL,
  updatedAt        TEXT NOT NULL,
  PRIMARY KEY (tenantId, deviceId)
);

CREATE INDEX IF NOT EXISTS idx_device_rc_links_tenant
  ON device_remote_control_links (tenantId);

CREATE TABLE IF NOT EXISTS remote_control_sessions (
  id                       TEXT PRIMARY KEY,
  tenantId                 TEXT NOT NULL,
  deviceId                 TEXT NOT NULL,
  hostname                 TEXT NOT NULL,
  provider                 TEXT NOT NULL,
  meshNodeId               TEXT,
  rustdeskId               TEXT,
  mode                     TEXT NOT NULL,
  capability               TEXT NOT NULL,
  reason                   TEXT NOT NULL,
  operatorUserId           TEXT NOT NULL,
  status                   TEXT NOT NULL DEFAULT 'active',
  recordingExpected        INTEGER NOT NULL DEFAULT 1,
  recordingArtifactId      TEXT,
  recordingFilename        TEXT,
  recordingSha256          TEXT,
  recordingDurationSeconds INTEGER,
  startedAt                TEXT NOT NULL,
  endedAt                  TEXT,
  endedBy                  TEXT
);

CREATE INDEX IF NOT EXISTS idx_rc_sessions_tenant_started
  ON remote_control_sessions (tenantId, startedAt DESC);

CREATE INDEX IF NOT EXISTS idx_rc_sessions_device
  ON remote_control_sessions (tenantId, deviceId, startedAt DESC);

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (152, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
