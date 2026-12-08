"use client";

// Thin CIS Benchmark wrapper over the shared compliance-worksheet InlineRemediationPanel.
// Preserves every CIS prop, type export, and cis-* data-testid.

import React, { useMemo, type ReactElement } from "react";
import type { CisRecommendationView } from "@m365-assess/contracts/cis";
import type {
  Fetcher,
  RemediationActionInputs,
  RemediationActionItem,
  RemediationInputPicker,
} from "../../lib/remediationApi";
import { InlineRemediationPanel } from "../compliance-worksheet/InlineRemediationPanel";
import type {
  DirectoryMap,
  WorksheetRemediationFeedback,
  WorksheetRemediationItem,
} from "../compliance-worksheet/types";

export type { DirectoryMap };
export type CisRemediationFeedback = WorksheetRemediationFeedback;

export interface CisInlineRemediationProps {
  readonly tenantId: string;
  readonly view: CisRecommendationView;
  readonly planId: string | null;
  readonly planStale?: boolean;
  readonly planGenerating: boolean;
  readonly actions: readonly RemediationActionItem[];
  readonly actionInputsByCheck: ReadonlyMap<string, RemediationActionInputs>;
  readonly allowedChecks?: ReadonlySet<string>;
  readonly canPlan: boolean;
  readonly canApply: boolean;
  readonly canCreateRun: boolean;
  readonly directories: DirectoryMap;
  readonly onEnsureDirectory: (picker: RemediationInputPicker) => void;
  readonly onRetryDirectory: (picker: RemediationInputPicker) => void;
  readonly onGeneratePlan: () => Promise<void>;
  readonly onToggleAllowlist?: (check: string, allowed: boolean) => Promise<void>;
  readonly onInputSaved: () => Promise<void>;
  readonly onOpenApply: (actions: readonly RemediationActionItem[], dryRun: boolean) => void;
  readonly onVerifyAction?: (action: RemediationActionItem, section: string) => Promise<void>;
  readonly verifyingActionId?: string | null;
  /** Active dry-run or apply jobs keyed by actionId so the card shows live progress. */
  readonly pendingActions?: ReadonlyMap<string, "dryrun" | "apply" | "verify">;
  /** Post-apply verification/re-assessment feedback for this recommendation. */
  readonly feedback?: CisRemediationFeedback | null;
  readonly onReassessSections: (sections: readonly string[]) => Promise<void>;
  readonly reassessing: boolean;
  /** Optional shortcut to jump to the decision form to accept risk or exclude this control. */
  readonly onExcludeControl?: (decision: "accepted-risk" | "not-applicable") => void;
  readonly fetcher?: Fetcher;
}

export function CisInlineRemediation({
  view,
  onExcludeControl,
  ...rest
}: CisInlineRemediationProps): ReactElement | null {
  const item = useMemo<WorksheetRemediationItem>(() => {
    const isExcluded = view.status === "accepted-risk" || view.status === "not-applicable";
    return {
      controlId: view.recommendation.id,
      checkIds: view.recommendation.checkIds,
      findings: view.current.findings,
      checkContexts: view.checkContexts,
      assessmentSections: view.assessmentSections,
      needsRemediation: view.status === "fail" || view.status === "partial" || view.status === "needs-answer",
      excluded: isExcluded
        ? {
            label: view.status === "accepted-risk" ? "Accepted risk" : "Not applicable",
            tone: view.status === "accepted-risk" ? "warn" : "neutral",
            description:
              view.status === "accepted-risk"
                ? "This control is marked as Accepted risk for this tenant, so automated remediation is hidden. Clear or change the decision below to re-enable remediation."
                : "This control is marked as Not applicable and excluded from this tenant's compliance score. Clear or change the decision below to re-enable remediation.",
          }
        : null,
      stillOpenStatusLabel: view.status === "partial" ? "Partially in place" : "Not in place",
    };
  }, [view]);

  return (
    <InlineRemediationPanel
      {...rest}
      item={item}
      testIdPrefix="cis"
      onExcludeControl={onExcludeControl ? () => onExcludeControl("accepted-risk") : undefined}
      excludeButtonLabel="Accept risk / Exclude…"
    />
  );
}
