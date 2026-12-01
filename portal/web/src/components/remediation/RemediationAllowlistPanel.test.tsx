// T-0987 — fixes allowed for a tenant.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RemediationAllowlistPanel } from "./RemediationAllowlistPanel";
import {
  allowlistCandidates,
  registryCheckOf,
  type RemediationActionItem,
  type RemediationPlanResponse,
} from "../../lib/remediationApi";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TENANT = "11111111-1111-1111-1111-111111111111";

function action(check: string, overrides: Partial<RemediationActionItem> = {}): RemediationActionItem {
  return {
    id: `a-${check}`,
    check,
    command: `Scripts/${check}.ps1`,
    target: null,
    mode: "auto",
    classification: "automated",
    state: "skipped",
    finding: null,
    result: { validated: true },
    ...overrides,
  };
}

function plan(actions: RemediationActionItem[]): RemediationPlanResponse {
  return {
    plan: { id: "plan-1", tenantId: TENANT, runId: "run-1", findingIds: [], mode: "mixed", createdAt: "2026-11-29T00:00:00.000Z", createdBy: "admin-1" },
    actions,
  };
}

const PLAN = plan([
  action("CA-MFA-ALL-001.1", { finding: "MFA Required for All Users" }),
  action("EXO-MAILTIPS-001.1"),
  action("EXO-MAILTIPS-001.2"),
  action("INTUNE-ENROLL-001.1", { result: { validated: false } }),
  action("ENTRA-BREAKGLASS-001.1", { command: "", mode: "manual", classification: "manual" }),
]);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A fetch double holding one tenant's list. */
function fakeBff(initial: string[], options: { failSave?: boolean } = {}) {
  let current = initial;
  const saves: string[][] = [];
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe(`/v1/tenants/${TENANT}/remediation-allowlist`);
    if (init?.method === "PUT") {
      if (options.failSave) return json({ message: "permission Remediation.Apply required" }, 403);
      current = (JSON.parse(String(init.body)) as { checks: string[] }).checks;
      saves.push(current);
    }
    return json({ tenantId: TENANT, checks: current.map((check) => ({ check, addedBy: "admin-1", addedAt: "2026-11-29T00:00:00.000Z" })) });
  });
  return { fetcher: fetcher as unknown as typeof fetch, saves };
}

function box(check: string): HTMLInputElement {
  return screen.getByTestId(`allowlist-item-${check}`).querySelector("input") as HTMLInputElement;
}

describe("allowlist helpers", () => {
  it("drops the finding sub-number", () => {
    expect(registryCheckOf("CA-MFA-ALL-001.1")).toBe("CA-MFA-ALL-001");
  });

  it("lists a plan's automated fixes once per check, and leaves manual actions out", () => {
    expect(allowlistCandidates(PLAN).map((candidate) => [candidate.check, candidate.validated])).toEqual([
      ["CA-MFA-ALL-001", true],
      ["EXO-MAILTIPS-001", true],
      ["INTUNE-ENROLL-001", false],
    ]);
  });

  it("treats a plan that says nothing about validation as not validated", () => {
    expect(allowlistCandidates(plan([action("SPO-AUTH-001.1", { result: null })]))[0]?.validated).toBe(false);
  });

  it("returns nothing for no plan", () => {
    expect(allowlistCandidates(null)).toEqual([]);
  });
});

