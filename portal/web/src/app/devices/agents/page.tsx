"use client";

import React, { Suspense, type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { AgentsConsole } from "../../../components/fleet-devices/AgentsConsole";
import { RequireTenant } from "../../../components/shell/RequireTenant";
import { useCurrentClientScopeId } from "../../../lib/useCurrentClient";

function AgentsPageInner(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = useCurrentClientScopeId(searchParams.get("clientId") ?? searchParams.get("tenantId"));
  return (
    <RequireTenant tenantId={tenantId}>
      <AgentsConsole key={tenantId} tenantId={tenantId} />
    </RequireTenant>
  );
}

export default function AgentsPage(): ReactElement {
  return (
    <Suspense fallback={<div style={{ padding: "24px", color: "var(--text-soft)" }}>Loading portal agents...</div>}>
      <AgentsPageInner />
    </Suspense>
  );
}
