"use client";

import React, { Suspense, use, type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { FrameworkWorksheet } from "../../../components/frameworks/FrameworkWorksheet";
import { usePermission } from "../../../components/PermissionGate";
import { RequireTenant } from "../../../components/shell/RequireTenant";
import { useCurrentClientScopeId } from "../../../lib/useCurrentClient";

const REMEDIATION_PLAN_PERMISSION = "Remediation.Plan";
const REMEDIATION_APPLY_PERMISSION = "Remediation.Apply";
const RUNS_WRITE_PERMISSION = "Tenant.Runs.ReadWrite";
const RUNS_CREATE_LEGACY_PERMISSION = "runs.create";

function FrameworkWorksheetInner({ frameworkId }: { readonly frameworkId: string }): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = useCurrentClientScopeId(searchParams.get("clientId") ?? searchParams.get("tenantId"));
  const canPlan = usePermission(REMEDIATION_PLAN_PERMISSION) === true;
  const canApply = usePermission(REMEDIATION_APPLY_PERMISSION) === true;
  const canWriteRuns = usePermission(RUNS_WRITE_PERMISSION) === true;
  const canCreateLegacyRuns = usePermission(RUNS_CREATE_LEGACY_PERMISSION) === true;
  const canCreateRun = canWriteRuns || canCreateLegacyRuns;

  return (
    <RequireTenant tenantId={tenantId}>
      <FrameworkWorksheet
        key={`${tenantId}:${frameworkId}`}
        tenantId={tenantId}
        frameworkId={frameworkId}
        canPlan={canPlan}
        canApply={canApply}
        canCreateRun={canCreateRun}
        enableRemediation
      />
    </RequireTenant>
  );
}

export default function FrameworkDetailPage({
  params,
}: {
  params?: Promise<{ frameworkId?: string }> | { frameworkId?: string };
} = {}): ReactElement {
  const resolved =
    params && typeof (params as Promise<{ frameworkId?: string }>).then === "function"
      ? use(params as Promise<{ frameworkId?: string }>)
      : (params as { frameworkId?: string } | undefined);
  const frameworkId = resolved?.frameworkId ?? "cis-controls-v8";

  return (
    <Suspense fallback={<div style={{ padding: "24px", color: "var(--text-soft)" }}>Loading framework worksheet...</div>}>
      <FrameworkWorksheetInner frameworkId={frameworkId} />
    </Suspense>
  );
}
