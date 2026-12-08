"use client";

// Thin CIS Benchmark wrapper over the shared compliance-worksheet FindingDetailDrawer.
// Preserves every CIS export, helper, and cis-finding-drawer* data-testid.

import React, { useMemo, type ReactElement } from "react";
import { CIS_DECISION_LABELS, type CisDecisionRecord, type CisFinding, type CisRunRef } from "@m365-assess/contracts/cis";
import type { RemediationInputPicker } from "../../lib/remediationApi";
import {
  FindingDetailDrawer,
  livePickerForFindingCheck,
  parseFindingCurrentValue,
  shouldOfferDetailDrawer,
  type ParsedCurrentValue,
} from "../compliance-worksheet/FindingDetailDrawer";
import type { DirectoryMap, WorksheetDecisionSummary } from "../compliance-worksheet/types";

export { livePickerForFindingCheck, parseFindingCurrentValue, shouldOfferDetailDrawer, type ParsedCurrentValue };

export interface CisFindingDetailDrawerProps {
  readonly recommendationId: string;
  readonly recommendationTitle: string;
  readonly finding: CisFinding;
  readonly baselineFinding?: CisFinding | null;
  readonly allFindings?: readonly CisFinding[];
  readonly beforeFindings?: readonly CisFinding[];
  readonly runs?: readonly CisRunRef[];
  readonly decision?: CisDecisionRecord | null;
  readonly canLoadLive: boolean;
  readonly directories: DirectoryMap;
  readonly onEnsureDirectory: (picker: RemediationInputPicker) => void;
  readonly onRetryDirectory: (picker: RemediationInputPicker) => void;
  readonly onClose: () => void;
}

export function CisFindingDetailDrawer({
  recommendationId,
  recommendationTitle,
  finding,
  baselineFinding,
  allFindings,
  beforeFindings,
  runs,
  decision = null,
  canLoadLive,
  directories,
  onEnsureDirectory,
  onRetryDirectory,
  onClose,
}: CisFindingDetailDrawerProps): ReactElement {
  const decisionSummary = useMemo<WorksheetDecisionSummary | null>(() => {
    if (!decision) return null;
    return {
      title: "Manual decision & proof",
      statusLabel: CIS_DECISION_LABELS[decision.decision],
      updatedBy: decision.updatedBy,
      updatedAt: decision.updatedAt,
      noteLabel: "Justification",
      note: decision.justification || null,
      evidence: decision.evidence,
      owner: decision.owner,
    };
  }, [decision]);

  return (
    <FindingDetailDrawer
      controlBadge={`CIS ${recommendationId}`}
      controlTitle={recommendationTitle}
      fileSlug={`CIS-${recommendationId}`}
      finding={finding}
      baselineFinding={baselineFinding}
      allFindings={allFindings}
      beforeFindings={beforeFindings}
      runs={runs}
      decisionSummary={decisionSummary}
      decisionPayload={decision}
      canLoadLive={canLoadLive}
      directories={directories}
      onEnsureDirectory={onEnsureDirectory}
      onRetryDirectory={onRetryDirectory}
      onClose={onClose}
      testIdPrefix="cis"
    />
  );
}
