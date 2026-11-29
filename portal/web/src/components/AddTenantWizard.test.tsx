/** @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AddTenantWizard } from "./AddTenantWizard";

async function advanceToConfirmation(): Promise<void> {
  fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 2
  fireEvent.change(screen.getByTestId("tenant-input"), {
    target: { value: "contoso.onmicrosoft.com" },
  });
  fireEvent.click(screen.getByTestId("resolve-tenant-btn"));
  await waitFor(() => {
    expect(screen.getByTestId("resolve-success-banner")).toBeTruthy();
  });
  fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 3
  fireEvent.change(screen.getByTestId("admin-upn-input"), {
    target: { value: "admin@contoso.onmicrosoft.com" },
  });
  fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 4
  fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 5
  fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 6
}

describe("AddTenantWizard (T-0031)", () => {
  it("renders all six step indicators in order", () => {
    const view = render(<AddTenantWizard />);
    try {
      expect(screen.getByTestId("wizard-stepper")).toBeTruthy();
      expect(screen.getByTestId("step-indicator-1").textContent).toContain("1. Setup Method");
      expect(screen.getByTestId("step-indicator-2").textContent).toContain("2. Tenant");
      expect(screen.getByTestId("step-indicator-3").textContent).toContain("3. Credentials");
      expect(screen.getByTestId("step-indicator-4").textContent).toContain("4. Groups & Vars");
      expect(screen.getByTestId("step-indicator-5").textContent).toContain("5. Test Connect");
      expect(screen.getByTestId("step-indicator-6").textContent).toContain("6. Confirmation");
    } finally {
      view.unmount();
    }
  });

  it("walks through step transitions, resolves tenant identity, and tests connection", async () => {
    const onResolve = vi.fn().mockResolvedValue({
      id: "00000000-0000-0000-0000-000000000001",
      displayName: "Contoso Corp",
      defaultDomain: "contoso.com",
    });

    const onTestConnection = vi.fn().mockResolvedValue({
      success: true,
      services: [
        { service: "Graph", status: "pass", connected: true },
        { service: "ExchangeOnline", status: "pass", connected: true },
        { service: "Purview", status: "pass", connected: true },
      ],
    });

    const onSubmit = vi.fn().mockResolvedValue({ success: true });
    const onComplete = vi.fn();

    const view = render(
      <AddTenantWizard
        onResolveTenant={onResolve}
        onTestConnection={onTestConnection}
        onSubmitOnboarding={onSubmit}
        onComplete={onComplete}
      />,
    );

    try {
      // Step 1: Select Method
      expect(screen.getByTestId("wizard-step-1")).toBeTruthy();
      fireEvent.click(screen.getByTestId("method-create-app"));
      fireEvent.click(screen.getByTestId("wizard-next-btn"));

      // Step 2: Tenant Identity
      expect(screen.getByTestId("wizard-step-2")).toBeTruthy();
      const tenantInput = screen.getByTestId("tenant-input");
      fireEvent.change(tenantInput, { target: { value: "contoso.onmicrosoft.com" } });
      fireEvent.click(screen.getByTestId("resolve-tenant-btn"));

      await waitFor(() => {
        expect(onResolve).toHaveBeenCalledWith("contoso.onmicrosoft.com");
        expect(screen.getByTestId("resolve-success-banner")).toBeTruthy();
      });

      fireEvent.click(screen.getByTestId("wizard-next-btn"));

      // Step 3: Credentials
      expect(screen.getByTestId("wizard-step-3")).toBeTruthy();
      const adminUpnInput = screen.getByTestId("admin-upn-input");
      fireEvent.change(adminUpnInput, { target: { value: "admin@contoso.onmicrosoft.com" } });
      fireEvent.click(screen.getByTestId("wizard-next-btn"));

      // Step 4: Groups & Variables
      expect(screen.getByTestId("wizard-step-4")).toBeTruthy();
      fireEvent.click(screen.getByTestId("wizard-next-btn"));

      // Step 5: Test Connection
      expect(screen.getByTestId("wizard-step-5")).toBeTruthy();
      fireEvent.click(screen.getByTestId("run-test-connection-btn"));

      await waitFor(() => {
        expect(onTestConnection).toHaveBeenCalled();
        expect(screen.getByTestId("service-result-Graph")).toBeTruthy();
        expect(screen.getByTestId("service-result-ExchangeOnline")).toBeTruthy();
        expect(screen.getByTestId("service-result-Purview")).toBeTruthy();
      });

      fireEvent.click(screen.getByTestId("wizard-next-btn"));

      // Step 6: Confirmation
      expect(screen.getByTestId("wizard-step-6")).toBeTruthy();
      expect(screen.getByTestId("high-impact-warning")).toBeTruthy();

      const submitBtn = screen.getByTestId("wizard-submit-btn");
      expect(submitBtn.hasAttribute("disabled")).toBe(true);

      // Check confirm checkbox
      const checkbox = screen.getByTestId("confirm-checkbox");
      fireEvent.click(checkbox);
      expect(submitBtn.hasAttribute("disabled")).toBe(false);

      // Submit
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalled();
        expect(onComplete).toHaveBeenCalled();
      });
    } finally {
      view.unmount();
    }
  });

  it("opts in to operator write groups and sends the danger confirmation (T-0917)", async () => {
    const onSubmit = vi.fn().mockResolvedValue({ success: true });
    const onComplete = vi.fn();
    const view = render(
      <AddTenantWizard onSubmitOnboarding={onSubmit} onComplete={onComplete} />,
    );

    try {
      await advanceToConfirmation();

      expect(screen.getByTestId("writer-reader-note")).toBeTruthy();
      fireEvent.click(screen.getByTestId("enable-write-access"));
      fireEvent.click(screen.getByTestId("write-group-identity"));
      fireEvent.click(screen.getByTestId("write-group-intune"));

      fireEvent.click(screen.getByTestId("confirm-checkbox"));
      const submitBtn = screen.getByTestId("wizard-submit-btn");
      // Dangerous groups still need the explicit danger confirmation.
      expect(submitBtn.hasAttribute("disabled")).toBe(true);
      fireEvent.click(screen.getByTestId("confirm-dangerous"));
      expect(submitBtn.hasAttribute("disabled")).toBe(false);

      fireEvent.click(submitBtn);
      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId("onboarding-result")).toBeTruthy();
        expect(screen.getByTestId("operator-result")).toBeTruthy();
      });

      // T-0977: onboarding ends by showing the one step it cannot do, with the
      // operator app's part because write access was requested.
      const powerBi = screen.getByTestId("onboarding-power-bi-guide") as HTMLDetailsElement;
      expect(powerBi.open).toBe(true);
      expect(screen.getByTestId("onboarding-power-bi-guide-update-setting")).toBeTruthy();

      const payload = onSubmit.mock.calls[0]![0] as Record<string, unknown>;
      expect(payload["includeWritePermissions"]).toBe(true);
      expect(payload["writePermissionGroups"]).toEqual(["identity", "intune"]);
      expect(payload["confirmDangerous"]).toBe(true);
      expect(payload["confirmed"]).toBe(true);
    } finally {
      view.unmount();
    }
  });

  it("stays reader-only when write access is declined (T-0917)", async () => {
    const onSubmit = vi.fn().mockResolvedValue({ success: true });
    const view = render(<AddTenantWizard onSubmitOnboarding={onSubmit} />);

    try {
      await advanceToConfirmation();
      fireEvent.click(screen.getByTestId("confirm-checkbox"));
      fireEvent.click(screen.getByTestId("wizard-submit-btn"));

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId("reader-only-result")).toBeTruthy();
      });

      // T-0977: a reader-only tenant gets the reader app's steps only.
      expect(screen.getByTestId("onboarding-power-bi-guide").textContent).toContain("M365-Assess-Reader");
      expect(screen.queryByTestId("onboarding-power-bi-guide-update-setting")).toBeNull();

      const payload = onSubmit.mock.calls[0]![0] as Record<string, unknown>;
      expect(payload["includeWritePermissions"]).toBeUndefined();
      expect(payload["writePermissionGroups"]).toBeUndefined();
    } finally {
      view.unmount();
    }
  });

  it("shows, updates, and clears the device code while a headless job waits (T-0916)", async () => {
    let release: (value: Record<string, unknown>) => void = () => {};
    const gate = new Promise<Record<string, unknown>>((resolve) => {
      release = resolve;
    });
    const onSubmit = vi.fn().mockReturnValue(gate);
    const snapshots = [
      {
        state: "pending" as const,
        events: [
          {
            sequence: 1,
            kind: "device-code" as const,
            signIn: "graph-bootstrap",
            provider: "Microsoft Graph",
            code: "AAAA-BBBB",
            verificationUrl: "https://microsoft.com/devicelogin",
            expiresAt: "2026-06-01T12:15:00.000Z",
          },
        ],
      },
      {
        state: "pending" as const,
        events: [
          {
            sequence: 2,
            kind: "device-code" as const,
            signIn: "graph-bootstrap",
            provider: "Microsoft Graph",
            code: "CCCC-DDDD",
            verificationUrl: "https://microsoft.com/devicelogin",
            expiresAt: "2026-06-01T12:15:00.000Z",
          },
        ],
      },
      {
        state: "pending" as const,
        events: [
          {
            sequence: 3,
            kind: "sign-in-complete" as const,
            signIn: "graph-bootstrap",
            provider: "Microsoft Graph",
            account: "admin@contoso.onmicrosoft.com",
          },
        ],
      },
    ];
    let snapshotIndex = 0;
    const watch = vi.fn(async (_progressId: string, _since: number) =>
      snapshots[Math.min(snapshotIndex++, snapshots.length - 1)]!,
    );

    const view = render(
      <AddTenantWizard
        onSubmitOnboarding={onSubmit}
        onWatchOnboardingProgress={watch}
        progressPollIntervalMs={10}
      />,
    );

    try {
      await advanceToConfirmation();
      fireEvent.click(screen.getByTestId("confirm-checkbox"));
      fireEvent.click(screen.getByTestId("wizard-submit-btn"));

      await waitFor(() => {
        expect(screen.getByTestId("device-code-panel")).toBeTruthy();
        expect(screen.getByTestId("device-code-value").textContent).toBe("AAAA-BBBB");
        expect(screen.getByTestId("device-code-url").textContent).toBe(
          "https://microsoft.com/devicelogin",
        );
      });

      // A later poll supersedes the previous code.
      await waitFor(() => {
        expect(screen.getByTestId("device-code-value").textContent).toBe("CCCC-DDDD");
      });

      // Sign-in completion clears the code so a stale one is never shown.
      await waitFor(() => {
        expect(screen.queryByTestId("device-code-panel")).toBeNull();
        expect(screen.getByTestId("device-code-signed-in")).toBeTruthy();
      });

      const payload = onSubmit.mock.calls[0]![0] as Record<string, unknown>;
      expect(typeof payload["progressId"]).toBe("string");
      expect((payload["progressId"] as string).length).toBeGreaterThan(0);
      expect(watch.mock.calls[0]![0]).toBe(payload["progressId"]);

      release({ success: true });
      await waitFor(() => {
        expect(screen.queryByTestId("device-code-panel")).toBeNull();
      });
    } finally {
      view.unmount();
    }
  });

  it("keeps the code visible with a copy action and marks it expired after its lifetime", async () => {
    let release: (value: Record<string, unknown>) => void = () => {};
    const gate = new Promise<Record<string, unknown>>((resolve) => {
      release = resolve;
    });
    const watch = vi.fn(async () => ({
      state: "pending" as const,
      events: [
        {
          sequence: 1,
          kind: "device-code" as const,
          signIn: "exchange-online",
          provider: "Exchange Online",
          code: "EXO-9999",
          verificationUrl: "https://microsoft.com/devicelogin",
          expiresAt: "2020-01-01T00:00:00.000Z",
        },
      ],
    }));

    const view = render(
      <AddTenantWizard
        onSubmitOnboarding={vi.fn().mockReturnValue(gate)}
        onWatchOnboardingProgress={watch}
        progressPollIntervalMs={10}
      />,
    );

    try {
      await advanceToConfirmation();
      fireEvent.click(screen.getByTestId("confirm-checkbox"));
      fireEvent.click(screen.getByTestId("wizard-submit-btn"));

      await waitFor(() => {
        expect(screen.getByTestId("device-code-value").textContent).toBe("EXO-9999");
        expect(screen.getByTestId("device-code-expired")).toBeTruthy();
      });

      // Copying must not throw when the clipboard API is unavailable (jsdom).
      fireEvent.click(screen.getByTestId("copy-device-code"));
      expect(screen.getByTestId("copy-device-code")).toBeTruthy();

      release({ success: true });
      await waitFor(() => expect(screen.queryByTestId("device-code-panel")).toBeNull());
    } finally {
      view.unmount();
    }
  });

  it("surfaces inline per-service connection test failures", async () => {
    const onTestConnection = vi.fn().mockResolvedValue({
      success: false,
      services: [
        { service: "Graph", status: "pass", connected: true },
        { service: "ExchangeOnline", status: "fail", connected: false, error: "EXO timeout" },
        { service: "Purview", status: "pass", connected: true },
      ],
    });

    const view = render(<AddTenantWizard onTestConnection={onTestConnection} />);

    try {
      // Advance to step 5 directly by filling minimal inputs
      fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 2

      const tenantInput = screen.getByTestId("tenant-input");
      fireEvent.change(tenantInput, { target: { value: "00000000-0000-0000-0000-000000000001" } });
      fireEvent.click(screen.getByTestId("resolve-tenant-btn")); // resolve

      await waitFor(() => {
        expect(screen.getByTestId("resolve-success-banner")).toBeTruthy();
      });
      fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 3

      const adminUpn = screen.getByTestId("admin-upn-input");
      fireEvent.change(adminUpn, { target: { value: "admin@test.com" } });
      fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 4

      fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 5
      expect(screen.getByTestId("wizard-step-5")).toBeTruthy();

      fireEvent.click(screen.getByTestId("run-test-connection-btn"));

      await waitFor(() => {
        expect(screen.getByTestId("service-result-ExchangeOnline")).toBeTruthy();
        expect(screen.getByTestId("service-result-ExchangeOnline").textContent).toContain("fail");
        expect(screen.getByTestId("service-result-ExchangeOnline").textContent).toContain("EXO timeout");
      });

      // The probe is advisory: a failed service must not block onboarding
      const nextBtn = screen.getByTestId("wizard-next-btn");
      expect(nextBtn.hasAttribute("disabled")).toBe(false);
    } finally {
      view.unmount();
    }
  });

  it("explains that testing happens after onboarding when no probe handler is wired", async () => {
    const view = render(<AddTenantWizard />);

    try {
      fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 2
      fireEvent.change(screen.getByTestId("tenant-input"), { target: { value: "contoso.onmicrosoft.com" } });
      fireEvent.click(screen.getByTestId("resolve-tenant-btn"));
      await waitFor(() => {
        expect(screen.getByTestId("resolve-success-banner")).toBeTruthy();
      });
      fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 3
      fireEvent.change(screen.getByTestId("admin-upn-input"), { target: { value: "admin@contoso.onmicrosoft.com" } });
      fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 4
      fireEvent.click(screen.getByTestId("wizard-next-btn")); // step 5

      expect(screen.getByTestId("test-after-onboarding-note")).toBeTruthy();
      expect(screen.queryByTestId("run-test-connection-btn")).toBeNull();
      expect(screen.queryByTestId("service-result-Graph")).toBeNull();
      expect(screen.getByTestId("wizard-next-btn").hasAttribute("disabled")).toBe(false);
    } finally {
      view.unmount();
    }
  });

  it("strictly enforces theme tokens and contains zero colour literals", () => {
    const files = [
      "src/components/AddTenantWizard.tsx",
      "src/app/tenants/new/page.tsx",
    ];

    for (const file of files) {
      const code = readFileSync(join(process.cwd(), file), "utf8");

      expect(code, `${file} contains hex color literal`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(code, `${file} contains rgb color literal`).not.toMatch(/\brgba?\s*\(/i);
      expect(code, `${file} contains hsl color literal`).not.toMatch(/\bhsla?\s*\(/i);
    }
  });
});
