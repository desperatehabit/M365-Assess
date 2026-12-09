// Offline-verifiable Auditor Evidence Export ZIP builder (EPIC-043, Phase 5).
//
// Produces a deterministic ZIP archive indexed by control containing:
//   - README.txt     human-readable auditor verification instructions
//   - manifest.json  full machine-readable manifest with SHA-256 hashes & control links
//   - index.csv      flat control-to-artifact spreadsheet index
//   - artifacts/<controlId>/<shortId>-<filename>  SHA-256-verified raw artifact bytes
import { randomUUID } from "node:crypto";
import type { EvidenceArtifactView, EvidenceExportRecord } from "@m365-assess/contracts/evidence";
import { createZip, type ZipEntry } from "../ssp/zip.js";
import type { EvidenceBlobStore } from "./storage.js";

function csvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function safePathSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export interface BuildAuditorExportInput {
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly frameworkId: string;
  readonly frameworkLabel: string;
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly includeSuperseded: boolean;
  readonly artifacts: readonly EvidenceArtifactView[];
  readonly blobs: EvidenceBlobStore;
  readonly createdBy: string;
  readonly createdAt?: string;
}

export interface BuiltAuditorExport {
  readonly record: Omit<EvidenceExportRecord, "id"> & { readonly id: string };
  readonly zipBytes: Buffer;
}

export async function buildAuditorExportPackage(input: BuildAuditorExportInput): Promise<BuiltAuditorExport> {
  const exportId = randomUUID();
  const createdAt = input.createdAt ?? new Date().toISOString();

  // Filter artifacts to those linked to the target framework and within optional date bounds.
  const matching = input.artifacts.filter((a) => {
    if (!a.links.some((l) => l.frameworkId === input.frameworkId)) return false;
    const datePart = a.collectedAt.slice(0, 10);
    if (input.periodStart && datePart < input.periodStart) return false;
    if (input.periodEnd && datePart > input.periodEnd) return false;
    return true;
  });

  // Sort newest first so keeping newest per control is deterministic when includeSuperseded=false.
  const sorted = [...matching].sort((a, b) => b.collectedAt.localeCompare(a.collectedAt) || b.id.localeCompare(a.id));

  const selected: EvidenceArtifactView[] = [];
  if (input.includeSuperseded) {
    selected.push(...sorted);
  } else {
    const seenControls = new Set<string>();
    for (const art of sorted) {
      const fwControls = art.links.filter((l) => l.frameworkId === input.frameworkId).map((l) => l.controlId);
      const hasUnseen = fwControls.some((cid) => !seenControls.has(cid));
      if (hasUnseen) {
        selected.push(art);
        for (const cid of fwControls) seenControls.add(cid);
      }
    }
  }

  const entries: ZipEntry[] = [];
  const manifestItems: Array<Record<string, unknown>> = [];
  const csvRows: string[] = [
    ["ControlId", "CheckId", "ArtifactId", "Title", "Filename", "Source", "CollectedAt", "CollectedBy", "Freshness", "Sha256", "ZipPath"].join(","),
  ];

  for (const art of selected) {
    const bytes = await input.blobs.readVerifiedBlob(art.storageRef, art.sha256);
    const fwLinks = art.links.filter((l) => l.frameworkId === input.frameworkId);
    const primaryControl = safePathSegment(fwLinks[0]?.controlId ?? "unmapped");
    const zipPath = `artifacts/${primaryControl}/${art.id.slice(0, 8)}-${safePathSegment(art.filename)}`;

    entries.push({ name: zipPath, data: bytes });
    manifestItems.push({
      artifactId: art.id,
      title: art.title,
      filename: art.filename,
      mediaType: art.mediaType,
      sizeBytes: art.sizeBytes,
      sha256: art.sha256,
      source: art.source,
      sourceRef: art.sourceRef,
      collectedAt: art.collectedAt,
      collectedBy: art.collectedBy,
      freshness: art.freshness,
      zipPath,
      controls: fwLinks.map((l) => ({ controlId: l.controlId, checkId: l.checkId, findingId: l.findingId })),
    });

    for (const link of fwLinks) {
      csvRows.push(
        [
          csvCell(link.controlId),
          csvCell(link.checkId),
          csvCell(art.id),
          csvCell(art.title),
          csvCell(art.filename),
          csvCell(art.source),
          csvCell(art.collectedAt),
          csvCell(art.collectedBy),
          csvCell(art.freshness),
          csvCell(art.sha256),
          csvCell(zipPath),
        ].join(","),
      );
    }
  }

  const manifest = {
    schemaVersion: "1.0",
    exportId,
    generatedAt: createdAt,
    generatedBy: input.createdBy,
    tenantId: input.tenantId,
    tenantName: input.tenantName,
    frameworkId: input.frameworkId,
    frameworkLabel: input.frameworkLabel,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    includeSuperseded: input.includeSuperseded,
    artifactCount: selected.length,
    artifacts: manifestItems,
  };

  const readme = [
    `M365-Assess Auditor Evidence Package`,
    `====================================`,
    `Client:     ${input.tenantName ?? input.tenantId} (${input.tenantId})`,
    `Framework:  ${input.frameworkLabel} (${input.frameworkId})`,
    `Period:     ${input.periodStart ?? "Beginning"} to ${input.periodEnd ?? "Present"}`,
    `Generated:  ${createdAt} by ${input.createdBy}`,
    `Artifacts:  ${selected.length}`,
    ``,
    `Contents:`,
    `  - index.csv       Spreadsheet mapping each control ID to its evidence artifact & SHA-256`,
    `  - manifest.json   Machine-readable manifest of every artifact, source, timestamp, and hash`,
    `  - artifacts/...   Immutable evidence artifacts verified against SHA-256 at export time`,
    ``,
    `Verification:`,
    `  Run 'sha256sum <file>' (Linux/macOS) or 'Get-FileHash <file> -Algorithm SHA256' (PowerShell)`,
    `  and compare with the sha256 value recorded in manifest.json and index.csv.`,
  ].join("\n");

  const finalEntries: ZipEntry[] = [
    { name: "README.txt", data: readme },
    { name: "manifest.json", data: JSON.stringify(manifest, null, 2) },
    { name: "index.csv", data: csvRows.join("\n") },
    ...entries,
  ];

  const zipBytes = createZip(finalEntries);
  const storedZip = await input.blobs.putExport(input.tenantId, exportId, zipBytes);

  return {
    record: {
      id: exportId,
      tenantId: input.tenantId,
      frameworkId: input.frameworkId,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      includeSuperseded: input.includeSuperseded,
      artifactCount: selected.length,
      sha256: storedZip.sha256,
      sizeBytes: storedZip.sizeBytes,
      storageRef: storedZip.storageRef,
      createdBy: input.createdBy,
      createdAt,
    },
    zipBytes,
  };
}
