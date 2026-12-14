"use client";

import React, { Suspense, type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { AllDevicesConsole } from "../../../components/fleet-devices/AllDevicesConsole";
import { RequireTenant } from "../../../components/shell/RequireTenant";
import { useCurrentClientScopeId } from "../../../lib/useCurrentClient";

function AllDevicesPageInner(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = useCurrentClientScopeId(searchParams.get("clientId") ?? searchParams.get("tenantId"));
  return (
    <RequireTenant tenantId={tenantId}>
      <AllDevicesConsole key={tenantId} tenantId={tenantId} />
    </RequireTenant>
  );
}

export default function AllDevicesPage(): ReactElement {
  return (
    <Suspense fallback={<div style={{ padding: "24px", color: "var(--text-soft)" }}>Loading unified fleet inventory...</div>}>
      <AllDevicesPageInner />
    </Suspense>
  );
}
