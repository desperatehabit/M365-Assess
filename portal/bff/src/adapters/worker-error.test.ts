// T-0961: a failed worker's 502 carries the reason, not the PowerShell error location.
// The fixtures are real PowerShell 7 ConciseView stderr (ANSI colours included), captured with
// stderr redirected the way the BFF runs workers.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AppError } from "../errors.js";
import { FeatureWorkerError } from "../jobs/feature-worker.js";
import type { CredentialRecord, CredentialStoreRow } from "../routes/credentials.js";
import { summarizeWorkerDiagnostics } from "./worker-error.js";
import { createTenantWorker, type WorkerRunner } from "./workers.js";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "__fixtures__", "worker-stderr");
const fixture = (name: string): string => readFileSync(path.join(FIXTURES, name), "utf8");

const GRAPH_SUMMARY =
  "400 Bad Request: Parsing OData Select and Expand failed: Could not find a property named 'sharingCapability' on type 'microsoft.graph.site'." +
  " [GET https://graph.microsoft.com/v1.0/sites/getAllSites?$select=id,displayName,webUrl,sharingCapability&$top=999]";

describe("summarizeWorkerDiagnostics (T-0961)", () => {
  it("reports a Graph failure's status, message and request instead of its location", () => {
    const summary = summarizeWorkerDiagnostics(fixture("graph.txt"));
    expect(summary).toBe(`${GRAPH_SUMMARY} (at Get-SharePointSites.ps1:22)`);
    expect(summary).not.toMatch(/\x1b|Line \||~~~/);
  });

  it("reports a thrown message", () => {
    expect(summarizeWorkerDiagnostics(fixture("plain.txt"))).toBe(
      "Contacts job has unsupported schemaVersion: (at Get-Contacts.ps1:1)",
    );
  });

  it("reports a parameter-binding error", () => {
    expect(summarizeWorkerDiagnostics(fixture("binding.txt"))).toBe(
      "A parameter cannot be found that matches parameter name 'Properties'. (at Get-Contacts.ps1:1)",
    );
  });

  it("still finds the Graph reason when the 2 KiB tail starts mid-message", () => {
    const text = fixture("graph.txt");
    const tail = text.slice(text.indexOf("HTTP/2.0") - 20);
    const summary = summarizeWorkerDiagnostics(tail);
    expect(summary).toContain("Parsing OData Select and Expand failed");
    expect(summary).not.toContain("(at ");
  });

  it("keeps a plain stderr line as it is", () => {
    expect(summarizeWorkerDiagnostics("ConflictBlocked: name taken\n")).toBe("ConflictBlocked: name taken");
    expect(summarizeWorkerDiagnostics("")).toBe("");
  });
});

describe("createTenantWorker failure message (T-0961)", () => {
  const CRED: CredentialRecord = {
    id: "c",
    tenantId: "t-a",
    authMethod: "certificate-thumbprint",
    clientId: "app-1",
    secretRef: "thumbprint://ABC",
    thumbprint: "ABC",
    environment: "commercial",
    expiresOn: null,
    lastValidated: null,
    createdAt: "",
    updatedAt: "",
  };
  const credentials: CredentialStoreRow = {
    getCredential: async () => CRED,
    listCredentials: async () => [],
    deleteCredential: async () => false,
    upsertCredential: async (input) => input,
    appendAuditEvent: async () => undefined,
  };

  it("returns a 502 whose message is the worker's reason", async () => {
    const run: WorkerRunner = async () => {
      throw new FeatureWorkerError("worker.failed", "get-sharepoint-sites.ps1 exited with code 1", 1, fixture("graph.txt"));
    };
    const call = createTenantWorker(run, credentials);

    const error = await call("get-sharepoint-sites.ps1", "t-a", {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).status).toBe(502);
    expect((error as AppError).message).toBe(
      `get-sharepoint-sites.ps1 exited with code 1: ${GRAPH_SUMMARY} (at Get-SharePointSites.ps1:22)`,
    );
  });
});
