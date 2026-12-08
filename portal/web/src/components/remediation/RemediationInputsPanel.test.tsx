// T-0983 — per-tenant remediation inputs panel and its helpers.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RemediationInputsPanel } from "./RemediationInputsPanel";
import {
  groupPlanInputs,
  inputKind,
  inputValueToText,
  textToInputValue,
  type RemediationPlanInputs,
} from "../../lib/remediationApi";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TENANT = "11111111-1111-1111-1111-111111111111";

const BREAK_GLASS = { name: "BreakGlassAccountId", type: "String[]", mandatory: true, validValues: [] as string[] };
const ACTION_CHOICE = { name: "Action", type: "String", mandatory: true, validValues: ["Reject", "Quarantine"] };

function planInputs(overrides: Partial<RemediationPlanInputs> = {}): RemediationPlanInputs {
  return {
    planId: "plan-1",
    tenantId: TENANT,
    missingCount: 3,
    actions: [
      { actionId: "a1", check: "CA-MFA-ADMIN-001.1", inputs: [{ ...BREAK_GLASS, value: null, source: null }], missing: ["BreakGlassAccountId"] },
      { actionId: "a2", check: "CA-LEGACYAUTH-001.1", inputs: [{ ...BREAK_GLASS, value: null, source: null }], missing: ["BreakGlassAccountId"] },
      { actionId: "a3", check: "EXO-TRANSPORT-001.1", inputs: [{ ...ACTION_CHOICE, value: null, source: null }], missing: ["Action"] },
    ],
    ...overrides,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A fetch double: GET returns the current inputs, PUT records the write and applies it. */
function fakeBff(initial: RemediationPlanInputs) {
  let current = initial;
  const writes: { check: string; name: string; value: unknown }[] = [];
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const write = JSON.parse(String(init.body)) as { check: string; name: string; value: unknown };
      writes.push(write);
      current = {
        ...current,
        actions: current.actions.map((action) => ({
          ...action,
          inputs: action.inputs.map((input) => {
            if (input.name !== write.name) return input;
            const own = write.check !== "*" && action.check.startsWith(write.check);
            if (write.check !== "*" && !own) return input;
            if (write.check === "*" && input.source === "check") return input;
            return write.value === null
              ? { ...input, value: null, source: null }
              : { ...input, value: write.value as string[], source: own ? ("check" as const) : ("tenant" as const) };
          }),
        })),
      };
      current = {
        ...current,
        actions: current.actions.map((action) => ({
          ...action,
          missing: action.inputs.filter((input) => input.mandatory && input.value === null).map((input) => input.name),
        })),
      };
      current = { ...current, missingCount: current.actions.filter((action) => action.missing.length > 0).length };
      return json({ tenantId: TENANT, ...write });
    }
    expect(String(url)).toBe("/v1/remediation/plans/plan-1/inputs");
    return json(current);
  });
  return { fetcher: fetcher as unknown as typeof fetch, writes };
}

