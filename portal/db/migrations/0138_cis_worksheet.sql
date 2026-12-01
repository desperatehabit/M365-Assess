-- 0138_cis_worksheet.sql — what was decided for each CIS recommendation, per tenant (T-0990).
-- Forward-only: its number can never change once applied. Every statement is
-- idempotent so the file can be re-applied.
--
-- An assessment answers most CIS recommendations by reading the tenant. The rest need a
-- person: a control with no API has to be checked by hand, and a control the customer
-- chooses not to implement needs the reason written down. cis_decisions holds that
-- answer, one row per tenant, benchmark and recommendation. The automated result is
-- never stored here; it is read from the tenant's runs when the worksheet is built.
--
-- cis_worksheet_settings holds the run the worksheet compares against (the "before").
-- Every change is also recorded in audit_events by the repository.

CREATE TABLE IF NOT EXISTS cis_decisions (
  tenantId         TEXT NOT NULL,
  benchmark        TEXT NOT NULL,
  recommendationId TEXT NOT NULL,
  decision         TEXT NOT NULL,
  justification    TEXT NOT NULL DEFAULT '',
  evidence         TEXT NOT NULL DEFAULT '[]',
  owner            TEXT,
  reviewDate       TEXT,
  updatedBy        TEXT NOT NULL,
  updatedAt        TEXT NOT NULL,
  PRIMARY KEY (tenantId, benchmark, recommendationId)
);
CREATE INDEX IF NOT EXISTS idx_cis_decisions_tenant ON cis_decisions (tenantId, benchmark);

CREATE TABLE IF NOT EXISTS cis_worksheet_settings (
  tenantId      TEXT NOT NULL,
  benchmark     TEXT NOT NULL,
  baselineRunId TEXT,
  updatedBy     TEXT NOT NULL,
  updatedAt     TEXT NOT NULL,
  PRIMARY KEY (tenantId, benchmark)
);

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (138, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
