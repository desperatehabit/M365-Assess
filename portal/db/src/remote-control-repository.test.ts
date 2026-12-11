import { describe, expect, it } from "vitest";
import { openSqliteRemoteControlRepository } from "./remote-control-repository.js";

describe("SqliteRemoteControlRepository (migration 0152)", () => {
  it("persists config, per-tenant policies, device links, audited sessions, and recording archive references", async () => {
    const repo = await openSqliteRemoteControlRepository({ filename: ":memory:" });
    try {
      expect(repo.schemaVersion).toBeGreaterThanOrEqual(152);
      expect(repo.getConfig()).toBeUndefined();

      const cfg = repo.upsertConfig({
        enabled: true,
        provider: "meshcentral",
        meshcentralUrl: "https://mesh.msp.example",
        meshcentralDomain: "",
        meshcentralLoginTokenKeyRef: "secret:meshcentral-login-key",
        meshcentralUser: "portal-broker",
        rustdeskServerUrl: "https://rustdesk.msp.example",
        tokenTtlSeconds: 300,
        defaultRecordSessions: true,
        updatedBy: "admin-1",
      });
      expect(cfg.enabled).toBe(true);
      expect(cfg.meshcentralLoginTokenKeyRef).toBe("secret:meshcentral-login-key");

      const policy = repo.upsertTenantPolicy({
        tenantId: "t-1",
        enabled: true,
        providerOverride: null,
        meshGroupId: "mesh//contoso-workstations",
        meshGroupName: "Contoso Workstations",
        allowAttended: true,
        allowUnattended: true,
        unattendedApprovedBy: "Jane Smith, COO",
        unattendedApprovedAt: "2026-12-11",
        recordSessions: true,
        requireReason: true,
        deploymentMethod: "intune",
        updatedBy: "admin-1",
      });
      expect(policy.allowUnattended).toBe(true);
      expect(policy.unattendedApprovedBy).toBe("Jane Smith, COO");

      const link = repo.upsertDeviceLink({
        tenantId: "t-1",
        deviceId: "dev-1",
        meshNodeId: "node//abc123",
        meshGroupId: "mesh//contoso-workstations",
        rustdeskId: "123456789",
        meshAgentVersion: "1.1.32",
        online: true,
        lastSeenAt: "2026-12-11T14:00:00Z",
        updatedBy: "admin-1",
      });
      expect(link.meshNodeId).toBe("node//abc123");
      expect(repo.listDeviceLinks("t-1")).toHaveLength(1);

      const session = repo.createSession({
        tenantId: "t-1",
        deviceId: "dev-1",
        hostname: "WKSTN-01",
        provider: "meshcentral",
        meshNodeId: "node//abc123",
        rustdeskId: null,
        mode: "attended",
        capability: "desktop",
        reason: "TICKET-4012 BitLocker troubleshooting",
        operatorUserId: "tech-1",
        recordingExpected: true,
      });
      expect(session.status).toBe("active");
      expect(repo.listSessions("t-1")).toHaveLength(1);

      const archived = repo.attachSessionRecording({
        tenantId: "t-1",
        sessionId: session.id,
        recordingArtifactId: "ev-rec-1",
        recordingFilename: "session-rc1.mcrec",
        recordingSha256: "b".repeat(64),
        recordingDurationSeconds: 185,
        actor: "tech-1",
      });
      expect(archived?.recordingArtifactId).toBe("ev-rec-1");
      expect(archived?.status).toBe("ended");
      expect(archived?.recordingDurationSeconds).toBe(185);
    } finally {
      repo.close();
    }
  });
});
