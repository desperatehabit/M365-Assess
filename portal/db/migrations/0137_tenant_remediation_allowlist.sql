-- 0137_tenant_remediation_allowlist.sql — which fixes may be applied to which tenant (T-0987).
-- Forward-only: its number can never change once applied. Every statement is
-- idempotent so the file can be re-applied.
--
-- A remediation runs only when its check is on the tenant's list. The list is opt-in:
-- a tenant with no rows has nothing allowed, so nothing is applied to a customer
-- unless someone chose it for that customer. Being on the list is necessary, not
-- sufficient: the check must also have been validated, and every other gate still
-- applies. One row is one allowed check. Every change is also recorded in
-- audit_events by the repository, with the list before and after.

CREATE TABLE IF NOT EXISTS tenant_remediation_allowlist (
  tenantId TEXT NOT NULL,
  checkId  TEXT NOT NULL,
  addedBy  TEXT NOT NULL,
  addedAt  TEXT NOT NULL,
  PRIMARY KEY (tenantId, checkId)
);
CREATE INDEX IF NOT EXISTS idx_tenant_remediation_allowlist_tenant ON tenant_remediation_allowlist (tenantId);

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (137, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
