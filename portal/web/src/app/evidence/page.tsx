"use client";

import React, { Suspense, type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { EvidenceLocker } from "../../components/evidence/EvidenceLocker";
import { RequireTenant } from "../../components/shell/RequireTenant";
import { resolveTenantId, useCurrentTenantId } from "../../lib/useCurrentTenant";

function EvidenceLockerInner(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = resolveTenantId(searchParams.get("tenantId"), useCurrentTenantId());
  const frameworkId = searchParams.get("frameworkId") ?? "";
  const controlId = searchParams.get("controlId") ?? "";
  return (
    <RequireTenant tenantId={tenantId}>
      <EvidenceLocker
        key={`${tenantId}:${frameworkId}:${controlId}`}
        tenantId={tenantId}
        initialFrameworkId={frameworkId}
        initialControlId={controlId}
      />
    </RequireTenant>
  );
}

export default function EvidencePage(): ReactElement {
  return (
    <Suspense fallback={<div style={{ padding: "24px", color: "var(--text-soft)" }}>Loading Evidence Locker...</div>}>
      <EvidenceLockerInner />
    </Suspense>
  );
}
