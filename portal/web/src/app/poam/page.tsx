"use client";

import React, { Suspense, type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { PoamConsole } from "../../components/poam/PoamConsole";
import { RequireTenant } from "../../components/shell/RequireTenant";
import { useCurrentClientScopeId } from "../../lib/useCurrentClient";

function PoamPageInner(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = useCurrentClientScopeId(searchParams.get("clientId") ?? searchParams.get("tenantId"));
  const frameworkId = searchParams.get("frameworkId") ?? "";
  const controlId = searchParams.get("controlId") ?? "";
  return (
    <RequireTenant tenantId={tenantId}>
      <PoamConsole
        key={`${tenantId}:${frameworkId}:${controlId}`}
        tenantId={tenantId}
        initialFrameworkId={frameworkId}
        initialControlId={controlId}
      />
    </RequireTenant>
  );
}

export default function PoamPage(): ReactElement {
  return (
    <Suspense fallback={<div style={{ padding: "24px", color: "var(--text-soft)" }}>Loading POA&amp;M register...</div>}>
      <PoamPageInner />
    </Suspense>
  );
}
