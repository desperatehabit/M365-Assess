-- T-1000 (PLAN-B-13): a baseline package is portal-wide, but its deployments, drift runs,
-- per-device results and exceptions belong to individual tenants. 0146 declared those
-- foreign keys ON DELETE CASCADE (exceptions: SET NULL), so deleting one package silently
-- erased every tenant's deployment record, including the deployed_policies_json that
-- rollback needs, and widened package-scoped exceptions to every package.
--
-- Forward-only and data-preserving: SQLite cannot change an existing foreign key action
-- without rebuilding the tables, so instead of a rebuild this trigger refuses the delete
-- while any history references the package. The cascades then never fire. The repository
-- checks the same condition first and the route turns it into a 409.

CREATE TRIGGER IF NOT EXISTS intune_baseline_packages_no_delete_with_history
BEFORE DELETE ON intune_baseline_packages
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM intune_baseline_deployments WHERE package_id = OLD.id)
  OR EXISTS (SELECT 1 FROM intune_baseline_drift_runs WHERE package_id = OLD.id)
  OR EXISTS (SELECT 1 FROM intune_baseline_device_results WHERE package_id = OLD.id)
  OR EXISTS (SELECT 1 FROM intune_baseline_exceptions WHERE package_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'intune_baseline_package_in_use: package has deployment, drift, device or exception history');
END;
