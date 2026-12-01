"use client";

// Bulk Membership Page — Identity Management -> Administration -> Groups -> [id] -> Bulk (EPIC-014 SPEC.md §3.3; T-0268).
import React, { useMemo } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { RequireTenant } from "../../../../../components/shell/RequireTenant";
import { resolveTenantId, useCurrentTenantId } from "../../../../../lib/useCurrentTenant";
import { lookupResolvedDirectoryObject, useResolvedDirectoryIds } from "../../../../../lib/directoryApi";
import { BulkMembershipWizard } from "../../../../../components/groups/BulkMembershipWizard";

function BulkMembershipView({ tenantId }: { readonly tenantId: string }): React.ReactElement {
  const router = useRouter();
  const params = useParams();

  const searchParams = useSearchParams();

  const groupId = String(params.id || "");
  // The row's "Manage owners" action opens this page with ?role=owners.
  const initialRole = searchParams.get("role") === "owners" ? "owners" : "members";

  const groupIds = useMemo(() => (groupId ? [groupId] : []), [groupId]);
  const resolved = useResolvedDirectoryIds(tenantId, groupIds, { types: ["group"] });
  const resolvedGroup = groupId ? lookupResolvedDirectoryObject(resolved, groupId) : undefined;
  const groupDisplayName = resolvedGroup?.displayName;

  return (
    <div style={{ padding: "24px", display: "flex", flexDirection: "column", gap: "20px" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <div style={{ fontSize: "12px", color: "var(--muted)" }}>
          Identity Management &gt; Administration &gt; Groups &gt;{" "}
          <span title={groupId}>{groupDisplayName || groupId}</span> &gt; Bulk Membership
        </div>
        <h1 style={{ fontSize: "24px", fontWeight: 700, margin: 0, color: "var(--text)" }}>
          Bulk Membership Operations
        </h1>
      </div>

      <BulkMembershipWizard
        tenantId={tenantId}
        groupId={groupId}
        groupName={groupDisplayName}
        initialRole={initialRole}
        onDone={() => {
          router.push(`/identity/groups?tenantId=${encodeURIComponent(tenantId)}`);
        }}
      />
    </div>
  );
}

export default function BulkMembershipPage(): React.ReactElement {
  const searchParams = useSearchParams();
  const tenantId = resolveTenantId(searchParams.get("tenantId"), useCurrentTenantId());
  return (
    <RequireTenant tenantId={tenantId}>
      <BulkMembershipView tenantId={tenantId} />
    </RequireTenant>
  );
}
