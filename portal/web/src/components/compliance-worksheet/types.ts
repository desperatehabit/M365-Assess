// Shared framework-neutral types for compliance worksheets (CIS, CMMC/SSP, and future frameworks).

import type { CisCheckContext, CisFindingEvidence, CisRunRef } from "@m365-assess/contracts/cis";
import type { RemediationInputPicker } from "../../lib/remediationApi";
import type { DirectoryState } from "../remediation/RemediationInputControl";

export type DirectoryMap = Readonly<Partial<Record<RemediationInputPicker, DirectoryState>>>;

export type WorksheetRemediationFeedback =
  | { readonly phase: "queued-reassess"; readonly pendingCount: number }
  | { readonly phase: "ready-reassess"; readonly sections: readonly string[] }
  | { readonly phase: "reassessing"; readonly sections: readonly string[] }
  | { readonly phase: "passed"; readonly checkId: string }
  | { readonly phase: "still-open"; readonly checkId: string };

export interface TrackedRemediationItem {
  readonly controlId: string;
  readonly checkId: string;
}

/** Normalized assessment finding shared across CIS, CMMC/SSP, and other compliance worksheets. */
export interface WorksheetFinding {
  readonly checkId: string;
  readonly status: string;
  readonly setting?: string | null;
  readonly controlName?: string | null;
  readonly currentValue: string | null;
  readonly recommendedValue?: string | null;
  readonly collector?: string | null;
  readonly severity?: string | null;
  readonly category?: string | null;
  readonly remediationMode?: string | null;
  readonly runId?: string | null;
  readonly collectedAt?: string | null;
  readonly evidence?: CisFindingEvidence | null;
}

export interface WorksheetExcludedState {
  readonly label: string;
  readonly description: string;
  readonly tone: "warn" | "neutral";
}

/** Framework-neutral control view consumed by InlineRemediationPanel. */
export interface WorksheetRemediationItem {
  readonly controlId: string;
  readonly checkIds: readonly string[];
  readonly findings: readonly WorksheetFinding[];
  readonly checkContexts?: readonly CisCheckContext[];
  readonly assessmentSections?: readonly string[];
  readonly needsRemediation: boolean;
  readonly excluded?: WorksheetExcludedState | null;
  /** Human label used in post-reassessment "still open" messaging (e.g. "Not in place" or "Not implemented"). */
  readonly stillOpenStatusLabel?: string;
}

/** Recorded manual decision or attestation shown inside FindingDetailDrawer. */
export interface WorksheetDecisionSummary {
  readonly title: string;
  readonly statusLabel: string;
  readonly updatedBy: string;
  readonly updatedAt: string;
  readonly noteLabel?: string;
  readonly note?: string | null;
  readonly evidence?: readonly string[];
  readonly owner?: string | null;
  readonly extraRows?: ReadonlyArray<readonly [string, string]>;
}

export type WorksheetRunRef = CisRunRef;
