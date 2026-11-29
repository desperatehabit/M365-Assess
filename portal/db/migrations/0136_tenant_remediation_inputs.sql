-- 0136_tenant_remediation_inputs.sql — per-tenant inputs for remediation actions (T-0983).
-- Forward-only: its number can never change once applied. Every statement is
-- idempotent so the file can be re-applied.
--
-- Some remediations need a value only the tenant can supply: the break-glass
-- accounts a Conditional Access policy must exclude, an allowed domain, a
-- notification address. One row is one value:
--   checkId  the registry check the value is for, or '*' for a value every check
--            that takes an input of this name uses (the break-glass accounts are
--            shared by every Conditional Access remediation)
--   name     the input name, as the plan lists it
--   value    JSON: a string, a boolean, a number or an array of strings
-- A value for a specific check wins over the '*' value of the same name. Nothing
-- secret belongs here: these are identifiers and addresses, shown back in the
-- portal. Every write is also recorded in audit_events by the repository.

CREATE TABLE IF NOT EXISTS tenant_remediation_inputs (
  tenantId  TEXT NOT NULL,
  checkId   TEXT NOT NULL,
  name      TEXT NOT NULL,
  value     TEXT NOT NULL,
  updatedBy TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  PRIMARY KEY (tenantId, checkId, name)
);
CREATE INDEX IF NOT EXISTS idx_tenant_remediation_inputs_tenant ON tenant_remediation_inputs (tenantId);

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (136, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
