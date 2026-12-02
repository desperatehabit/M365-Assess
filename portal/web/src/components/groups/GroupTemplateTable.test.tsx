/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within, waitFor } from "@testing-library/react";
import { GroupTemplateTable } from "./GroupTemplateTable";
import type { GroupTemplate } from "../../lib/groupsApi";
import * as groupsApi from "../../lib/groupsApi";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SAMPLE_TEMPLATES: GroupTemplate[] = [
  {
    id: "tpl-1",
    name: "Engineering Team Template",
    groupType: "m365",
    naming: {
      prefix: "ENG-",
      suffix: "-Team",
      pattern: "{prefix}{name}{suffix}",
      conflictBehavior: "block",
    },
    owners: ["alice@contoso.com"],
    members: ["bob@contoso.com", "carol@contoso.com"],
    licensing: ["SPE_E5"],
  },
  {
    id: "tpl-2",
    name: "Security Distro Template",
    groupType: "distribution",
    naming: {
      prefix: "DL-",
      suffix: "",
      conflictBehavior: "appendSuffix",
    },
    owners: [],
    members: [],
    licensing: [],
  },
];

describe("GroupTemplateTable and DeployWizard (T-0267)", () => {
  it("renders templates table with naming policy and row actions", () => {
    render(<GroupTemplateTable templates={SAMPLE_TEMPLATES} />);

    expect(screen.getByText("Engineering Team Template")).toBeTruthy();
    expect(screen.getByText("Security Distro Template")).toBeTruthy();

    const row1 = screen.getByTestId("template-row-tpl-1");
    expect(within(row1).getByText("ENG-{name}-Team")).toBeTruthy();
    expect(within(row1).getByText("Block")).toBeTruthy();

    const row2 = screen.getByTestId("template-row-tpl-2");
    expect(within(row2).getByText("DL-{name}")).toBeTruthy();
    expect(within(row2).getByText("Append suffix")).toBeTruthy();
  });

  it("opens create form and submits naming policy and details", async () => {
    const onCreate = vi.fn();
    render(<GroupTemplateTable templates={SAMPLE_TEMPLATES} onCreate={onCreate} />);

    fireEvent.click(screen.getByTestId("btn-add-template"));
    expect(screen.getByTestId("template-form-modal")).toBeTruthy();

    fireEvent.change(screen.getByTestId("input-template-name"), {
      target: { value: "Finance Standard" },
    });
    fireEvent.change(screen.getByTestId("input-naming-prefix"), {
      target: { value: "FIN-" },
    });
    fireEvent.change(screen.getByTestId("input-naming-suffix"), {
      target: { value: "-Grp" },
    });
    fireEvent.change(screen.getByTestId("input-naming-conflict"), {
      target: { value: "appendSuffix" },
    });

    fireEvent.click(screen.getByTestId("btn-save-template"));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Finance Standard",
        naming: {
          prefix: "FIN-",
          suffix: "-Grp",
          pattern: undefined,
          conflictBehavior: "appendSuffix",
        },
      }),
    );
  });

  it("asks a dynamic template for its membership rule and saves it without members", () => {
    const onCreate = vi.fn();
    render(<GroupTemplateTable templates={SAMPLE_TEMPLATES} onCreate={onCreate} />);
    fireEvent.click(screen.getByTestId("btn-add-template"));

    fireEvent.change(screen.getByTestId("input-template-name"), { target: { value: "Sales" } });
    expect(screen.queryByTestId("input-template-dynamic-rule")).toBeNull();
    fireEvent.change(screen.getByTestId("input-template-members"), { target: { value: "bob@contoso.com" } });
    fireEvent.change(screen.getByTestId("input-template-group-type"), { target: { value: "dynamic" } });
    expect(screen.queryByTestId("input-template-members")).toBeNull();

    // No rule yet: the template is not saved.
    fireEvent.click(screen.getByTestId("btn-save-template"));
    expect(onCreate).not.toHaveBeenCalled();
    expect(screen.getByTestId("template-form-error").textContent).toMatch(/rule cannot be empty/);

    fireEvent.change(screen.getByTestId("input-template-dynamic-rule"), {
      target: { value: '(user.department -eq "Sales")' },
    });
    fireEvent.click(screen.getByTestId("btn-save-template"));
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        groupType: "dynamic",
        members: [],
        settings: { dynamicRule: '(user.department -eq "Sales")' },
      }),
    );
  });

  it("saves the sender restriction of a distribution template, on unless unticked", () => {
    const onCreate = vi.fn();
    render(<GroupTemplateTable templates={SAMPLE_TEMPLATES} onCreate={onCreate} />);
    fireEvent.click(screen.getByTestId("btn-add-template"));

    fireEvent.change(screen.getByTestId("input-template-name"), { target: { value: "Enquiries" } });
    expect(screen.queryByTestId("input-template-internal-senders")).toBeNull();
    fireEvent.change(screen.getByTestId("input-template-group-type"), { target: { value: "distribution" } });
    const box = screen.getByTestId("input-template-internal-senders") as HTMLInputElement;
    expect(box.checked).toBe(true);

    fireEvent.click(box);
    fireEvent.click(screen.getByTestId("btn-save-template"));
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ groupType: "distribution", settings: { deliveryManagement: false } }),
    );
  });

  it("shows the plan's steps, warnings and blocking error in the DeployWizard preview", async () => {
    vi.spyOn(groupsApi, "deployGroupTemplate").mockResolvedValueOnce({
      templateId: "tpl-2",
      preview: true,
      plans: [
        {
          tenantId: "tenant-a",
          targetName: "DL-Staff",
          diff: ["Deploy template 'Staff' as 'DL-Staff' (distribution)", "Add 2 initial member(s)"],
          warnings: ["'bob@contoso.com' has no mailbox or mail address, so Exchange Online will not add it to this group."],
          valid: true,
        },
        {
          tenantId: "tenant-b",
          targetName: "Sales",
          diff: [],
          valid: false,
          error: "This dynamic template has no membership rule. Edit the template and add one.",
        },
      ],
      allValid: false,
    } as any);

    render(<GroupTemplateTable templates={SAMPLE_TEMPLATES} />);
    fireEvent.click(screen.getByTestId("action-deploy-tpl-2"));
    fireEvent.change(screen.getByTestId("input-wizard-targets"), { target: { value: "tenant-a, tenant-b" } });
    fireEvent.click(screen.getByTestId("btn-wizard-next-1"));
    fireEvent.click(screen.getByTestId("btn-wizard-preview"));

    await waitFor(() => {
      expect(screen.getByTestId("wizard-step-3")).toBeTruthy();
    });
    expect(screen.getByTestId("plan-diff-tenant-a").textContent).toContain("Add 2 initial member(s)");
    expect(screen.getByTestId("plan-warnings-tenant-a").textContent).toContain("has no mailbox or mail address");
    expect(screen.queryByTestId("plan-error-tenant-a")).toBeNull();
    expect(screen.getByTestId("plan-error-tenant-b").textContent).toContain("no membership rule");
    expect((screen.getByTestId("btn-wizard-confirm") as HTMLButtonElement).disabled).toBe(true);
  });

  it("walks through DeployWizard steps and renders plan and results", async () => {
    vi.spyOn(groupsApi, "deployGroupTemplate")
      .mockResolvedValueOnce({
        templateId: "tpl-1",
        preview: true,
        plans: [
          {
            tenantId: "tenant-a",
            targetName: "ENG-Engineering-Team",
            diff: ["Create group ENG-Engineering-Team"],
            valid: true,
            conflict: false,
          },
        ],
        allValid: true,
      } as any)
      .mockResolvedValueOnce({
        templateId: "tpl-1",
        success: true,
        deployments: [
          {
            id: "dep-1",
            templateId: "tpl-1",
            tenantId: "tenant-a",
            state: "succeeded",
            results: [{ step: "createGroup", status: "succeeded" }],
            createdBy: "admin",
          },
        ],
      } as any);

    render(<GroupTemplateTable templates={SAMPLE_TEMPLATES} />);

    // Click Deploy on row 1
    fireEvent.click(screen.getByTestId("action-deploy-tpl-1"));
    expect(screen.getByTestId("deploy-wizard")).toBeTruthy();
    expect(screen.getByTestId("wizard-step-1")).toBeTruthy();

    // Step 1: Targets
    fireEvent.change(screen.getByTestId("input-wizard-targets"), {
      target: { value: "tenant-a" },
    });
    fireEvent.click(screen.getByTestId("btn-wizard-next-1"));

    // Step 2: Variables
    expect(screen.getByTestId("wizard-step-2")).toBeTruthy();
    fireEvent.click(screen.getByTestId("btn-wizard-preview"));

    // Step 3: Plan Preview
    await waitFor(() => {
      expect(screen.getByTestId("wizard-step-3")).toBeTruthy();
    });
    expect(screen.getByTestId("plan-target-tenant-a")).toBeTruthy();
    expect(screen.getByText("ENG-Engineering-Team")).toBeTruthy();

    // Confirm & Deploy
    fireEvent.click(screen.getByTestId("btn-wizard-confirm"));

    // Step 4: Results
    await waitFor(() => {
      expect(screen.getByTestId("wizard-step-4")).toBeTruthy();
    });
    expect(screen.getByTestId("result-target-tenant-a")).toBeTruthy();
    expect(screen.getByTestId("state-target-tenant-a").textContent).toBe("succeeded");

    // Done button closes wizard
    fireEvent.click(screen.getByTestId("btn-wizard-done"));
    expect(screen.queryByTestId("deploy-wizard")).toBeNull();
  });
});
