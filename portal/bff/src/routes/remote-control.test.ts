import { describe, expect, it } from "vitest";
import { openSqliteRemoteControlRepository } from "@m365-assess/db";
import { createHash } from "node:crypto";
import {
  buildMeshAgentDeployScripts,
  buildMeshCentralEmbedUrl,
  buildRustDeskFallbackUrl,
  createMeshCentralLoginToken,
  verifyMeshCentralLoginToken,
} from "../domain/remote-control/meshcentral.js";
import { AppError } from "../errors.js";
import { ALL_TENANTS } from "../rbac/scope.js";
import type { RequestContext, Route } from "../server.js";
import {
  createRemoteControlRoutes,
  RC_CONFIG_PATH,
  RC_DEVICE_LAUNCH_PATH,
  RC_DEVICE_LINK_PATH,
  RC_SESSION_END_PATH,
  RC_SESSION_RECORDING_PATH,
  RC_TENANT_DEPLOY_SCRIPT_PATH,
  RC_TENANT_POLICY_PATH,
  RC_TENANT_SESSIONS_PATH,
  REMOTE_CONTROL_PERMISSIONS,
} from "./remote-control.js";

function ctxOf(params: Record<string, string>, body?: unknown, query = new URLSearchParams()): RequestContext {
  return {
    method: "POST",
    path: "/",
    params,
    query,
    headers: {},
    body,
  } as unknown as RequestContext;
}

