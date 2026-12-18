"use client";

// Devices list page — EPIC-018 SPEC.md §3.1; T-0348.
// Nav: Intune → Device Management → Devices.
import React, { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  applyDestructiveDeviceAction,
  applyDeviceAction,
  fetchDevices,
  isPendingApproval,
  type DeviceActionResult,
  type DeviceItem,
} from "../../../lib/deviceApi";
import { DeviceFilters } from "../../../components/devices/DeviceFilters";
import { DeviceTable, type DeviceRowAction } from "../../../components/devices/DeviceTable";
import {
  DeviceActionDialogs,
  type DeviceActionDialogType,
} from "../../../components/devices/DeviceActionDialogs";
import { RequireTenant } from "../../../components/shell/RequireTenant";
import { resolveTenantId, useCurrentTenantId } from "../../../lib/useCurrentTenant";

const DIALOG_ACTIONS: ReadonlySet<DeviceRowAction> = new Set([
  "sync",
  "retire",
  "wipe",
  "fresh-start",
]);

function DevicesView({ tenantId }: { readonly tenantId: string }): React.ReactElement {
  const router = useRouter();
  const detailHref = (deviceId: string): string =>
    `/intune/devices/${encodeURIComponent(deviceId)}?tenantId=${encodeURIComponent(tenantId)}`;
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [platform, setPlatform] = useState("");
  const [compliance, setCompliance] = useState("");
  const [ownership, setOwnership] = useState("");
  const [lastCheckIn, setLastCheckIn] = useState("");
  const [encrypted, setEncrypted] = useState("");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<{ device: DeviceItem; action: DeviceActionDialogType } | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ kind: "applied" | "pending" | "failed"; text: string } | null>(
    null,
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const all: DeviceItem[] = [];
      let cursor: string | null = null;
      do {
        const page = await fetchDevices(tenantId, {
          platform: platform || undefined,
          compliance: compliance || undefined,
          ownership: ownership || undefined,
          lastCheckIn: (lastCheckIn || undefined) as "7d" | "30d" | "90d" | undefined,
          encrypted: encrypted === "" ? undefined : encrypted === "true",
          search: search || undefined,
          cursor,
          limit: 100,
        });
        all.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
      setDevices(all);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load devices.");
    } finally {
      setLoading(false);
    }
  }, [tenantId, platform, compliance, ownership, lastCheckIn, encrypted, search]);

  useEffect(() => {
    void load();
  }, [load]);

  function handleAction(action: DeviceRowAction, device: DeviceItem) {
    if (action === "view" || action === "bitlocker-key") {
      router.push(detailHref(device.id));
      return;
    }
    if (DIALOG_ACTIONS.has(action)) {
      setDialog({ device, action: action as DeviceActionDialogType });
    }
  }

  function handleView(device: DeviceItem) {
    router.push(detailHref(device.id));
  }

  async function handleConfirm(
    action: DeviceActionDialogType,
    reason: string,
    typedConfirmation: string,
  ): Promise<void> {
    if (!dialog) return;
    const device = dialog.device;
    let result: DeviceActionResult;
    try {
      result =
        action === "wipe" || action === "fresh-start"
          ? await applyDestructiveDeviceAction(tenantId, device.id, action, {
              deviceName: device.deviceName,
              reason,
              typedConfirmation,
            })
          : await applyDeviceAction(tenantId, device.id, action, reason);
    } catch (err: unknown) {
      // The server refused the action or the provider reported a failure (T-1003):
      // say so on the page, and rethrow so the dialog shows the reason too.
      const why = err instanceof Error ? err.message : String(err);
      setStatusMessage({ kind: "failed", text: `${action} failed on ${device.deviceName}: ${why}` });
      throw err;
    }
    setDialog(null);
    setStatusMessage(
      isPendingApproval(result)
        ? { kind: "pending", text: `${action} on ${device.deviceName} is pending a second approval.` }
        : { kind: "applied", text: `${action} applied to ${device.deviceName}.` },
    );
    void load();
  }

  return (
    <main style={{ padding: "24px", maxWidth: "1280px", margin: "0 auto" }}>
      <h1 style={{ fontSize: "24px", fontWeight: 700, marginBottom: "16px" }}>Devices</h1>
      {statusMessage && (
        <div
          role={statusMessage.kind === "failed" ? "alert" : "status"}
          data-state={statusMessage.kind}
          style={{
            marginBottom: "12px",
            fontSize: "13px",
            ...(statusMessage.kind === "failed" ? { color: "var(--danger-text)" } : {}),
          }}
        >
          {statusMessage.text}
        </div>
      )}
      <DeviceFilters
        platform={platform}
        compliance={compliance}
        ownership={ownership}
        lastCheckIn={lastCheckIn}
        encrypted={encrypted}
        search={search}
        onPlatformChange={setPlatform}
        onComplianceChange={setCompliance}
        onOwnershipChange={setOwnership}
        onLastCheckInChange={setLastCheckIn}
        onEncryptedChange={setEncrypted}
        onSearchChange={setSearch}
      />
      <div style={{ marginTop: "16px" }}>
        <DeviceTable
          devices={devices}
          loading={loading}
          error={error}
          onAction={handleAction}
          onView={handleView}
        />
      </div>

      {dialog && (
        <DeviceActionDialogs
          device={dialog.device}
          action={dialog.action}
          onConfirm={handleConfirm}
          onClose={() => setDialog(null)}
        />
      )}
    </main>
  );
}

export default function DevicesPage(): React.ReactElement {
  const searchParams = useSearchParams();
  const tenantId = resolveTenantId(searchParams.get("tenantId"), useCurrentTenantId());
  return (
    <RequireTenant tenantId={tenantId}>
      <DevicesView tenantId={tenantId} />
    </RequireTenant>
  );
}
