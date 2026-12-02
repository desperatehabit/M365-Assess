/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { GroupDetailDrawer } from "./GroupDetailDrawer";
import type { GroupItem, GroupMembership } from "../../lib/groupsApi";

afterEach(() => {
  cleanup();
});

const TENANT = "tenant-a";

const GROUP: GroupItem = {
  id: "11111111-2222-4333-8444-555555555555",
  name: "Finance Team",
  displayName: "Finance Team",
  description: "Finance staff",
  type: "security",
  groupType: "security",
  membershipCount: 2,
  ownerCount: 1,
  hiddenFromAddressListsEnabled: false,
  deliveryManagementEnabled: false,
  dynamicRule: "",
  isDynamic: false,
};

const MEMBERSHIP: GroupMembership = {
  tenantId: TENANT,
  groupId: GROUP.id,
  owners: [{ id: "o-1", displayName: "Olive Owner", userPrincipalName: "olive@contoso.com", mail: null, type: "user" }],
  ownerCount: 1,
  ownersTruncated: false,
  members: [
    { id: "m-1", displayName: "Mia Member", userPrincipalName: "mia@contoso.com", mail: null, type: "user" },
    { id: "g-1", displayName: "Nested Team", userPrincipalName: null, mail: "nested@contoso.com", type: "group" },
  ],
  membershipCount: 2,
  membersTruncated: false,
};