describe("input helpers", () => {
  it("picks the editor from the type and allowed values", () => {
    expect(inputKind({ type: "String[]", validValues: [] })).toBe("list");
    expect(inputKind({ type: "String", validValues: ["Reject"] })).toBe("choice");
    expect(inputKind({ type: "SwitchParameter", validValues: [] })).toBe("switch");
    expect(inputKind({ type: "Int32", validValues: [] })).toBe("number");
    expect(inputKind({ type: "String", validValues: [] })).toBe("text");
  });

  it("reads a list one per line, trimmed and without repeats, and an empty box as nothing", () => {
    expect(textToInputValue(" id-1 \nid-2\n\nid-1", "list")).toEqual(["id-1", "id-2"]);
    expect(textToInputValue("a, b; c", "list")).toEqual(["a", "b", "c"]);
    expect(textToInputValue("  \n ", "list")).toBeNull();
    expect(textToInputValue("", "text")).toBeNull();
  });

  it("reads switches and numbers as their own types", () => {
    expect(textToInputValue("true", "switch")).toBe(true);
    expect(textToInputValue("false", "switch")).toBe(false);
    expect(textToInputValue("30", "number")).toBe(30);
  });

  it("shows a stored list one per line", () => {
    expect(inputValueToText(["a", "b"])).toBe("a\nb");
    expect(inputValueToText(null)).toBe("");
    expect(inputValueToText(true)).toBe("true");
  });

  it("groups a plan's inputs by name with the checks that take each, missing ones first", () => {
    const groups = groupPlanInputs(planInputs());
    expect(groups.map((group) => [group.name, group.checks.length, group.missingCount])).toEqual([
      ["BreakGlassAccountId", 2, 2],
      ["Action", 1, 1],
    ]);
    expect(groups.every((group) => group.required)).toBe(true);
  });

  it("marks an input no check requires as optional and sorts it last", () => {
    const optional = { name: "APolicyName", type: "String", mandatory: false, validValues: [] as string[] };
    const groups = groupPlanInputs(
      planInputs({
        actions: [
          {
            actionId: "a1",
            check: "CA-MFA-ADMIN-001.1",
            inputs: [{ ...optional, value: null, source: null }, { ...BREAK_GLASS, value: ["id"], source: "tenant" }],
            missing: [],
          },
        ],
      }),
    );
    expect(groups.map((group) => [group.name, group.required])).toEqual([
      ["BreakGlassAccountId", true],
      ["APolicyName", false],
    ]);
  });

  it("reports the tenant-wide value of a group from any check that uses it", () => {
    const groups = groupPlanInputs(
      planInputs({
        actions: [
          { actionId: "a1", check: "CA-MFA-ADMIN-001.1", inputs: [{ ...BREAK_GLASS, value: ["own"], source: "check" }], missing: [] },
          { actionId: "a2", check: "CA-LEGACYAUTH-001.1", inputs: [{ ...BREAK_GLASS, value: ["shared"], source: "tenant" }], missing: [] },
        ],
      }),
    );
    expect(groups[0]?.tenantValue).toEqual(["shared"]);
    expect(groups[0]?.missingCount).toBe(0);
  });
});