describe("MeshCentral token broker & remote-control routes (ADR-0021)", () => {
  it("mints and verifies AES-256-GCM MeshCentral login tokens, embed URLs, RustDesk fallback links, and Intune/RMM deploy scripts", () => {
    const keyHex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const token = createMeshCentralLoginToken({
      keyMaterial: keyHex,
      meshUser: "portal-broker",
      meshDomain: "msp",
      nowEpochSeconds: 1_765_480_000,
    });
    const decoded = verifyMeshCentralLoginToken(token, keyHex);
    expect(decoded).toEqual({
      a: 3,
      u: "user/msp/portal-broker",
      time: 1_765_480_000,
    });

    const attendedUrl = buildMeshCentralEmbedUrl({
      meshcentralUrl: "https://mesh.msp.example/",
      token,
      meshNodeId: "node//abc123",
      capability: "desktop",
      mode: "attended",
    });
    expect(attendedUrl).toContain("https://mesh.msp.example/?");
    expect(attendedUrl).toContain("viewmode=11");
    expect(attendedUrl).toContain("hide=31");
    expect(attendedUrl).toContain("consent=1");

    const unattendedTerminalUrl = buildMeshCentralEmbedUrl({
      meshcentralUrl: "https://mesh.msp.example",
      token,
      meshNodeId: "node//abc123",
      capability: "terminal",
      mode: "unattended",
    });
    expect(unattendedTerminalUrl).toContain("viewmode=12");
    expect(unattendedTerminalUrl).not.toContain("consent=1");

    expect(buildRustDeskFallbackUrl("987654321")).toBe("rustdesk://connection/new/987654321");

    const scripts = buildMeshAgentDeployScripts({
      tenantId: "t-1",
      deploymentMethod: "intune",
      meshcentralUrl: "https://mesh.msp.example",
      meshGroupId: "mesh//contoso",
    });
    expect(scripts.windowsPowerShellScript).toContain("MeshAgent64.exe");
    expect(scripts.windowsPowerShellScript).toContain(encodeURIComponent("mesh//contoso"));
    expect(scripts.intuneDetectionScript).toContain("Mesh Agent");
  });

  it("enforces fail-closed gates, unattended client opt-in, cross-tenant group isolation, and Evidence Locker recording archive", async () => {
    const repo = await openSqliteRemoteControlRepository({ filename: ":memory:" });
    try {
      const secrets = new Map<string, string>();
      const archivedEvidence: Array<Record<string, unknown>> = [];
      let currentCaller = {
        userId: "admin-1",
        permissions: [
          REMOTE_CONTROL_PERMISSIONS.read,
          REMOTE_CONTROL_PERMISSIONS.connect,
          REMOTE_CONTROL_PERMISSIONS.admin,
        ],
        tenantScope: ALL_TENANTS,
      };

      const routes = createRemoteControlRoutes({
        repo,
        devices: { getDeviceHostname: async () => "WKSTN-01" },
        credentialStore: {
          readSecret: async (k) => secrets.get(k) ?? null,
          writeSecret: async (k, v) => {
            secrets.set(k, v);
          },
          deleteSecret: async (k) => {
            secrets.delete(k);
          },
        },
        evidenceStore: {
          createArtifact: async (a: any) => {
            const id = `ev-rc-${archivedEvidence.length + 1}`;
            archivedEvidence.push({ id, ...a });
            return { id, ...a };
          },
        } as any,
        evidenceBlobs: {
          putBlob: async (_tid: string, buf: Buffer) => ({
            sha256: createHash("sha256").update(buf).digest("hex"),
            sizeBytes: buf.byteLength,
            storageRef: "blob://rc-rec",
          }),
        } as any,
        resolveCaller: () => currentCaller,
        now: () => "2026-12-11T15:00:00.000Z",
      });

      const find = (method: string, path: string): Route =>
        routes.find((r) => r.method === method && r.path === path)!;

      // 1. Launching fails closed while globally disabled
      await expect(
        find("POST", RC_DEVICE_LAUNCH_PATH).handler(
          ctxOf({ tenantId: "t-1", deviceId: "dev-1" }, { mode: "attended", capability: "desktop", reason: "TICKET-1" }),
        ),
      ).rejects.toThrow(AppError);

      // 2. Configure global MeshCentral with inline secret stored only in OS credential store
      const cfgRes = await find("PUT", RC_CONFIG_PATH).handler(
        ctxOf(
          {},
          {
            enabled: true,
            provider: "meshcentral",
            meshcentralUrl: "https://mesh.msp.example",
            loginTokenKeySecret: "a".repeat(64),
          },
        ),
      );
      expect(cfgRes.status).toBe(200);
      expect(secrets.get("remote-control:meshcentral:login-token-key")).toBe("a".repeat(64));

      // 3. Still fails closed while tenant policy is disabled (off by default)
      await expect(
        find("POST", RC_DEVICE_LAUNCH_PATH).handler(
          ctxOf({ tenantId: "t-1", deviceId: "dev-1" }, { mode: "attended", capability: "desktop", reason: "TICKET-1" }),
        ),
      ).rejects.toThrow(AppError);

      // 4. Enabling unattended without client approver fails validation (400)
      await expect(
        find("PUT", RC_TENANT_POLICY_PATH).handler(
          ctxOf({ tenantId: "t-1" }, { enabled: true, allowUnattended: true }),
        ),
      ).rejects.toThrow(AppError);

      // 5. Enable tenant with attended-only first (unattended = false)
      const polRes = await find("PUT", RC_TENANT_POLICY_PATH).handler(
        ctxOf(
          { tenantId: "t-1" },
          {
            enabled: true,
            meshGroupId: "mesh//tenant-1",
            meshGroupName: "Tenant 1 Devices",
            allowAttended: true,
            allowUnattended: false,
            recordSessions: true,
            deploymentMethod: "intune",
          },
        ),
      );
      expect(polRes.status).toBe(200);

      // 6. Cross-tenant meshGroupId rejected (403)
      await expect(
        find("PUT", RC_DEVICE_LINK_PATH).handler(
          ctxOf(
            { tenantId: "t-1", deviceId: "dev-1" },
            { meshNodeId: "node//1234", meshGroupId: "mesh//other-tenant" },
          ),
        ),
      ).rejects.toThrow(AppError);

      // 7. Valid device link (MeshCentral + RustDesk fallback)
      const linkRes = await find("PUT", RC_DEVICE_LINK_PATH).handler(
        ctxOf(
          { tenantId: "t-1", deviceId: "dev-1" },
          { meshNodeId: "node//1234", rustdeskId: "555111222" },
        ),
      );
      expect(linkRes.status).toBe(200);

      // 8. Unattended launch blocked (403) while unattended opt-in is false
      await expect(
        find("POST", RC_DEVICE_LAUNCH_PATH).handler(
          ctxOf({ tenantId: "t-1", deviceId: "dev-1" }, { mode: "unattended", capability: "desktop", reason: "TICKET-1" }),
        ),
      ).rejects.toThrow(AppError);

      // 9. Attended MeshCentral launch succeeds and mints brokered embed URL
      const launchRes = await find("POST", RC_DEVICE_LAUNCH_PATH).handler(
        ctxOf(
          { tenantId: "t-1", deviceId: "dev-1" },
          { mode: "attended", capability: "desktop", reason: "TICKET-1042 User assistance" },
        ),
      );
      expect(launchRes.status).toBe(201);
      const launched = launchRes.body as any;
      expect(launched.embeddable).toBe(true);
      expect(launched.consentRequired).toBe(true);
      expect(launched.launchUrl).toContain("https://mesh.msp.example/?");
      expect(launched.launchUrl).toContain("consent=1");

      // 10. RustDesk fallback launch returns non-embeddable deep link
      const rdRes = await find("POST", RC_DEVICE_LAUNCH_PATH).handler(
        ctxOf(
          { tenantId: "t-1", deviceId: "dev-1" },
          { mode: "attended", capability: "desktop", provider: "rustdesk", reason: "Fallback test" },
        ),
      );
      expect(rdRes.status).toBe(201);
      expect((rdRes.body as any).embeddable).toBe(false);
      expect((rdRes.body as any).launchUrl).toBe("rustdesk://connection/new/555111222");

      // 11. Archive recording into Evidence Locker (SHA-256 mismatch rejected, valid upload succeeds)
      const recBytes = Buffer.from("MCREC-BINARY-FRAME-DATA");
      const recSha = createHash("sha256").update(recBytes).digest("hex");
      await expect(
        find("POST", RC_SESSION_RECORDING_PATH).handler(
          ctxOf(
            { tenantId: "t-1", sessionId: launched.session.id },
            {
              filename: "session.mcrec",
              contentBase64: recBytes.toString("base64"),
              expectedSha256: "f".repeat(64),
            },
          ),
        ),
      ).rejects.toThrow(AppError);

      const recRes = await find("POST", RC_SESSION_RECORDING_PATH).handler(
        ctxOf(
          { tenantId: "t-1", sessionId: launched.session.id },
          {
            filename: "session.mcrec",
            mediaType: "application/octet-stream",
            contentBase64: recBytes.toString("base64"),
            expectedSha256: recSha,
            durationSeconds: 142,
          },
        ),
      );
      expect(recRes.status).toBe(201);
      expect((recRes.body as any).artifactId).toBe("ev-rc-1");
      expect((recRes.body as any).session.status).toBe("ended");
      expect(archivedEvidence).toHaveLength(1);

      // 12. End second session + list sessions + fetch deploy script
      const endRes = await find("POST", RC_SESSION_END_PATH).handler(
        ctxOf({ tenantId: "t-1", sessionId: (rdRes.body as any).session.id }, { status: "revoked" }),
      );
      expect(endRes.status).toBe(200);
      expect((endRes.body as any).session.status).toBe("revoked");

      const listRes = await find("GET", RC_TENANT_SESSIONS_PATH).handler(ctxOf({ tenantId: "t-1" }));
      expect((listRes.body as any).items).toHaveLength(2);

      const scriptRes = await find("GET", RC_TENANT_DEPLOY_SCRIPT_PATH).handler(ctxOf({ tenantId: "t-1" }));
      expect((scriptRes.body as any).windowsPowerShellScript).toContain("MeshAgent64.exe");

      // 13. Read-only caller cannot launch a session (separate Connect permission required)
      currentCaller = {
        userId: "reader-1",
        permissions: [REMOTE_CONTROL_PERMISSIONS.read],
        tenantScope: ALL_TENANTS,
      };
      await expect(
        find("POST", RC_DEVICE_LAUNCH_PATH).handler(
          ctxOf({ tenantId: "t-1", deviceId: "dev-1" }, { mode: "attended", capability: "desktop", reason: "No perm" }),
        ),
      ).rejects.toThrow(AppError);
    } finally {
      repo.close();
    }
  });
});