describe("RemediationAllowlistPanel", () => {
  it("starts with nothing ticked for a tenant that has chosen nothing", async () => {
    const { fetcher } = fakeBff([]);
    render(<RemediationAllowlistPanel tenantId={TENANT} plan={PLAN} canEdit fetcher={fetcher} />);

    expect((await screen.findByTestId("allowlist-count")).textContent).toContain("0 of 3 in this plan");
    expect(box("CA-MFA-ALL-001").checked).toBe(false);
    expect((screen.getByTestId("allowlist-save") as HTMLButtonElement).disabled).toBe(true);
  });

  it("marks a fix that has not been validated", async () => {
    const { fetcher } = fakeBff([]);
    render(<RemediationAllowlistPanel tenantId={TENANT} plan={PLAN} canEdit fetcher={fetcher} />);

    expect((await screen.findByTestId("allowlist-unvalidated-INTUNE-ENROLL-001")).textContent).toContain("cannot be applied");
    expect(screen.queryByTestId("allowlist-unvalidated-CA-MFA-ALL-001")).toBeNull();
  });

  it("saves the ticked fixes and says the plan needs generating again", async () => {
    const { fetcher, saves } = fakeBff([]);
    const onSaved = vi.fn();
    render(<RemediationAllowlistPanel tenantId={TENANT} plan={PLAN} canEdit fetcher={fetcher} onSaved={onSaved} />);

    await screen.findByTestId("allowlist-count");
    fireEvent.click(box("CA-MFA-ALL-001"));
    fireEvent.click(screen.getByTestId("allowlist-save"));

    await waitFor(() => expect(saves).toEqual([["CA-MFA-ALL-001"]]));
    expect((await screen.findByTestId("allowlist-saved-note")).textContent).toContain("generate it again");
    expect(screen.getByTestId("allowlist-count").textContent).toContain("1 of 3 in this plan");
    expect(onSaved).toHaveBeenCalledWith(["CA-MFA-ALL-001"]);
  });

  it("ticks every validated fix in one step, and none that is not validated", async () => {
    const { fetcher, saves } = fakeBff([]);
    render(<RemediationAllowlistPanel tenantId={TENANT} plan={PLAN} canEdit fetcher={fetcher} />);

    fireEvent.click(await screen.findByTestId("allowlist-allow-validated"));
    expect(box("CA-MFA-ALL-001").checked).toBe(true);
    expect(box("EXO-MAILTIPS-001").checked).toBe(true);
    expect(box("INTUNE-ENROLL-001").checked).toBe(false);

    fireEvent.click(screen.getByTestId("allowlist-save"));
    await waitFor(() => expect(saves).toEqual([["CA-MFA-ALL-001", "EXO-MAILTIPS-001"]]));
  });

  it("keeps checks that are allowed for the tenant but not in this plan", async () => {
    const { fetcher, saves } = fakeBff(["SPO-AUTH-001", "CA-MFA-ALL-001"]);
    render(<RemediationAllowlistPanel tenantId={TENANT} plan={PLAN} canEdit fetcher={fetcher} />);

    expect((await screen.findByTestId("allowlist-elsewhere")).textContent).toContain("SPO-AUTH-001");
    fireEvent.click(screen.getByTestId("allowlist-clear"));
    fireEvent.click(screen.getByTestId("allowlist-save"));

    await waitFor(() => expect(saves).toEqual([["SPO-AUTH-001"]]));
  });

  it("shows the list read-only to someone who cannot change it", async () => {
    const { fetcher } = fakeBff(["CA-MFA-ALL-001"]);
    render(<RemediationAllowlistPanel tenantId={TENANT} plan={PLAN} fetcher={fetcher} />);

    await screen.findByTestId("allowlist-count");
    expect(box("CA-MFA-ALL-001").checked).toBe(true);
    expect(box("CA-MFA-ALL-001").disabled).toBe(true);
    expect(screen.queryByTestId("allowlist-save")).toBeNull();
  });

  it("reports a failed save and keeps what was ticked", async () => {
    const { fetcher } = fakeBff([], { failSave: true });
    render(<RemediationAllowlistPanel tenantId={TENANT} plan={PLAN} canEdit fetcher={fetcher} />);

    await screen.findByTestId("allowlist-count");
    fireEvent.click(box("CA-MFA-ALL-001"));
    fireEvent.click(screen.getByTestId("allowlist-save"));

    expect((await screen.findByRole("alert")).textContent).toContain("403");
    expect(box("CA-MFA-ALL-001").checked).toBe(true);
    expect(screen.queryByTestId("allowlist-saved-note")).toBeNull();
  });

  it("renders nothing until there is a plan", async () => {
    const { fetcher } = fakeBff([]);
    const { container } = render(<RemediationAllowlistPanel tenantId={TENANT} plan={null} canEdit fetcher={fetcher} />);
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(container.querySelector("[data-testid='remediation-allowlist-panel']")).toBeNull();
  });

  it("shows CIS control badge, user-impacting badge, and expandable context for candidates (T-0992)", async () => {
    const enrichedPlan = plan([
      action("CA-MFA-ALL-001.1", {
        finding: "Require MFA for all users",
        checkInfo: {
          checkId: "CA-MFA-ALL-001",
          name: "Require MFA for all users",
          collector: "CA",
          severity: "Critical",
          cisControlId: "5.2.2.2",
          cisProfiles: ["E3 Level 1"],
          rationale: "MFA blocks over 99% of credential-based account compromise.",
          impact: "Users must register an MFA method on next sign-in.",
          disruptionRisk: true,
          disruptionNote: "Exclude emergency break-glass accounts before enabling.",
          remediationSummary: "Creates a Conditional Access policy requiring MFA for all users.",
        },
      }),
    ]);
    const { fetcher } = fakeBff([]);
    render(<RemediationAllowlistPanel tenantId={TENANT} plan={enrichedPlan} canEdit fetcher={fetcher} />);

    const item = await screen.findByTestId("allowlist-item-CA-MFA-ALL-001");
    expect(item.textContent).toContain("CIS 5.2.2.2");
    expect(item.textContent).toContain("User-impacting");
    const details = screen.getByTestId("allowlist-context-CA-MFA-ALL-001");
    expect(details.textContent).toContain("Why & what this changes");
    expect(details.textContent).toContain("Creates a Conditional Access policy requiring MFA for all users.");
    expect(details.textContent).toContain("MFA blocks over 99% of credential-based account compromise.");
    expect(details.textContent).toContain("Users must register an MFA method on next sign-in.");
  });
});
