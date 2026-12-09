/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EvidenceLibraryView } from "@m365-assess/contracts/evidence";
import { EvidenceLocker } from "./EvidenceLocker";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LIBRARY_FIXTURE: EvidenceLibraryView = {
  tenantId: "t-1",
  tenantName: "Acme Corp",
  defaultIntervalDays: 90,
  summary: {
    totalArtifacts: 1,
    freshCount: 1,
    expiringSoonCount: 0,
    staleCount: 0,
    linkedControlsCount: 1,
    totalBytes: 256,
  },
  artifacts: [
    {
      id: "art-1",
      tenantId: "t-1",
      filename: "bitlocker.json",
      title: "BitLocker Verification",
      description: "Encrypted OS drives",
      sha256: "a".repeat(64),
      mediaType: "application/json",
      sizeBytes: 256,
      source: "assessment-run",
      sourceRef: "run-1",
      collectedAt: "2026-12-08T10:00:00.000Z",
      collectedBy: "system:assessment-run",
      storageRef: "evidence/t-1/blobs/aa/" + "a".repeat(64),
      links: [{ artifactId: "art-1", frameworkId: "cis-controls-v8", controlId: "3.6", checkId: "WIN-DISK-001", findingId: null }],
      freshness: "fresh",
      ageDays: 1,
      intervalDays: 90,
      expiresAt: "2027-03-08T10:00:00.000Z",
    },
  ],
  policies: [],
  exports: [],
};

describe("EvidenceLocker", () => {
  it("renders artifacts, uploads manual text evidence, collects from runs, and creates an auditor ZIP export", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });

      if (url.includes("/evidence/collect") && method === "POST") {
        return json(200, { runsProcessed: 1, createdCount: 2, deduplicatedCount: 0, linkedControlsCount: 5 });
      }
      if (url.includes("/evidence/exports") && method === "POST") {
        return json(201, {
          id: "exp-1",
          tenantId: "t-1",
          frameworkId: "cis-controls-v8",
          periodStart: null,
          periodEnd: null,
          includeSuperseded: false,
          artifactCount: 1,
          sha256: "b".repeat(64),
          sizeBytes: 1024,
          storageRef: "evidence/t-1/exports/exp-1.zip",
          createdBy: "op-1",
          createdAt: "2026-12-08T12:00:00.000Z",
        });
      }
      if (url.includes("/evidence") && method === "POST") {
        return json(201, {
          ...LIBRARY_FIXTURE.artifacts[0],
          id: "art-2",
          title: "SSH Hardening Output",
          filename: "sshd.txt",
        });
      }
      return json(200, LIBRARY_FIXTURE);
    });

    render(<EvidenceLocker tenantId="t-1" fetcher={fetcher} />);

    const row = await screen.findByTestId("evidence-row-art-1");
    expect(row.textContent).toContain("BitLocker Verification");
    expect(row.textContent).toContain("Fresh");

    // Collect from runs
    fireEvent.click(screen.getByTestId("evidence-collect-btn"));
    await waitFor(() => expect(screen.getByTestId("evidence-notice").textContent).toContain("2 new artifact(s)"));

    // Upload text evidence
    fireEvent.click(screen.getByTestId("evidence-upload-toggle"));
    fireEvent.change(screen.getByLabelText("Artifact title"), { target: { value: "SSH Hardening Output" } });
    fireEvent.change(screen.getByLabelText("Upload control ID"), { target: { value: "4.6" } });
    fireEvent.change(screen.getByLabelText("Evidence text content"), { target: { value: "permitrootlogin no" } });
    fireEvent.click(screen.getByTestId("evidence-upload-submit"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/evidence"))).toBe(true));

    // Export auditor ZIP
    fireEvent.click(screen.getByTestId("evidence-export-toggle"));
    fireEvent.click(screen.getByTestId("evidence-export-submit"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/evidence/exports"))).toBe(true));
  });
});
