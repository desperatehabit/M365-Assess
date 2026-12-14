"use client";

import React, { Suspense, type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { PoliciesConsole } from "../../components/policies/PoliciesConsole";
import { RequireTenant } from "../../components/shell/RequireTenant";
import { useCurrentClientScopeId } from "../../lib/useCurrentClient";

function PoliciesPageInner(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = useCurrentClientScopeId(searchParams.get("clientId") ?? searchParams.get("tenantId"));
  return (
    <RequireTenant tenantId={tenantId}>
      <PoliciesConsole key={tenantId} tenantId={tenantId} />
    </RequireTenant>
  );
}

export default function PoliciesPage(): ReactElement {
  return (
    <Suspense fallback={<div style={{ padding: "24px", color: "var(--text-soft)" }}>Loading security policies...</div>}>
      <PoliciesPageInner />
    </Suspense>
  );
}
