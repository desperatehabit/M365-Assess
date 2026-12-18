import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntuneBaselinesConsole } from "./IntuneBaselinesConsole";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("IntuneBaselinesConsole", () => {
  it("renders packages, ring deployments, readbacks, and expiring exceptions", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/intune-baselines/packages")) {
        return mockJsonResponse({
          items: [
            {
              id: "pkg-1",
              name: "Synthetic Windows 11 CIS L1",
              sourceKind: "cis-intune-build-kit",
              benchmarkVersion: "3.0.1",
              platform: "windows10",
              level: "L1",
              schemaVersion: "1.0.0",
              sha256: "abcdef1234567890",
              sourceName: "synthetic.json",
              policyCount: 2,
              settingCount: 14,
              warnings: [],
              importedBy: "admin@contoso.example",
              importedAt: "2026-12-09T12:00:00.000Z",
              createdAt: "2026-12-09T12:00:00.000Z",
            },
          ],
        });
      }
      if (url.includes("/intune-baselines/deployments")) {
        return mockJsonResponse({
          items: [
            {
              id: "dep-1",
              tenantId: "tenant-1",
              packageId: "pkg-1",
              packageName: "Synthetic Windows 11 CIS L1",
              stage: "pilot",
              state: "active",
              pilotGroupId: "grp-pilot",
              pilotGroupName: "IT Pilot",
              broadGroupId: "grp-broad",
              broadGroupName: "Staff Devices",
              policyIds: ["p1"],
              conflictSummary: [],
              stageHistory: [],
              rollbackReason: null,
              rolledBackBy: null,
              rolledBackAt: null,
              createdBy: "admin@contoso.example",
              createdAt: "2026-12-09T12:05:00.000Z",
              updatedBy: "admin@contoso.example",
              updatedAt: "2026-12-09T12:05:00.000Z",
            },
          ],
        });
      }
      if (url.includes("/intune-baselines/drift/sync")) {
        return mockJsonResponse({
          driftRun: {
            id: "dr-1",
            tenantId: "tenant-1",
            packageId: "pkg-1",
            deploymentId: null,
            comparedAt: "2026-12-10T15:05:00.000Z",
            matchBy: "Name",
            summary: { aligned: 2, drifted: 0, missing: 0, extra: 0, waived: 0, policiesCompared: 1, policiesMissing: 0, livePoliciesUnmatched: 0, identical: true },
            policies: [],
            findings: [],
            controlFindings: [],
            evidenceArtifactId: "ev-1",
            recordedBy: "admin@contoso.example",
            createdAt: "2026-12-10T15:05:00.000Z",
          },
          devicesCount: 3,
          livePolicyCount: 5,
          rollupFindings: [],
          warnings: [],
        }, 201);
      }
      if (url.includes("/intune-baselines/drift")) {
        return mockJsonResponse({
          items: [],
          rollupFindings: [
            {
              checkId: "WIN-DISK-001",
              status: "Pass",
              source: "intune",
              collector: "IntuneBaseline",
              currentValue: "1 aligned, 0 drifted, 0 missing, 0 waived",
              recommendedValue: "All Intune CIS/STIG baseline settings aligned",
              collectedAt: "2026-12-09T12:10:00.000Z",
            },
          ],
        });
      }
      if (url.includes("/intune-baselines/devices")) {
        return mockJsonResponse({ items: [] });
      }
      if (url.includes("/intune-baselines/preview")) {
        return mockJsonResponse({
          tenantId: "tenant-1",
          packageId: "pkg-1",
          packageName: "Synthetic Windows 11 CIS L1",
          previewedAt: "2026-12-10T15:00:00.000Z",
          livePolicyCount: 5,
          canDeploy: false,
          conflicts: [
            {
              policyKey: "win-bitlocker",
              existingPolicyName: "Existing BitLocker Policy",
              severity: "conflict",
              message: "Live policy already exists",
            },
          ],
          policyDiffs: [],
          warnings: [],
        });
      }
      if (url.includes("/intune-baselines/exceptions")) {
        return mockJsonResponse({
          items: [
            {
              id: "exc-1",
              tenantId: "tenant-1",
              packageId: "pkg-1",
              policyKey: null,
              settingKey: null,
              checkId: "WIN-LOCK-001",
              groupId: null,
              groupName: "Kiosks",
              reason: "Digital signage display",
              expiresAt: "2027-06-01T00:00:00.000Z",
              revokedAt: null,
              revokedBy: null,
              createdBy: "admin@contoso.example",
              createdAt: "2026-12-09T12:00:00.000Z",
              active: true,
              expired: false,
            },
          ],
        });
      }
      return mockJsonResponse({});
    });

    render(<IntuneBaselinesConsole tenantId="tenant-1" fetcher={fetcher} />);

    await waitFor(() => {
      expect(screen.getByText("Synthetic Windows 11 CIS L1")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("tab", { name: /Ring Deployments/i }));
    expect(screen.getByText(/Advance to broad/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Preview Live Conflicts/i }));
    await waitFor(() => {
      expect(screen.getByText(/Pre-Deploy Conflict Preview/i)).toBeTruthy();
      expect(screen.getByText(/Existing BitLocker Policy/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("tab", { name: /Readback & Devices/i }));
    expect(screen.getByText("WIN-DISK-001")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Run Live Intune Readback/i }));
    await waitFor(() => {
      expect(screen.getByText(/Live Intune readback complete/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("tab", { name: /Expiring Exceptions/i }));
    expect(screen.getByText("Digital signage display")).toBeTruthy();
  });
});

describe("IntuneBaselinesConsole overwrite choice and rollback outcome (T-1000)", () => {
  const PACKAGE = {
    id: "pkg-1",
    name: "Synthetic Windows 11 CIS L1",
    sourceKind: "cis-intune-build-kit",
    benchmarkVersion: "3.0.1",
    platform: "windows10",
    level: "L1",
    schemaVersion: "1.0.0",
    sha256: "abcdef1234567890",
    sourceName: "synthetic.json",
    policyCount: 2,
    settingCount: 14,
    warnings: [],
    importedBy: "admin@contoso.example",
    importedAt: "2026-12-09T12:00:00.000Z",
    createdAt: "2026-12-09T12:00:00.000Z",
  };

  const SNAPSHOT = {
    capturedAt: "2026-12-17T10:00:00.000Z",
    body: { name: "Synthetic BitLocker Baseline" },
    assignments: [{ target: { groupId: "grp-client" } }, { target: { groupId: "grp-client-2" } }],
  };

  function deployment(overrides: Record<string, unknown>) {
    return {
      id: "dep-1",
      tenantId: "tenant-1",
      packageId: "pkg-1",
      packageName: "Synthetic Windows 11 CIS L1",
      stage: "pilot",
      state: "active",
      executionMode: "live",
      pilotGroupId: "grp-pilot",
      pilotGroupName: "IT Pilot",
      broadGroupId: null,
      broadGroupName: null,
      policyIds: ["win-bitlocker", "win-firewall"],
      conflictSummary: [],
      stageHistory: [],
      rollbackReason: null,
      rolledBackBy: null,
      rolledBackAt: null,
      createdBy: "admin@contoso.example",
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedBy: "admin@contoso.example",
      updatedAt: "2026-12-17T10:00:00.000Z",
      ...overrides,
    };
  }

  function makeFetcher(deployments: unknown[], posts: { url: string; body: Record<string, unknown> }[]) {
    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") {
        posts.push({ url, body: JSON.parse(String(init.body ?? "{}")) as Record<string, unknown> });
      }
      if (url.endsWith("/v1/intune-baselines/packages")) return mockJsonResponse({ items: [PACKAGE] });
      if (url.includes("/intune-baselines/preview")) {
        return mockJsonResponse({
          tenantId: "tenant-1",
          packageId: "pkg-1",
          packageName: PACKAGE.name,
          previewedAt: "2026-12-17T09:00:00.000Z",
          livePolicyCount: 3,
          canDeploy: true,
          conflicts: [
            {
              policyKey: "win-bitlocker",
              existingPolicyName: "Synthetic BitLocker Baseline",
              severity: "info",
              message: "already exists and is left unchanged; created alongside",
            },
          ],
          policyDiffs: [
            {
              policyKey: "win-bitlocker",
              baselineName: "Synthetic BitLocker Baseline",
              livePolicyId: "client-pol-1",
              livePolicyName: "Client BitLocker",
              compareKind: "configuration",
              compareLeftRef: "policy:configuration:client-pol-1",
              compareRightRef: "baseline:pkg-1:win-bitlocker",
              identical: false,
              summary: { added: 1, removed: 0, changed: 1, assignmentsAdded: 0, assignmentsRemoved: 0 },
              settings: [],
            },
          ],
          warnings: [],
        });
      }
      if (url.includes("/rollback")) {
        return mockJsonResponse(
          deployment({
            state: "rolled-back",
            deployedPolicies: [
              { policyKey: "win-bitlocker", name: "Synthetic BitLocker Baseline", policyType: "settingsCatalog", graphPolicyId: "client-pol-1", status: "rolled-back", origin: "overwritten", originalSnapshot: SNAPSHOT, rollbackOutcome: "restored" },
            ],
          }),
        );
      }
      if (url.includes("/intune-baselines/deployments")) {
        if (init?.method === "POST") return mockJsonResponse(deployment({ deployedPolicies: [] }), 201);
        return mockJsonResponse({ items: deployments });
      }
      if (url.includes("/intune-baselines/drift")) return mockJsonResponse({ items: [], rollupFindings: [] });
      return mockJsonResponse({ items: [] });
    });
  }

  it("defaults to create-alongside and sends an explicit per-policy overwrite choice", async () => {
    const posts: { url: string; body: Record<string, unknown> }[] = [];
    const fetcher = makeFetcher([], posts);
    render(<IntuneBaselinesConsole tenantId="tenant-1" fetcher={fetcher} />);
    await waitFor(() => expect(screen.getByText("Synthetic Windows 11 CIS L1")).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: /Ring Deployments/i }));

    expect(screen.getByTestId("overwrite-summary").textContent).toMatch(/left unchanged/);
    expect(screen.queryByText(/Overwrite existing live policies with matching names/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Preview Live Conflicts/i }));
    const select = (await screen.findByLabelText(
      "Existing policy action for Synthetic BitLocker Baseline",
    )) as HTMLSelectElement;
    expect(select.value).toBe("create-alongside");

    fireEvent.change(screen.getByLabelText("Pilot Ring Group ID"), { target: { value: "grp-pilot" } });
    fireEvent.change(select, { target: { value: "overwrite" } });
    expect(screen.getByRole("note").textContent).toMatch(/Rollback puts its original settings and assignments back/);
    expect(screen.getByTestId("overwrite-summary").textContent).toMatch(/Overwrite chosen for 1 existing policy/);

    fireEvent.click(screen.getByRole("button", { name: /Deploy to Pilot Ring/i }));
    await waitFor(() => expect(posts.some((p) => p.url.endsWith("/intune-baselines/deployments"))).toBe(true));
    const deployBody = posts.find((p) => p.url.endsWith("/intune-baselines/deployments"))!.body;
    expect(deployBody["overwritePolicyKeys"]).toEqual(["win-bitlocker"]);
    expect(deployBody).not.toHaveProperty("overwrite");
  });

  it("sends no overwrite when the operator leaves the default", async () => {
    const posts: { url: string; body: Record<string, unknown> }[] = [];
    render(<IntuneBaselinesConsole tenantId="tenant-1" fetcher={makeFetcher([], posts)} />);
    await waitFor(() => expect(screen.getByText("Synthetic Windows 11 CIS L1")).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: /Ring Deployments/i }));
    fireEvent.click(screen.getByRole("button", { name: /Preview Live Conflicts/i }));
    await screen.findByLabelText("Existing policy action for Synthetic BitLocker Baseline");
    fireEvent.change(screen.getByLabelText("Pilot Ring Group ID"), { target: { value: "grp-pilot" } });
    fireEvent.click(screen.getByRole("button", { name: /Deploy to Pilot Ring/i }));
    await waitFor(() => expect(posts.some((p) => p.url.endsWith("/intune-baselines/deployments"))).toBe(true));
    expect(posts.find((p) => p.url.endsWith("/intune-baselines/deployments"))!.body["overwritePolicyKeys"]).toEqual([]);
  });

  it("shows how each policy was deployed, what rollback will do, and the rollback outcome", async () => {
    const posts: { url: string; body: Record<string, unknown> }[] = [];
    const active = deployment({
      deployedPolicies: [
        { policyKey: "win-bitlocker", name: "Synthetic BitLocker Baseline", policyType: "settingsCatalog", graphPolicyId: "client-pol-1", status: "deployed", actionTaken: "updated", origin: "overwritten", originalSnapshot: SNAPSHOT },
        { policyKey: "win-firewall", name: "Synthetic Firewall Baseline", policyType: "settingsCatalog", graphPolicyId: "created-1", status: "deployed", actionTaken: "created-alongside", origin: "created" },
      ],
    });
    const rolledBack = deployment({
      id: "dep-0",
      state: "rolled-back",
      rollbackReason: "Pilot regression",
      deployedPolicies: [
        { policyKey: "win-bitlocker", name: "Synthetic BitLocker Baseline", policyType: "settingsCatalog", graphPolicyId: "client-pol-0", status: "rolled-back", actionTaken: "restored", origin: "overwritten", originalSnapshot: SNAPSHOT, rollbackOutcome: "restored" },
        { policyKey: "win-firewall", name: "Synthetic Firewall Baseline", policyType: "settingsCatalog", graphPolicyId: "created-0", status: "rolled-back", actionTaken: "deleted", origin: "created", rollbackOutcome: "deleted" },
      ],
    });
    render(<IntuneBaselinesConsole tenantId="tenant-1" fetcher={makeFetcher([active, rolledBack], posts)} />);
    await waitFor(() => expect(screen.getByText("Synthetic Windows 11 CIS L1")).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: /Ring Deployments/i }));

    const activeList = screen.getByTestId("deployment-policies-dep-1").textContent ?? "";
    expect(activeList).toMatch(/Overwrote existing policy \(original snapshotted 2026-12-17 10:00 UTC\)/);
    expect(activeList).toMatch(/Created alongside an existing policy with the same name/);

    const doneList = screen.getByTestId("deployment-policies-dep-0").textContent ?? "";
    expect(doneList).toMatch(/Restored the original settings and 2 assignment\(s\)/);
    expect(doneList).toMatch(/Deleted \(created by this deployment\)/);

    fireEvent.click(screen.getAllByRole("button", { name: "Rollback" })[0]!);
    const plan = screen.getByTestId("rollback-plan");
    expect(plan.textContent).toMatch(/Synthetic BitLocker Baseline: restore original settings and assignments/);
    expect(plan.textContent).toMatch(/Synthetic Firewall Baseline: unassign/);
    fireEvent.click(screen.getByLabelText("Also delete policies this deployment created"));
    expect(screen.getByTestId("rollback-plan").textContent).toMatch(/Synthetic Firewall Baseline: unassign and delete/);
    expect(screen.getByTestId("rollback-plan").textContent).toMatch(/Synthetic BitLocker Baseline: restore original/);

    fireEvent.change(screen.getByLabelText("Rollback reason"), { target: { value: "Pilot regression" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Rollback/i }));
    await waitFor(() => expect(screen.getByText(/Rollback recorded: 1 restored/)).toBeTruthy());
    const rollbackPost = posts.find((p) => p.url.includes("/rollback"))!;
    expect(rollbackPost.body).toMatchObject({ reason: "Pilot regression", executeLive: true, deletePolicies: true });
  });
});
