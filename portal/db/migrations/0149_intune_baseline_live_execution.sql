-- Phase 6B: Live Intune Baseline Worker Execution metadata (EPIC-044).
-- Tracks whether a staged ring deployment was executed live against Microsoft Graph,
-- stores the exact deployed Graph policy IDs per baseline policyKey for ring advance
-- and rollback, and records the timestamp of the last live execution.

ALTER TABLE intune_baseline_deployments
  ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'tracked';

ALTER TABLE intune_baseline_deployments
  ADD COLUMN deployed_policies_json TEXT NOT NULL DEFAULT '[]';

ALTER TABLE intune_baseline_deployments
  ADD COLUMN last_execution_at TEXT;
