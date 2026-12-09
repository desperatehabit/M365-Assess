import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { openSqliteEnvironmentProfileRepository } from "./environment-profile-repository.js";

describe("SqliteEnvironmentProfileRepository (migration 0139)", () => {
  const handles: Array<{ close(): void }> = [];

  afterEach(() => {
    for (const h of handles.splice(0)) h.close();
  });

  it("returns undefined before a profile is saved and persists full stack + audit events on upsert", async () => {
    const repo = await openSqliteEnvironmentProfileRepository({ filename: ":memory:" });
    handles.push(repo);
    expect(repo.schemaVersion).toBeGreaterThanOrEqual(139);

    expect(await repo.getProfile("tenant-1")).toBeUndefined();

    const created = await repo.upsertProfile({
      tenantId: "tenant-1",
      surfaces: ["m365", "endpoint-windows", "server-linux", "hypervisor", "network", "wireless", "documentation"],
      endpointManagement: "hybrid",
      hasOnPremServers: true,
      serverOs: "linux",
      hypervisor: "vmware",
      firewallVendor: "sonicwall-fips",
      networkWirelessVendor: "aruba",
      officeCount: 3,
      regulatedFlags: ["hipaa", "cmmc-l2", "stig-servers"],
      notes: "HQ + 2 clinics, vSphere/vSAN cluster",
      updatedBy: "op-1",
      updatedAt: "2026-12-08T12:00:00.000Z",
    });

    expect(created).toEqual({
      tenantId: "tenant-1",
      surfaces: ["m365", "endpoint-windows", "server-linux", "hypervisor", "network", "wireless", "documentation"],
      endpointManagement: "hybrid",
      hasOnPremServers: true,
      serverOs: "linux",
      hypervisor: "vmware",
      firewallVendor: "sonicwall-fips",
      networkWirelessVendor: "aruba",
      officeCount: 3,
      regulatedFlags: ["hipaa", "cmmc-l2", "stig-servers"],
      notes: "HQ + 2 clinics, vSphere/vSAN cluster",
      updatedBy: "op-1",
      updatedAt: "2026-12-08T12:00:00.000Z",
    });

    const fetched = await repo.getProfile("tenant-1");
    expect(fetched).toEqual(created);

    const updated = await repo.upsertProfile({
      tenantId: "tenant-1",
      surfaces: ["m365", "endpoint-windows", "network", "wireless", "documentation"],
      endpointManagement: "intune-only",
      hasOnPremServers: false,
      serverOs: "none",
      hypervisor: "none",
      firewallVendor: "fortigate",
      networkWirelessVendor: "unifi",
      officeCount: 1,
      regulatedFlags: [],
      notes: "Migrated off on-prem",
      updatedBy: "op-2",
      updatedAt: "2026-12-09T12:00:00.000Z",
    });

    expect(updated.hasOnPremServers).toBe(false);
    expect(updated.firewallVendor).toBe("fortigate");
    expect(updated.updatedBy).toBe("op-2");

    // Verify audit events recorded both writes with before/after payloads.
    const rawDb = (repo as unknown as { db: Database.Database }).db;
    const events = rawDb
      .prepare("SELECT action, actorUserId, before, after FROM audit_events WHERE tenantId = ? ORDER BY timestamp")
      .all("tenant-1") as Array<{ action: string; actorUserId: string; before: string | null; after: string }>;
    expect(events).toHaveLength(2);
    expect(events[0].action).toBe("tenant.environment_profile.update");
    expect(events[0].before).toBeNull();
    expect(JSON.parse(events[0].after).firewallVendor).toBe("sonicwall-fips");
    expect(JSON.parse(events[1].before!).firewallVendor).toBe("sonicwall-fips");
    expect(JSON.parse(events[1].after).firewallVendor).toBe("fortigate");
  });
});
