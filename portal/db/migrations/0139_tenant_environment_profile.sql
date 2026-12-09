-- 0139_tenant_environment_profile.sql — per-client infrastructure surfaces & vendor stack.
-- Forward-only: its number can never change once applied. Every statement is
-- idempotent so the file can be re-applied.
--
-- Stores each tenant's active compliance surfaces (M365, Windows/macOS endpoints,
-- Windows/Linux servers, VMware/Hyper-V hypervisors, network, wireless, docs) and
-- vendor stack (firewall, switching/wireless, hypervisor, endpoint management) so
-- compliance worksheets auto-scope irrelevant controls to `not-applicable` with
-- an explainable reason and render vendor-tailored manual remediation playbooks.

CREATE TABLE IF NOT EXISTS tenant_environment_profile (
  tenantId              TEXT PRIMARY KEY,
  surfaces              TEXT NOT NULL DEFAULT '["m365","endpoint-windows","network","wireless","documentation"]',
  endpointManagement    TEXT NOT NULL DEFAULT 'intune-only',
  hasOnPremServers      INTEGER NOT NULL DEFAULT 0,
  serverOs              TEXT NOT NULL DEFAULT 'none',
  hypervisor            TEXT NOT NULL DEFAULT 'none',
  firewallVendor        TEXT NOT NULL DEFAULT 'sonicwall',
  networkWirelessVendor TEXT NOT NULL DEFAULT 'unifi',
  officeCount           INTEGER NOT NULL DEFAULT 1,
  regulatedFlags        TEXT NOT NULL DEFAULT '[]',
  notes                 TEXT NOT NULL DEFAULT '',
  updatedBy             TEXT NOT NULL,
  updatedAt             TEXT NOT NULL
);

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (139, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
