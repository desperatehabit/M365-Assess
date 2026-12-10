"use client";

import React, { Suspense, type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { IntuneBaselinesConsole } from "../../../components/intune-baselines/IntuneBaselinesConsole";
import { RequireTenant } from "../../../components/shell/RequireTenant";
import { resolveTenantId, useCurrentTenantId } from "../../../lib/useCurrentTenant";

function IntuneCisBaselinesPageInner(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = resolveTenantId(searchParams.get("tenantId"), useCurrentTenantId());
  return (
    <RequireTenant tenantId={tenantId}>
      <IntuneBaselinesConsole key={tenantId} tenantId={tenantId} />
    </RequireTenant>
  );
}

export default function IntuneCisBaselinesPage(): ReactElement {
  return (
    <Suspense fallback={<div style={{ padding: "24px", color: "var(--text-soft)" }}>Loading Intune CIS &amp; STIG baselines...</div>}>
      <IntuneCisBaselinesPageInner />
    </Suspense>
  );
}
