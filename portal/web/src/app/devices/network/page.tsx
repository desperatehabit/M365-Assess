"use client";

import React, { Suspense, type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { NetworkPostureConsole } from "../../../components/network-posture/NetworkPostureConsole";
import { RequireTenant } from "../../../components/shell/RequireTenant";
import { resolveTenantId, useCurrentTenantId } from "../../../lib/useCurrentTenant";

function NetworkPosturePageInner(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = resolveTenantId(searchParams.get("tenantId"), useCurrentTenantId());
  return (
    <RequireTenant tenantId={tenantId}>
      <NetworkPostureConsole key={tenantId} tenantId={tenantId} />
    </RequireTenant>
  );
}

export default function NetworkPosturePage(): ReactElement {
  return (
    <Suspense fallback={<div style={{ padding: "24px", color: "var(--text-soft)" }}>Loading network &amp; hypervisor posture...</div>}>
      <NetworkPosturePageInner />
    </Suspense>
  );
}
