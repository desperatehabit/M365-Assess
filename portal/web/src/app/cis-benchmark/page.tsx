"use client";

// CIS Microsoft 365 benchmark worksheet for the selected tenant (see components/cis-benchmark).
import { useSearchParams } from "next/navigation";
import type { ReactElement } from "react";
import { CisWorksheet } from "../../components/cis-benchmark/CisWorksheet";
import { RequireTenant } from "../../components/shell/RequireTenant";
import { resolveTenantId, useCurrentTenantId } from "../../lib/useCurrentTenant";

export default function CisBenchmarkPage(): ReactElement {
  const searchParams = useSearchParams();
  const tenantId = resolveTenantId(searchParams.get("tenantId"), useCurrentTenantId());
  return (
    <RequireTenant tenantId={tenantId}>
      <CisWorksheet tenantId={tenantId} />
    </RequireTenant>
  );
}
