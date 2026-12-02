/** @vitest-environment jsdom */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { resetTenantNames, useTenantName } from "./tenantNames";

function Name({ tenantId }: { readonly tenantId: string | null }): React.ReactElement {
  const name = useTenantName(tenantId);
  return <span data-testid="name">{name ?? "(none)"}</span>;
}

function tenantsResponse(): Response {
  return new Response(
    JSON.stringify({
      items: [
        { id: "AAAAAAAA-0000-0000-0000-000000000001", displayName: "Contoso" },
        { id: "bbbbbbbb-0000-0000-0000-000000000002", displayName: "Fabrikam" },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

beforeEach(() => {
  resetTenantNames();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useTenantName", () => {
  it("returns the display name for a tenant id, whatever its letter case", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => tenantsResponse()));

    render(<Name tenantId="aaaaaaaa-0000-0000-0000-000000000001" />);

    await waitFor(() => expect(screen.getByTestId("name").textContent).toBe("Contoso"));
  });

  it("reads the tenant list once for every caller on the page", async () => {
    const fetchMock = vi.fn(async () => tenantsResponse());
    vi.stubGlobal("fetch", fetchMock);

    render(
      <>
        <Name tenantId="aaaaaaaa-0000-0000-0000-000000000001" />
        <Name tenantId="bbbbbbbb-0000-0000-0000-000000000002" />
      </>,
    );

    await waitFor(() => expect(screen.getAllByTestId("name").map((el) => el.textContent)).toEqual(["Contoso", "Fabrikam"]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns null for an unknown tenant, an empty id, or a failed read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));

    const view = render(<Name tenantId="cccccccc-0000-0000-0000-000000000003" />);
    await Promise.resolve();
    expect(screen.getByTestId("name").textContent).toBe("(none)");

    view.rerender(<Name tenantId={null} />);
    expect(screen.getByTestId("name").textContent).toBe("(none)");
  });

  it("asks again after a failed read", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(tenantsResponse());
    vi.stubGlobal("fetch", fetchMock);

    const view = render(<Name tenantId="aaaaaaaa-0000-0000-0000-000000000001" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await Promise.resolve();

    view.rerender(<Name tenantId="bbbbbbbb-0000-0000-0000-000000000002" />);
    await waitFor(() => expect(screen.getByTestId("name").textContent).toBe("Fabrikam"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
