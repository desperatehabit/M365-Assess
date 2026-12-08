"use client";

// Remediation plan page (EPIC-006 SPEC.md §3.2, T-0112). Resolves the tenant
// (?tenantId= wins over the shell's tenant selector), optional plan/run from the
// query string, and caller permissions (plan, apply, re-assess), then renders RemediationView.

import React, { type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { usePermission } from "../../components/PermissionGate";
import { RemediationView } from "../../components/remediation/RemediationView";
import { RequireTenant } from "../../components/shell/RequireTenant";
import { resolveTenantId, useCurrentTenantId } from "../../lib/useCurrentTenant";

/** The permission the apply route requires (bff/src/routes/remediation.ts). */
const REMEDIATION_APPLY_PERMISSION = "Remediation.Apply";
/** The permission generating a plan and storing its inputs require. */
const REMEDIATION_PLAN_PERMISSION = "Remediation.Plan";
const RUNS_WRITE_PERMISSION = "Tenant.Runs.ReadWrite";
const RUNS_CREATE_LEGACY_PERMISSION = "runs.create";

export default function RemediationPage(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = resolveTenantId(searchParams?.get("tenantId"), useCurrentTenantId());
  const canApply = usePermission(REMEDIATION_APPLY_PERMISSION) === true;
  const canPlan = usePermission(REMEDIATION_PLAN_PERMISSION) === true;
  const canWriteRuns = usePermission(RUNS_WRITE_PERMISSION) === true;
  const canCreateLegacyRuns = usePermission(RUNS_CREATE_LEGACY_PERMISSION) === true;
  const canCreateRun = canWriteRuns || canCreateLegacyRuns;

  return (
    <RequireTenant tenantId={tenantId}>
      <RemediationView
        key={tenantId}
        tenantId={tenantId}
        planId={searchParams?.get("planId") ?? ""}
        runId={searchParams?.get("runId") ?? ""}
        canApply={canApply}
        canPlan={canPlan}
        canCreateRun={canCreateRun}
      />
    </RequireTenant>
  );
}
