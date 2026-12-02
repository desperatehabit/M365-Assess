"use client";

// CIS Microsoft 365 benchmark worksheet for the selected tenant (see components/cis-benchmark).
import { useSearchParams } from "next/navigation";
import type { ReactElement } from "react";
import { CisWorksheet } from "../../components/cis-benchmark/CisWorksheet";
import { usePermission } from "../../components/PermissionGate";
import { RequireTenant } from "../../components/shell/RequireTenant";
import { resolveTenantId, useCurrentTenantId } from "../../lib/useCurrentTenant";

const REMEDIATION_PLAN_PERMISSION = "Remediation.Plan";
const REMEDIATION_APPLY_PERMISSION = "Remediation.Apply";
const RUNS_CREATE_PERMISSION = "runs.create";

export default function CisBenchmarkPage(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = resolveTenantId(searchParams.get("tenantId"), useCurrentTenantId());
  const canPlan = usePermission(REMEDIATION_PLAN_PERMISSION) === true;
  const canApply = usePermission(REMEDIATION_APPLY_PERMISSION) === true;
  const canCreateRun = usePermission(RUNS_CREATE_PERMISSION) === true;
  return (
    <RequireTenant tenantId={tenantId}>
      <CisWorksheet
        tenantId={tenantId}
        canPlan={canPlan}
        canApply={canApply}
        canCreateRun={canCreateRun}
        enableRemediation
      />
    </RequireTenant>
  );
}
