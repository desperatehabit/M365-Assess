import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { EvidenceArtifactRecord, EvidenceLinkInput, EvidenceSource } from "@m365-assess/contracts/evidence";
import { loadAllFrameworkCatalogs } from "../frameworks/catalog.js";
import { captureRemediationEvidence, captureRunEvidence, type EvidenceCaptureStore } from "./capture.js";
import { buildAuditorExportPackage } from "./export.js";
import { computeArtifactFreshness, enrichArtifactsWithFreshness, resolveArtifactIntervalDays } from "./freshness.js";
import {
  EvidenceIntegrityError,
  createFsEvidenceBlobStore,
  createMemoryEvidenceBlobStore,
} from "./storage.js";

function memoryCaptureStore(): EvidenceCaptureStore & { items: EvidenceArtifactRecord[] } {
  const items: EvidenceArtifactRecord[] = [];
  let seq = 1;
  return {
    items,
    async createArtifact(input) {
      const id = `art-${seq++}`;
      const rec: EvidenceArtifactRecord = {
        id,
        tenantId: input.tenantId,
        filename: input.filename,
        title: input.title,
        description: input.description,
        sha256: input.sha256,
        mediaType: input.mediaType,
        sizeBytes: input.sizeBytes,
        source: input.source as EvidenceSource,
        sourceRef: input.sourceRef,
        collectedAt: input.collectedAt ?? "2026-12-08T12:00:00.000Z",
        collectedBy: input.collectedBy,
        storageRef: input.storageRef,
        links: input.links.map((l) => ({
          artifactId: id,
          frameworkId: l.frameworkId,
          controlId: l.controlId,
          checkId: l.checkId ?? null,
          findingId: l.findingId ?? null,
        })),
      };
      items.push(rec);
      return rec;
    },
    async findArtifactByHashAndSource(tenantId, sha256, source, sourceRef) {
      return items.find(
        (a) => a.tenantId === tenantId && a.sha256 === sha256 && a.source === source && a.sourceRef === sourceRef,
      );
    },
    async addLinks(_tenantId, artifactId, links: EvidenceLinkInput[]) {
      const match = items.find((a) => a.id === artifactId);
      if (!match) return undefined;
      const merged = [...match.links];
      for (const l of links) {
        if (!merged.some((x) => x.frameworkId === l.frameworkId && x.controlId === l.controlId)) {
          merged.push({
            artifactId,
            frameworkId: l.frameworkId,
            controlId: l.controlId,
            checkId: l.checkId ?? null,
            findingId: l.findingId ?? null,
          });
        }
      }
      const updated: EvidenceArtifactRecord = { ...match, links: merged };
      items[items.indexOf(match)] = updated;
      return updated;
    },
  };
}

describe("Evidence Locker domain (storage, freshness, capture, export)", () => {
  it("deduplicates content-addressed blobs on disk and rejects tampered bytes with EvidenceIntegrityError", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "m365-evidence-"));
    try {
      const store = createFsEvidenceBlobStore(dir);
      const data = Buffer.from(JSON.stringify({ bitlocker: true }), "utf8");
      const first = await store.putBlob("t-1", data);
      const second = await store.putBlob("t-1", data);

      expect(first.deduplicated).toBe(false);
      expect(second.deduplicated).toBe(true);
      expect(first.sha256).toBe(second.sha256);

      const verified = await store.readVerifiedBlob(first.storageRef, first.sha256);
      expect(verified.equals(data)).toBe(true);

      // Tamper with stored bytes -> integrity check must fail.
      writeFileSync(path.join(dir, first.storageRef), Buffer.from("tampered"));
      await expect(store.readVerifiedBlob(first.storageRef, first.sha256)).rejects.toBeInstanceOf(
        EvidenceIntegrityError,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("computes freshness (fresh, expiring-soon, stale) using control -> framework -> tenant policy precedence", () => {
    const policies = [
      { tenantId: "t-1", frameworkId: "*", controlId: "*", intervalDays: 90, updatedBy: "op", updatedAt: "2026-01-01" },
      { tenantId: "t-1", frameworkId: "hipaa", controlId: "*", intervalDays: 60, updatedBy: "op", updatedAt: "2026-01-01" },
      { tenantId: "t-1", frameworkId: "cis-controls-v8", controlId: "3.6", intervalDays: 30, updatedBy: "op", updatedAt: "2026-01-01" },
    ];
    const interval = resolveArtifactIntervalDays(
      { links: [{ artifactId: "a1", frameworkId: "cis-controls-v8", controlId: "3.6", checkId: null, findingId: null }] },
      policies,
    );
    expect(interval).toBe(30);

    expect(computeArtifactFreshness("2026-12-01T00:00:00.000Z", 30, "2026-12-08T00:00:00.000Z").freshness).toBe("fresh");
    expect(computeArtifactFreshness("2026-11-18T00:00:00.000Z", 30, "2026-12-08T00:00:00.000Z").freshness).toBe("expiring-soon");
    expect(computeArtifactFreshness("2026-10-01T00:00:00.000Z", 30, "2026-12-08T00:00:00.000Z").freshness).toBe("stale");
  });

  it("auto-captures run findings & remediation before/after evidence across frameworks and builds a verified ZIP export", async () => {
    const catalogs = loadAllFrameworkCatalogs();
    const store = memoryCaptureStore();
    const blobs = createMemoryEvidenceBlobStore();

    const runSummary = await captureRunEvidence({
      tenantId: "t-1",
      runId: "run-12345678",
      finishedAt: "2026-12-08T10:00:00.000Z",
      findings: [
        {
          checkId: "WIN-DISK-001.1",
          status: "Pass",
          controlName: "BitLocker Encryption",
          currentValue: "100% OS volumes encrypted",
          recommendedValue: "All OS drives encrypted",
        },
      ],
      catalogs,
      store,
      blobs,
    });
    expect(runSummary.createdCount).toBe(1);
    expect(runSummary.linkedControlsCount).toBeGreaterThanOrEqual(5);

    const remSummary = await captureRemediationEvidence({
      tenantId: "t-1",
      planId: "plan-1",
      jobId: "job-12345678",
      actor: "op-1",
      collectedAt: "2026-12-08T11:00:00.000Z",
      steps: [
        {
          checkId: "WIN-DISK-001",
          target: "All Windows devices",
          status: "Applied",
          before: { encrypted: false },
          after: { encrypted: true },
        },
      ],
      catalogs,
      store,
      blobs,
    });
    expect(remSummary.createdCount).toBe(2); // before + after

    const enriched = enrichArtifactsWithFreshness(store.items, [], "2026-12-08T12:00:00.000Z");
    const exported = await buildAuditorExportPackage({
      tenantId: "t-1",
      tenantName: "Acme Corp",
      frameworkId: "cis-controls-v8",
      frameworkLabel: "CIS Controls v8.1",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      includeSuperseded: true,
      artifacts: enriched,
      blobs,
      createdBy: "op-1",
      createdAt: "2026-12-08T12:30:00.000Z",
    });

    expect(exported.record.artifactCount).toBe(3);
    expect(exported.zipBytes.subarray(0, 2).toString("ascii")).toBe("PK"); // valid ZIP header
    const verifiedZip = await blobs.readVerifiedExport(exported.record.storageRef, exported.record.sha256);
    expect(verifiedZip.length).toBe(exported.zipBytes.length);
  });
});
