"use client";

import React, { Suspense, type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { FrameworksHub } from "../../components/frameworks/FrameworksHub";
import { RequireTenant } from "../../components/shell/RequireTenant";
import { resolveTenantId, useCurrentTenantId } from "../../lib/useCurrentTenant";

function FrameworksHubInner(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = resolveTenantId(searchParams.get("tenantId"), useCurrentTenantId());
  return (
    <RequireTenant tenantId={tenantId}>
      <FrameworksHub key={tenantId} tenantId={tenantId} />
    </RequireTenant>
  );
}

export default function FrameworksHubPage(): ReactElement {
  return (
    <Suspense fallback={<div style={{ padding: "24px", color: "var(--text-soft)" }}>Loading compliance frameworks...</div>}>
      <FrameworksHubInner />
    </Suspense>
  );
}
