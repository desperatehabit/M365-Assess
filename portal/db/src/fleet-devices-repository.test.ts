import { describe, expect, it } from "vitest";
import { SqliteFleetDevicesRepository } from "./fleet-devices-repository.js";

describe("SqliteFleetDevicesRepository (migration 0144)", () => {
  it("reconciles cross-source devices by serial and hostname without duplicating", () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const fromIntune = repo.upsertDeviceFromSource({
        tenantId: "tenant-1",
        source: "intune",
        externalId: "intune-dev-1",
        kind: "workstation",
        platform: "windows",
        hostname: "WKSTN-01.contoso.example",
        serial: "SN-ABC-001",
        osName: "Windows 11 Pro",
        osVersion: "10.0.26100",
        actor: "sync",
        timestamp: "2026-12-09T10:00:00.000Z",
      });

      const fromNinja = repo.upsertDeviceFromSource({
        tenantId: "tenant-1",
        source: "ninjaone",
        externalId: "ninja-99",
        connectionId: "conn-1",
        kind: "workstation",
        platform: "windows",
        hostname: "WKSTN-01.contoso.example",
        serial: "sn-abc-001",
        ipAddress: "192.0.2.15",
        actor: "sync",
        timestamp: "2026-12-09T11:00:00.000Z",
      });

      expect(fromNinja.id).toBe(fromIntune.id);
      expect(fromNinja.sources).toHaveLength(2);
      expect(fromNinja.sources.map((s) => s.source).sort()).toEqual(["intune", "ninjaone"]);
      expect(fromNinja.ipAddress).toBe("192.0.2.15");
      expect(fromNinja.osVersion).toBe("10.0.26100");
      expect(repo.listDevices("tenant-1")).toHaveLength(1);
    } finally {
      repo.close();
    }
  });

  it("records posture facts, manages RMM connections/maps, and enforces enrolment token limits", () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const conn = repo.upsertConnection({
        vendor: "ninjaone",
        displayName: "Primary NinjaOne",
        baseUrl: "https://app.ninjarmm.example",
        secretRef: "keystore://rmm/ninja-1",
        actor: "admin@contoso.example",
      });
      expect(conn.vendor).toBe("ninjaone");
      expect(conn.dispatchEnabled).toBe(false);

      const maps = repo.replaceClientMaps(
        conn.id,
        [
          {
            externalOrgId: "org-100",
            externalOrgName: "Contoso Example",
            tenantId: "tenant-1",
            role: "both",
            confidenceNote: "Exact domain match",
          },
        ],
        "admin@contoso.example",
      );
      expect(maps).toHaveLength(1);

      const assignments = repo.replaceSourceAssignments(
        "tenant-1",
        [
          { role: "endpoint", source: "intune", enabled: true },
          { role: "endpoint", source: "ninjaone", connectionId: conn.id, enabled: true },
        ],
        "admin@contoso.example",
      );
      expect(assignments).toHaveLength(2);

      const token = repo.createEnrolmentToken({
        tenantId: "tenant-1",
        label: "Pilot Windows Agents",
        tokenHash: "hash-token-1",
        maxUses: 1,
        expiresAt: "2026-12-31T00:00:00.000Z",
        actor: "admin@contoso.example",
        timestamp: "2026-12-09T10:00:00.000Z",
      });
      expect(token.uses).toBe(0);

      // First consume succeeds; second exceeds maxUses.
      const consumed1 = repo.consumeEnrolmentToken("hash-token-1", "2026-12-09T10:05:00.000Z");
      expect(consumed1?.uses).toBe(1);
      const consumed2 = repo.consumeEnrolmentToken("hash-token-1", "2026-12-09T10:06:00.000Z");
      expect(consumed2).toBeNull();

      const dev = repo.upsertDeviceFromSource({
        tenantId: "tenant-1",
        source: "agent",
        externalId: "agent-host-1",
        kind: "server",
        platform: "linux",
        hostname: "app-01.contoso.example",
        actor: "agent",
      });

      const fact = repo.recordFact({
        deviceId: dev.id,
        tenantId: "tenant-1",
        factKind: "ssh-hardening",
        checkId: "LNX-SSH-001",
        status: "pass",
        summary: "PermitRootLogin=no, PasswordAuthentication=no",
        source: "agent",
        observedAt: "2026-12-09T12:00:00.000Z",
      });
      expect(fact.checkId).toBe("LNX-SSH-001");

      const agent = repo.registerAgent({
        deviceId: dev.id,
        tenantId: "tenant-1",
        version: "0.1.0",
        credentialHash: "hash-secret-1",
      });
      expect(agent.state).toBe("active");
      expect(repo.getAgentByCredentialHash("hash-secret-1")?.id).toBe(agent.id);

      const updatedRole = repo.setAgentRole("tenant-1", agent.id, "collector", "admin@contoso.example");
      expect(updatedRole?.role).toBe("collector");

      const revoked = repo.revokeAgent("tenant-1", agent.id, "admin@contoso.example");
      expect(revoked?.state).toBe("revoked");
      expect(revoked?.revokedAt).not.toBeNull();

      // Phase 7A: Approved script allow-list & dispatches (migration 0147)
      const scripts = repo.upsertRmmScripts(conn.id, [
        { externalScriptId: "700", name: "Enable BitLocker", description: "Hardening script" },
      ]);
      expect(scripts).toHaveLength(1);
      expect(scripts[0]!.approved).toBe(false);

      const approved = repo.setRmmScriptApproval(conn.id, scripts[0]!.id, true, "admin@contoso.example");
      expect(approved?.approved).toBe(true);

      const dispatch = repo.createRmmDispatch({
        tenantId: "tenant-1",
        deviceId: dev.id,
        connectionId: conn.id,
        scriptId: scripts[0]!.id,
        externalDeviceId: "ext-1",
        externalScriptId: "700",
        runRef: "run-1",
        params: {},
        state: "succeeded",
        output: "OK",
        evidenceArtifactId: "ev-1",
        requestedBy: "admin@contoso.example",
      });
      expect(dispatch.evidenceArtifactId).toBe("ev-1");
      expect(repo.listRmmDispatches("tenant-1", dev.id)).toHaveLength(1);
    } finally {
      repo.close();
    }
  });
});
