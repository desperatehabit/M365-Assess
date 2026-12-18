-- 0154_client_scope_rekey.sql — Re-key client-level compliance data to the owning Client (T-0998).
--
-- Migration 0153 wrapped every tenant in a `cli_<tenantId>` Client, and the compliance
-- pages (Frameworks, Evidence, Policies, POA&M, SSP, environment profile) now key their
-- data on the Client ID. The rows recorded before 0153 were left under the raw M365
-- tenant ID, so they disappeared from those pages. This migration moves every row whose
-- scope key is a tenant linked to a live Client onto that Client's ID.
--
-- Rules:
--   * Only tenants that are linked to a non-deleted Client are re-keyed. Unlinked tenants
--     keep their rows (their scope key is still the tenant ID).
--   * `UPDATE OR IGNORE` skips a row whose new key would collide with a row the Client
--     already holds (data entered under the Client ID after 0153). The skipped row stays
--     in place under the tenant ID: nothing is deleted or overwritten.
--   * Child tables keyed by parent ID (evidence_links, policy_versions, policy_control_map,
--     poam_milestones) follow their parent automatically.
--   * Tenant-level M365 data stays tenant-keyed: CIS benchmark decisions, remediation
--     inputs/allowlists, devices, agents, network posture and remote control.
--   * Idempotent: a second run finds nothing left to move except collided rows, which it
--     skips again.
--
-- The BFF applies the same mapping to new writes (a linked tenant ID resolves to its
-- Client) and `linkTenant` adopts a newly linked tenant's rows the same way.
-- Forward-only: its number can never change once applied.

UPDATE OR IGNORE ssp_profiles
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = ssp_profiles.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

UPDATE OR IGNORE ssp_practice_responses
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = ssp_practice_responses.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

UPDATE OR IGNORE ssp_objective_responses
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = ssp_objective_responses.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

UPDATE OR IGNORE tenant_environment_profile
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = tenant_environment_profile.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

UPDATE OR IGNORE framework_control_decisions
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = framework_control_decisions.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

UPDATE OR IGNORE tenant_framework_enrolments
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = tenant_framework_enrolments.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

UPDATE OR IGNORE evidence_artifacts
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = evidence_artifacts.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

UPDATE OR IGNORE evidence_policies
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = evidence_policies.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

UPDATE OR IGNORE evidence_exports
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = evidence_exports.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

UPDATE OR IGNORE policy_documents
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = policy_documents.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

UPDATE OR IGNORE poam_items
SET tenantId = (
  SELECT ct.client_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE ct.tenant_id = poam_items.tenantId AND c.deleted_at IS NULL
)
WHERE tenantId IN (
  SELECT ct.tenant_id FROM client_tenants ct
  JOIN clients c ON c.id = ct.client_id
  WHERE c.deleted_at IS NULL
);

-- Client Hub saved per-framework scopes under IDs that are not in the catalog
-- (`cis-m365`; SSP looked up `cmmc-2.0-l2`). Normalise them to the catalog IDs.
UPDATE OR IGNORE client_framework_scopes
SET framework_id = 'cis-m365-v6'
WHERE framework_id = 'cis-m365';

UPDATE OR IGNORE client_framework_scopes
SET framework_id = 'cmmc'
WHERE framework_id IN ('cmmc-2.0-l2', 'cmmc-l2');

INSERT OR IGNORE INTO schema_versions (version, appliedAt)
VALUES (154, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