describe("RemediationInputsPanel", () => {
  it("lists each input once with how many actions are waiting on it", async () => {
    const { fetcher } = fakeBff(planInputs());
    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    expect((await screen.findByTestId("inputs-missing-count")).textContent).toContain("3 actions cannot run yet");
    expect((screen.getByTestId("input-missing-BreakGlassAccountId")).textContent).toContain("Needed by 2 actions");
    expect((screen.getByTestId("input-missing-Action")).textContent).toContain("Needed by 1 action");
  });

  it("saves one value for every check that takes it, and shows the result", async () => {
    const { fetcher, writes } = fakeBff(planInputs());
    const onChange = vi.fn();
    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} onChange={onChange} />);

    const box = await screen.findByLabelText("BreakGlassAccountId for every check in this tenant");
    fireEvent.change(box, { target: { value: "id-1\nid-2" } });
    fireEvent.click(screen.getByTestId("input-save-BreakGlassAccountId"));

    await waitFor(() => expect(writes).toEqual([{ check: "*", name: "BreakGlassAccountId", value: ["id-1", "id-2"] }]));
    await waitFor(() => expect((screen.getByTestId("inputs-missing-count")).textContent).toContain("1 action cannot run yet"));
    expect(screen.queryByTestId("input-missing-BreakGlassAccountId")).toBeNull();
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ missingCount: 1 }));
  });

  it("offers the allowed values as a choice", async () => {
    const { fetcher, writes } = fakeBff(planInputs());
    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    const select = await screen.findByLabelText("Action for every check in this tenant");
    expect(select.tagName).toBe("SELECT");
    fireEvent.change(select, { target: { value: "Quarantine" } });
    fireEvent.click(screen.getByTestId("input-save-Action"));

    await waitFor(() => expect(writes).toEqual([{ check: "*", name: "Action", value: "Quarantine" }]));
  });

  it("saves a different value for one check against that check", async () => {
    const { fetcher, writes } = fakeBff(planInputs());
    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    fireEvent.click(await screen.findByTestId("input-checks-toggle-BreakGlassAccountId"));
    const own = screen.getByLabelText("BreakGlassAccountId for CA-LEGACYAUTH-001.1 only");
    fireEvent.change(own, { target: { value: "id-9" } });
    const row = screen.getByTestId("input-check-BreakGlassAccountId-CA-LEGACYAUTH-001.1");
    fireEvent.click(row.querySelector("button") as HTMLButtonElement);

    await waitFor(() => expect(writes).toEqual([{ check: "CA-LEGACYAUTH-001.1", name: "BreakGlassAccountId", value: ["id-9"] }]));
  });

  it("keeps Save disabled until the value changes", async () => {
    const { fetcher } = fakeBff(planInputs());
    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    const save = (await screen.findByTestId("input-save-BreakGlassAccountId")) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("BreakGlassAccountId for every check in this tenant"), { target: { value: "id-1" } });
    expect(save.disabled).toBe(false);
  });

  it("shows the values read-only to someone who cannot edit them", async () => {
    const { fetcher } = fakeBff(planInputs());
    render(<RemediationInputsPanel planId="plan-1" fetcher={fetcher} />);

    const box = (await screen.findByLabelText("BreakGlassAccountId for every check in this tenant")) as HTMLTextAreaElement;
    expect(box.disabled).toBe(true);
    expect(screen.queryByTestId("input-save-BreakGlassAccountId")).toBeNull();
    expect(screen.getByText("You can see these values but not change them.")).not.toBeNull();
  });

  it("renders nothing for a plan whose actions take no inputs", async () => {
    const fetcher = vi.fn(async () => json(planInputs({ actions: [], missingCount: 0 }))) as unknown as typeof fetch;
    const { container } = render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(container.querySelector("[data-testid='remediation-inputs-panel']")).toBeNull();
  });

  it("hides optional settings until asked for them", async () => {
    const optional = { name: "PolicyName", type: "String", mandatory: false, validValues: [] as string[] };
    const { fetcher } = fakeBff(
      planInputs({
        missingCount: 1,
        actions: [
          {
            actionId: "a1",
            check: "CA-MFA-ADMIN-001.1",
            inputs: [{ ...BREAK_GLASS, value: null, source: null }, { ...optional, value: null, source: null }],
            missing: ["BreakGlassAccountId"],
          },
        ],
      }),
    );
    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    await screen.findByTestId("input-group-BreakGlassAccountId");
    expect(screen.queryByTestId("input-group-PolicyName")).toBeNull();
    const toggle = screen.getByTestId("inputs-optional-toggle");
    expect(toggle.textContent).toContain("Show 1 optional setting");
    fireEvent.click(toggle);
    expect(screen.getByTestId("input-group-PolicyName")).not.toBeNull();
  });

  it("presents alternatives as a choice and counts the action once it has none set", async () => {
    const allow = { name: "AllowedDomain", type: "String[]", mandatory: false, sets: ["AllowList"], validValues: [] as string[] };
    const disable = { name: "DisableFederation", type: "SwitchParameter", mandatory: false, sets: ["Disable"], validValues: [] as string[] };
    const { fetcher } = fakeBff(
      planInputs({
        missingCount: 1,
        actions: [
          {
            actionId: "a1",
            check: "TEAMS-EXTACCESS-003.1",
            inputs: [{ ...allow, value: null, source: null }, { ...disable, value: null, source: null }],
            missing: [],
            missingOneOf: ["AllowedDomain", "DisableFederation"],
          },
        ],
      }),
    );
    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    expect((await screen.findByTestId("input-alternatives-AllowedDomain")).textContent).toContain("Set this or DisableFederation, not both.");
    expect(screen.getByTestId("input-missing-AllowedDomain").textContent).toContain("Needed by 1 action");
    expect(screen.getByTestId("input-missing-DisableFederation").textContent).toContain("Needed by 1 action");
    const choice = screen.getByLabelText("DisableFederation for every check in this tenant");
    expect(choice.tagName).toBe("SELECT");
  });

  it("reports a failed save and keeps what was typed", async () => {
    const base = fakeBff(planInputs());
    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT") return json({ message: "permission Remediation.Plan required" }, 403);
      return base.fetcher(url, init);
    }) as unknown as typeof fetch;
    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    const box = (await screen.findByLabelText("BreakGlassAccountId for every check in this tenant")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "id-1" } });
    fireEvent.click(screen.getByTestId("input-save-BreakGlassAccountId"));

    expect((await screen.findByRole("alert")).textContent).toContain("403");
    expect(box.value).toBe("id-1");
  });

  it("lists which checks require each input with CIS control context and rationale (T-0992)", async () => {
    const { fetcher } = fakeBff(
      planInputs({
        missingCount: 1,
        actions: [
          {
            actionId: "a1",
            check: "INTUNE-FIREWALL-001.1",
            checkInfo: {
              checkId: "INTUNE-FIREWALL-001",
              name: "Enable Windows Defender Firewall via Intune",
              collector: "Intune",
              severity: "High",
              cisControlId: "9.1.1",
              cisProfiles: ["E3 Level 1"],
              rationale: "Blocks unauthorized inbound network traffic on managed endpoints.",
              impact: "Apps listening on blocked ports require explicit allow rules.",
              disruptionRisk: true,
              disruptionNote: "Test on a pilot device group before tenant-wide assignment.",
              remediationSummary: "Creates an Intune Endpoint Security firewall policy and assigns it.",
            },
            inputs: [
              {
                name: "AssignToGroupId",
                type: "String[]",
                mandatory: true,
                validValues: [],
                value: null,
                source: null,
                description: "Entra group object IDs to target with this Intune policy.",
                picker: null,
              },
            ],
            missing: ["AssignToGroupId"],
          },
        ],
      }),
    );

    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    expect((await screen.findByTestId("input-desc-AssignToGroupId")).textContent).toContain(
      "Entra group object IDs to target with this Intune policy.",
    );
    const usedBy = screen.getByTestId("input-used-by-AssignToGroupId");
    expect(usedBy.textContent).toContain("INTUNE-FIREWALL-001.1");
    expect(usedBy.textContent).toContain("CIS 9.1.1");
    expect(usedBy.textContent).toContain("Enable Windows Defender Firewall via Intune");
    expect(usedBy.textContent).toContain("User-impacting");
    expect(usedBy.textContent).toContain("Creates an Intune Endpoint Security firewall policy and assigns it.");
    expect(usedBy.textContent).toContain("Blocks unauthorized inbound network traffic on managed endpoints.");
    expect(usedBy.textContent).toContain("Apps listening on blocked ports require explicit allow rules.");
    expect(usedBy.textContent).toContain("Test on a pilot device group before tenant-wide assignment.");
  });

  it("loads tenant Entra groups for a group-picker input, filters by search, and saves selected IDs (T-0992)", async () => {
    const writes: { check: string; name: string; value: unknown }[] = [];
    let current = planInputs({
      missingCount: 1,
      actions: [
        {
          actionId: "a1",
          check: "INTUNE-FIREWALL-001.1",
          inputs: [
            {
              name: "AssignToGroupId",
              type: "String[]",
              mandatory: true,
              validValues: [],
              value: null,
              source: null,
              description: "Entra group object IDs to assign the policy to.",
              picker: "group",
            },
          ],
          missing: ["AssignToGroupId"],
        },
      ],
    });

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith(`/v1/tenants/${TENANT}/groups`)) {
        return json({
          items: [
            { id: "grp-pilot-1", displayName: "Intune Pilot Devices", mail: null, groupType: "Security", membershipType: "Assigned" },
            { id: "grp-all-2", displayName: "All Corporate Workstations", mail: null, groupType: "Security", membershipType: "Dynamic" },
          ],
        });
      }
      if (init?.method === "PUT") {
        const write = JSON.parse(String(init.body)) as { check: string; name: string; value: unknown };
        writes.push(write);
        current = {
          ...current,
          missingCount: 0,
          actions: current.actions.map((a) => ({
            ...a,
            missing: [],
            inputs: a.inputs.map((inp) => ({ ...inp, value: write.value as string[], source: "tenant" as const })),
          })),
        };
        return json({ tenantId: TENANT, ...write });
      }
      return json(current);
    }) as unknown as typeof fetch;

    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    // Wait for groups to load into the picker listbox.
    const listbox = await screen.findByRole("listbox", { name: /Entra groups/i });
    expect(listbox.textContent).toContain("Intune Pilot Devices");
    expect(listbox.textContent).toContain("All Corporate Workstations");

    // Search narrows the visible list.
    const search = screen.getByLabelText(/Search Entra groups/i);
    fireEvent.change(search, { target: { value: "Pilot" } });
    expect(listbox.textContent).toContain("Intune Pilot Devices");
    expect(listbox.textContent).not.toContain("All Corporate Workstations");

    // Tick the pilot group and save.
    const checkbox = listbox.querySelector("input[type='checkbox']") as HTMLInputElement;
    fireEvent.click(checkbox);
    expect(screen.getByLabelText("Remove Intune Pilot Devices")).toBeTruthy();

    fireEvent.click(screen.getByTestId("input-save-AssignToGroupId"));
    await waitFor(() =>
      expect(writes).toEqual([{ check: "*", name: "AssignToGroupId", value: ["grp-pilot-1"] }]),
    );
  });

  it("loads tenant Entra users for a user-picker input and saves selected user IDs (T-0992)", async () => {
    const writes: { check: string; name: string; value: unknown }[] = [];
    const current = planInputs({
      missingCount: 1,
      actions: [
        {
          actionId: "a1",
          check: "CA-MFA-ADMIN-001.1",
          inputs: [
            {
              ...BREAK_GLASS,
              value: null,
              source: null,
              picker: "user",
            },
          ],
          missing: ["BreakGlassAccountId"],
        },
      ],
    });

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith(`/v1/tenants/${TENANT}/users`)) {
        const params = new URL(target, "http://localhost").searchParams;
        const cursor = params.get("cursor");
        if (!cursor) {
          return json({
            items: [
              { id: "usr-bg-1", displayName: "Break Glass Admin", userPrincipalName: "bg@contoso.example", userType: "Member" },
            ],
            nextCursor: "page-2",
          });
        }
        return json({
          items: [
            { id: "usr-paul-2", displayName: "Paul Smith", userPrincipalName: "paul@contoso.example", userType: "Member" },
          ],
          nextCursor: null,
        });
      }
      if (init?.method === "PUT") {
        const write = JSON.parse(String(init.body)) as { check: string; name: string; value: unknown };
        writes.push(write);
        return json({ tenantId: TENANT, ...write });
      }
      return json(current);
    }) as unknown as typeof fetch;

    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    const listbox = await screen.findByRole("listbox", { name: /Entra users/i });
    expect(listbox.textContent).toContain("Break Glass Admin");
    expect(listbox.textContent).toContain("bg@contoso.example");
    // Follows nextCursor so users beyond page 1 (e.g. Paul Smith) are included.
    expect(listbox.textContent).toContain("Paul Smith");
    expect(listbox.textContent).toContain("paul@contoso.example");

    fireEvent.click(listbox.querySelector("input[type='checkbox']") as HTMLInputElement);
    fireEvent.click(screen.getByTestId("input-save-BreakGlassAccountId"));

    await waitFor(() =>
      expect(writes).toEqual([{ check: "*", name: "BreakGlassAccountId", value: ["usr-bg-1"] }]),
    );
  });

  it("falls back to manual entry with a Retry button when the tenant group lookup fails (T-0992)", async () => {
    const current = planInputs({
      missingCount: 1,
      actions: [
        {
          actionId: "a1",
          check: "INTUNE-FIREWALL-001.1",
          inputs: [
            {
              name: "AssignToGroupId",
              type: "String[]",
              mandatory: true,
              validValues: [],
              value: null,
              source: null,
              picker: "group",
            },
          ],
          missing: ["AssignToGroupId"],
        },
      ],
    });

    const fetcher = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).startsWith(`/v1/tenants/${TENANT}/groups`)) {
        return json({ message: "Graph returned 403" }, 502);
      }
      return json(current);
    }) as unknown as typeof fetch;

    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    expect(await screen.findByText(/Could not load Entra groups/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.getByLabelText("AssignToGroupId for every check in this tenant").tagName).toBe("TEXTAREA");
  });

  it("loads shared mailboxes as searchable checkboxes for shared-mailbox-upn pickers", async () => {
    const writes: { check: string; name: string; value: unknown }[] = [];
    const current = planInputs({
      missingCount: 1,
      actions: [
        {
          actionId: "a1",
          check: "EXO-SHAREDMBX-001.1",
          inputs: [
            {
              name: "ExcludeMailbox",
              type: "String[]",
              mandatory: true,
              validValues: [],
              value: null,
              source: null,
              description: "Shared mailboxes to leave enabled.",
              picker: "shared-mailbox-upn",
            },
          ],
          missing: ["ExcludeMailbox"],
        },
      ],
    });

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith(`/v1/tenants/${TENANT}/mailboxes`)) {
        expect(target).toContain("type=shared");
        return json({
          items: [
            { id: "m1", displayName: "Front Desk", primarySmtpAddress: "desk@contoso.example", type: "shared" },
            { id: "m2", displayName: "Printer Relay", primarySmtpAddress: "printer@contoso.example", type: "shared" },
          ],
        });
      }
      if (init?.method === "PUT") {
        const write = JSON.parse(String(init.body)) as { check: string; name: string; value: unknown };
        writes.push(write);
        return json({ tenantId: TENANT, ...write });
      }
      return json(current);
    }) as unknown as typeof fetch;

    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    const listbox = await screen.findByRole("listbox", { name: /shared mailboxes/i });
    expect(listbox.textContent).toContain("Front Desk");
    expect(listbox.textContent).toContain("Printer Relay");

    // Select all picks both mailboxes in one click.
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    fireEvent.click(screen.getByTestId("input-save-ExcludeMailbox"));

    await waitFor(() =>
      expect(writes).toEqual([
        { check: "*", name: "ExcludeMailbox", value: ["desk@contoso.example", "printer@contoso.example"] },
      ]),
    );
  });

  it("loads Purview sensitive information types as checkboxes and preserves SIT names with commas", async () => {
    const writes: { check: string; name: string; value: unknown }[] = [];
    const current = planInputs({
      missingCount: 1,
      actions: [
        {
          actionId: "a1",
          check: "COMPLIANCE-DLP-001.1",
          inputs: [
            {
              name: "SensitiveInformationType",
              type: "String[]",
              mandatory: true,
              validValues: [],
              value: null,
              source: null,
              description: "Sensitive information type names to detect.",
              picker: "sensitive-info-type",
            },
          ],
          missing: ["SensitiveInformationType"],
        },
      ],
    });

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith(`/v1/tenants/${TENANT}/purview/sits`)) {
        return json({
          items: [
            { id: "sit-1", name: "Credit Card Number", type: "builtin", patternConfidence: "85", basedOn: null },
            {
              id: "sit-2",
              name: "U.S. Social Security Number (SSN)",
              type: "builtin",
              patternConfidence: "85",
              basedOn: null,
            },
            {
              id: "sit-3",
              name: "Client Matter, Confidential",
              type: "custom",
              patternConfidence: "75",
              basedOn: null,
            },
          ],
          nextCursor: null,
        });
      }
      if (init?.method === "PUT") {
        const write = JSON.parse(String(init.body)) as { check: string; name: string; value: unknown };
        writes.push(write);
        return json({ tenantId: TENANT, ...write });
      }
      return json(current);
    }) as unknown as typeof fetch;

    render(<RemediationInputsPanel planId="plan-1" canEdit fetcher={fetcher} />);

    const listbox = await screen.findByRole("listbox", { name: /sensitive information types/i });
    expect(listbox.textContent).toContain("Credit Card Number");
    expect(listbox.textContent).toContain("U.S. Social Security Number (SSN)");
    expect(listbox.textContent).toContain("Client Matter, Confidential");

    fireEvent.click(screen.getByRole("checkbox", { name: /Credit Card Number/i }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Client Matter, Confidential/i }));
    fireEvent.click(screen.getByTestId("input-save-SensitiveInformationType"));

    await waitFor(() =>
      expect(writes).toEqual([
        {
          check: "*",
          name: "SensitiveInformationType",
          value: ["Credit Card Number", "Client Matter, Confidential"],
        },
      ]),
    );
  });
});
