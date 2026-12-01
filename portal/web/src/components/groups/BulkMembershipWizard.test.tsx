/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { BulkMembershipWizard } from "./BulkMembershipWizard";
import * as groupsApi from "../../lib/groupsApi";
import * as usersApi from "../../lib/usersApi";
import type { TenantUser } from "../../lib/usersApi";

const SAMPLE_USERS: TenantUser[] = [
  {
    id: "00000000-0000-0000-0000-000000000001",
    displayName: "Alice Anderson",
    userPrincipalName: "alice@example.invalid",
    userType: "member",
    licenses: ["E5"],
    mfaState: "registered",
    lastSignInDateTime: null,
    status: "enabled",
    department: "Engineering",
  },
  {
    id: "00000000-0000-0000-0000-000000000002",
    displayName: "Bob Brown",
    userPrincipalName: "bob@example.invalid",
    userType: "guest",
    licenses: [],
    mfaState: "notRegistered",
    lastSignInDateTime: null,
    status: "enabled",
    department: "Finance",
  },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("BulkMembershipWizard (T-0268)", () => {
  it("renders a searchable tenant user picker, selects users, previews diff, and applies changes", async () => {
    vi.spyOn(usersApi, "listTenantUsers").mockResolvedValue({
      items: SAMPLE_USERS,
      nextCursor: null,
    });

    const invokeSpy = vi.spyOn(groupsApi, "invokeBulkMembership")
      .mockResolvedValueOnce({
        tenantId: "tenant-test",
        groupId: "grp-123",
        role: "members",
        operation: "add",
        total: 1,
        toAdd: 1,
        toRemove: 0,
        toSkip: 0,
        diff: ["Add 00000000-0000-0000-0000-000000000001 to members"],
        planRows: [
          { user: "00000000-0000-0000-0000-000000000001", action: "add", reason: "Will add" },
        ],
        dryRun: true,
      })
      .mockResolvedValueOnce({
        success: true,
        plan: {} as any,
        results: [
          { user: "00000000-0000-0000-0000-000000000001", status: "added" },
        ],
      });

    const onDone = vi.fn();
    render(
      <BulkMembershipWizard
        tenantId="tenant-test"
        groupId="grp-123"
        groupName="Engineering"
        onDone={onDone}
      />,
    );

    // Wait for picker users to load
    await waitFor(() => {
      expect(screen.getByTestId("bulk-user-picker-list")).toBeTruthy();
    });
    expect(screen.getByTestId("picker-user-00000000-0000-0000-0000-000000000001")).toBeTruthy();
    expect(screen.getByTestId("picker-user-00000000-0000-0000-0000-000000000002")).toBeTruthy();

    // Filter by search
    fireEvent.change(screen.getByTestId("input-bulk-user-search"), {
      target: { value: "alice" },
    });
    expect(screen.getByTestId("picker-user-00000000-0000-0000-0000-000000000001")).toBeTruthy();
    expect(screen.queryByTestId("picker-user-00000000-0000-0000-0000-000000000002")).toBeNull();

    // Select Alice via checkbox
    fireEvent.click(screen.getByTestId("checkbox-user-00000000-0000-0000-0000-000000000001"));
    expect(screen.getByTestId("selected-chip-00000000-0000-0000-0000-000000000001")).toBeTruthy();

    // Preview Diff
    fireEvent.click(screen.getByTestId("btn-bulk-preview"));
    await waitFor(() => {
      expect(screen.getByTestId("bulk-step-2")).toBeTruthy();
    });

    expect(invokeSpy).toHaveBeenCalledWith("tenant-test", "grp-123", "members", {
      operation: "add",
      users: ["00000000-0000-0000-0000-000000000001"],
      preview: true,
    });
    // Diff line substitutes friendly display name & UPN
    expect(screen.getByText("Add Alice Anderson (alice@example.invalid) to members")).toBeTruthy();

    // Confirm & Apply
    fireEvent.click(screen.getByTestId("btn-bulk-confirm"));
    await waitFor(() => {
      expect(screen.getByTestId("bulk-step-3")).toBeTruthy();
    });

    expect(invokeSpy).toHaveBeenCalledWith("tenant-test", "grp-123", "members", {
      operation: "add",
      users: ["00000000-0000-0000-0000-000000000001"],
      preview: false,
    });
    const row = screen.getByTestId("row-result-00000000-0000-0000-0000-000000000001");
    expect(row.textContent).toContain("Alice Anderson");
    expect(row.textContent).toContain("alice@example.invalid");

    fireEvent.click(screen.getByTestId("btn-bulk-done"));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("supports manual entry and CSV fallback alongside the picker", async () => {
    vi.spyOn(usersApi, "listTenantUsers").mockRejectedValue(new Error("Directory offline"));

    const invokeSpy = vi.spyOn(groupsApi, "invokeBulkMembership")
      .mockResolvedValueOnce({
        tenantId: "tenant-test",
        groupId: "grp-123",
        role: "members",
        operation: "add",
        total: 2,
        toAdd: 1,
        toRemove: 0,
        toSkip: 1,
        diff: ["Add alice@example.invalid to members"],
        planRows: [
          { user: "alice@example.invalid", action: "add", reason: "Will add" },
          { user: "bob@example.invalid", action: "skip", reason: "Already a member" },
        ],
        dryRun: true,
      })
      .mockResolvedValueOnce({
        success: true,
        plan: {} as any,
        results: [
          { user: "alice@example.invalid", status: "added" },
          { user: "bob@example.invalid", status: "skipped", reason: "Already a member" },
        ],
      });

    const onDone = vi.fn();
    render(
      <BulkMembershipWizard
        tenantId="tenant-test"
        groupId="grp-123"
        groupName="Engineering"
        onDone={onDone}
      />,
    );

    expect(screen.getByTestId("bulk-step-1")).toBeTruthy();
    expect(screen.getByTestId("select-bulk-role")).toBeTruthy();
    expect(screen.getByTestId("select-bulk-operation")).toBeTruthy();
    expect(screen.getByTestId("input-bulk-users")).toBeTruthy();
    expect(screen.getByTestId("input-bulk-csv")).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByTestId("bulk-users-error")).toBeTruthy();
    });

    // Type users manually
    fireEvent.change(screen.getByTestId("input-bulk-users"), {
      target: { value: "alice@example.invalid\nbob@example.invalid" },
    });

    fireEvent.click(screen.getByTestId("btn-bulk-preview"));
    await waitFor(() => {
      expect(screen.getByTestId("bulk-step-2")).toBeTruthy();
    });

    expect(invokeSpy).toHaveBeenCalledWith("tenant-test", "grp-123", "members", {
      operation: "add",
      users: ["alice@example.invalid", "bob@example.invalid"],
      preview: true,
    });
    expect(screen.getByText("Add alice@example.invalid to members")).toBeTruthy();

    fireEvent.click(screen.getByTestId("btn-bulk-confirm"));
    await waitFor(() => {
      expect(screen.getByTestId("bulk-step-3")).toBeTruthy();
    });

    expect(screen.getByTestId("row-result-alice@example.invalid")).toBeTruthy();
    expect(screen.getByTestId("row-result-bob@example.invalid")).toBeTruthy();

    fireEvent.click(screen.getByTestId("btn-bulk-done"));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
