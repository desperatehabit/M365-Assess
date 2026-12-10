-- Phase 6: Intune CIS & STIG Baseline Console tables (EPIC-044).
-- Stores customer-supplied normalized baseline packages (matching Track D output schema),
-- staged ring deployments (pilot -> broad -> all with rollback tracking), time-bound
-- expiring exceptions, drift readbacks, and per-device compliance results.
-- Zero copyrighted CIS/STIG content is seeded or committed.

CREATE TABLE IF NOT EXISTS intune_baseline_packages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  benchmark_version TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'windows10',
  level TEXT,
  schema_version TEXT NOT NULL DEFAULT '1.0.0',
  sha256 TEXT NOT NULL,
  source_name TEXT,
  policy_count INTEGER NOT NULL DEFAULT 0,
  setting_count INTEGER NOT NULL DEFAULT 0,
  warnings_json TEXT NOT NULL DEFAULT '[]',
  imported_by TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_intune_baseline_packages_source ON intune_baseline_packages (source_kind, created_at DESC);

CREATE TABLE IF NOT EXISTS intune_baseline_policies (
  id TEXT PRIMARY KEY,
  package_id TEXT NOT NULL REFERENCES intune_baseline_packages(id) ON DELETE CASCADE,
  policy_key TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'windows10',
  policy_type TEXT NOT NULL DEFAULT 'settingsCatalog',
  format TEXT NOT NULL DEFAULT 'settingsCatalog',
  technologies TEXT NOT NULL DEFAULT 'mdm',
  policy_json TEXT NOT NULL DEFAULT '{}',
  settings_json TEXT NOT NULL DEFAULT '[]',
  setting_count INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL DEFAULT '',
  provenance_json TEXT NOT NULL DEFAULT '{}',
  check_id_map_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE (package_id, policy_key)
);

CREATE INDEX IF NOT EXISTS idx_intune_baseline_policies_pkg ON intune_baseline_policies (package_id);

CREATE TABLE IF NOT EXISTS intune_baseline_deployments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  package_id TEXT NOT NULL REFERENCES intune_baseline_packages(id) ON DELETE CASCADE,
  stage TEXT NOT NULL DEFAULT 'pilot',
  state TEXT NOT NULL DEFAULT 'active',
  pilot_group_id TEXT NOT NULL,
  pilot_group_name TEXT,
  broad_group_id TEXT,
  broad_group_name TEXT,
  policy_ids_json TEXT NOT NULL DEFAULT '[]',
  conflict_summary_json TEXT NOT NULL DEFAULT '[]',
  stage_history_json TEXT NOT NULL DEFAULT '[]',
  rollback_reason TEXT,
  rolled_back_by TEXT,
  rolled_back_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_intune_baseline_deployments_tenant ON intune_baseline_deployments (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS intune_baseline_exceptions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  package_id TEXT REFERENCES intune_baseline_packages(id) ON DELETE SET NULL,
  policy_key TEXT,
  setting_key TEXT,
  check_id TEXT,
  group_id TEXT,
  group_name TEXT,
  reason TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_intune_baseline_exceptions_tenant ON intune_baseline_exceptions (tenant_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS intune_baseline_drift_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  package_id TEXT NOT NULL REFERENCES intune_baseline_packages(id) ON DELETE CASCADE,
  deployment_id TEXT REFERENCES intune_baseline_deployments(id) ON DELETE SET NULL,
  compared_at TEXT NOT NULL,
  match_by TEXT NOT NULL DEFAULT 'Name',
  summary_json TEXT NOT NULL DEFAULT '{}',
  policies_json TEXT NOT NULL DEFAULT '[]',
  findings_json TEXT NOT NULL DEFAULT '[]',
  control_findings_json TEXT NOT NULL DEFAULT '[]',
  evidence_artifact_id TEXT,
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_intune_baseline_drift_tenant ON intune_baseline_drift_runs (tenant_id, compared_at DESC);

CREATE TABLE IF NOT EXISTS intune_baseline_device_results (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  package_id TEXT NOT NULL REFERENCES intune_baseline_packages(id) ON DELETE CASCADE,
  deployment_id TEXT REFERENCES intune_baseline_deployments(id) ON DELETE SET NULL,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  user_principal_name TEXT,
  os_version TEXT,
  pass_count INTEGER NOT NULL DEFAULT 0,
  fail_count INTEGER NOT NULL DEFAULT 0,
  waived_count INTEGER NOT NULL DEFAULT 0,
  not_applicable_count INTEGER NOT NULL DEFAULT 0,
  pass_rate INTEGER NOT NULL DEFAULT 0,
  settings_json TEXT NOT NULL DEFAULT '[]',
  observed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, package_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_intune_baseline_devices_tenant ON intune_baseline_device_results (tenant_id, package_id);
