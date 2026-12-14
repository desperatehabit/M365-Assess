"use client";

// CMMC Level 2 SSP questionnaire & guided remediation workspace (see components/ssp).
import { useSearchParams } from "next/navigation";
import type { ReactElement } from "react";
import { usePermission } from "../../components/PermissionGate";
import { RequireTenant } from "../../components/shell/RequireTenant";
import { SspQuestionnaire } from "../../components/ssp/SspQuestionnaire";
import { useCurrentClientScopeId } from "../../lib/useCurrentClient";

const REMEDIATION_PLAN_PERMISSION = "Remediation.Plan";
const REMEDIATION_APPLY_PERMISSION = "Remediation.Apply";
const RUNS_WRITE_PERMISSION = "Tenant.Runs.ReadWrite";
const RUNS_CREATE_LEGACY_PERMISSION = "runs.create";

export default function SspPage(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = useCurrentClientScopeId(searchParams.get("clientId") ?? searchParams.get("tenantId"));
  const canPlan = usePermission(REMEDIATION_PLAN_PERMISSION) === true;
  const canApply = usePermission(REMEDIATION_APPLY_PERMISSION) === true;
  const canWriteRuns = usePermission(RUNS_WRITE_PERMISSION) === true;
  const canCreateLegacyRuns = usePermission(RUNS_CREATE_LEGACY_PERMISSION) === true;
  const canCreateRun = canWriteRuns || canCreateLegacyRuns;

  return (
    <RequireTenant tenantId={tenantId}>
      <SspQuestionnaire
        key={tenantId}
        tenantId={tenantId}
        canPlan={canPlan}
        canApply={canApply}
        canCreateRun={canCreateRun}
        enableRemediation
      />
    </RequireTenant>
  );
}