describe("GroupDetailDrawer", () => {
  it("reads owners and members when the list payload did not carry them", async () => {
    const loadMembership = vi.fn().mockResolvedValue(MEMBERSHIP);
    render(<GroupDetailDrawer group={GROUP} open tenantId={TENANT} onClose={() => {}} loadMembership={loadMembership} />);

    expect(screen.getByTestId("drawer-members-section-loading")).toBeTruthy();
    expect(screen.getByTestId("drawer-owners-section-loading")).toBeTruthy();

    const members = screen.getByTestId("drawer-members-section");
    await waitFor(() => expect(within(members).getByText(/Mia Member \(mia@contoso\.com\)/)).toBeTruthy());

    expect(loadMembership).toHaveBeenCalledTimes(1);
    expect(loadMembership).toHaveBeenCalledWith(TENANT, GROUP.id);
    expect(within(screen.getByTestId("drawer-owners-section")).getByText(/Olive Owner \(olive@contoso\.com\)/)).toBeTruthy();
    // A nested group is named as one and falls back to its mail address.
    const nested = within(members).getByText(/Nested Team \(nested@contoso\.com\)/);
    expect(nested.textContent).toContain("Group");
    expect(screen.queryByTestId("drawer-members-section-loading")).toBeNull();
  });

  it("uses the count from the fresh read, not the list's", async () => {
    const loadMembership = vi.fn().mockResolvedValue({ ...MEMBERSHIP, membershipCount: 2 });
    render(
      <GroupDetailDrawer
        group={{ ...GROUP, membershipCount: 0 }}
        open
        tenantId={TENANT}
        onClose={() => {}}
        loadMembership={loadMembership}
      />,
    );

    const members = screen.getByTestId("drawer-members-section");
    expect(within(members).getByText("Members (0)")).toBeTruthy();
    await waitFor(() => expect(within(members).getByText("Members (2)")).toBeTruthy());
  });

  it("says how many rows were left out of a large group", async () => {
    const loadMembership = vi.fn().mockResolvedValue({ ...MEMBERSHIP, membershipCount: 950, membersTruncated: true });
    render(<GroupDetailDrawer group={GROUP} open tenantId={TENANT} onClose={() => {}} loadMembership={loadMembership} />);

    await waitFor(() =>
      expect(screen.getByTestId("drawer-members-section-truncated").textContent).toBe("Showing the first 2 of 950 members."),
    );
    expect(screen.queryByTestId("drawer-owners-section-truncated")).toBeNull();
  });

  it("shows an empty group as having no members", async () => {
    const loadMembership = vi
      .fn()
      .mockResolvedValue({ ...MEMBERSHIP, members: [], membershipCount: 0, owners: [], ownerCount: 0 });
    render(<GroupDetailDrawer group={GROUP} open tenantId={TENANT} onClose={() => {}} loadMembership={loadMembership} />);

    await waitFor(() => expect(screen.getByText("No members")).toBeTruthy());
    expect(screen.getByText("No owners")).toBeTruthy();
  });

  it("reports a failed read and keeps the settings visible", async () => {
    const loadMembership = vi.fn().mockRejectedValue(new Error("worker timed out"));
    render(<GroupDetailDrawer group={GROUP} open tenantId={TENANT} onClose={() => {}} loadMembership={loadMembership} />);

    await waitFor(() =>
      expect(screen.getByTestId("drawer-members-section-error").textContent).toBe("Could not load members: worker timed out"),
    );
    expect(screen.getByTestId("drawer-owners-section-error")).toBeTruthy();
    expect(screen.getByTestId("drawer-settings-section")).toBeTruthy();
  });

  it("does not read again when the rows came with the list payload", () => {
    const loadMembership = vi.fn().mockResolvedValue(MEMBERSHIP);
    const withRows: GroupItem = {
      ...GROUP,
      owners: [{ id: "o-9", displayName: "Listed Owner", userPrincipalName: "listed.owner@contoso.com" }],
      members: [{ id: "m-9", displayName: "Listed Member", userPrincipalName: "listed.member@contoso.com" }],
    };
    render(<GroupDetailDrawer group={withRows} open tenantId={TENANT} onClose={() => {}} loadMembership={loadMembership} />);

    expect(loadMembership).not.toHaveBeenCalled();
    expect(screen.getByText("Listed Member (listed.member@contoso.com)")).toBeTruthy();
    expect(screen.getByText("Listed Owner (listed.owner@contoso.com)")).toBeTruthy();
  });

  it("falls back to the list counts when no tenant is given", () => {
    const loadMembership = vi.fn().mockResolvedValue(MEMBERSHIP);
    render(<GroupDetailDrawer group={GROUP} open onClose={() => {}} loadMembership={loadMembership} />);

    expect(loadMembership).not.toHaveBeenCalled();
    expect(screen.getByText("2 member(s)")).toBeTruthy();
    expect(screen.getByText("1 owner(s)")).toBeTruthy();
  });

  it("does not read while closed", () => {
    const loadMembership = vi.fn().mockResolvedValue(MEMBERSHIP);
    render(
      <GroupDetailDrawer group={GROUP} open={false} tenantId={TENANT} onClose={() => {}} loadMembership={loadMembership} />,
    );

    expect(loadMembership).not.toHaveBeenCalled();
    expect(screen.queryByTestId("group-detail-drawer")).toBeNull();
  });

  it("ignores a read that finishes after another group was opened", async () => {
    let finishFirst: (value: GroupMembership) => void = () => {};
    const first = new Promise<GroupMembership>((resolve) => {
      finishFirst = resolve;
    });
    const other: GroupItem = { ...GROUP, id: "66666666-7777-4888-8999-aaaaaaaaaaaa", name: "Other Team" };
    const loadMembership = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce({
        ...MEMBERSHIP,
        groupId: other.id,
        members: [{ id: "m-2", displayName: "Second Group Member", userPrincipalName: null, mail: null, type: "user" }],
        membershipCount: 1,
      });

    const view = render(
      <GroupDetailDrawer group={GROUP} open tenantId={TENANT} onClose={() => {}} loadMembership={loadMembership} />,
    );
    view.rerender(
      <GroupDetailDrawer group={other} open tenantId={TENANT} onClose={() => {}} loadMembership={loadMembership} />,
    );

    await waitFor(() => expect(screen.getByText("Second Group Member")).toBeTruthy());
    finishFirst(MEMBERSHIP);
    await Promise.resolve();

    expect(screen.queryByText(/Mia Member/)).toBeNull();
    expect(screen.getByText("Second Group Member")).toBeTruthy();
  });
});
