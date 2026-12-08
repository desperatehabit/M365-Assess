"use client";

// Shared remediation orchestration hook for compliance worksheets (CIS, CMMC/SSP, and future frameworks).
// Manages plan loading, resolved inputs, tenant allowlist, lazy live directory pickers,
// job polling for dry-run / apply / verify, break-glass auto-population refresh, and
// batched post-fix re-assessment (with opt-in auto re-assess toggle).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchDirectoryOptionsForPicker,
  fetchLatestRemediationPlan,
  fetchRemediationAllowlist,
  fetchRemediationPlan,
  fetchRemediationPlanInputs,
  fetchRunStatus,
  generateRemediationPlan,
  registryCheckOf,
  saveRemediationAllowlist,
  startSectionReassessment,
  verifyRemediationAction,
  waitForRemediationPlan,
  type Fetcher,
  type RemediationActionInputs,
  type RemediationActionItem,
  type RemediationInputPicker,
  type RemediationPlanInputs,
  type RemediationPlanResponse,
} from "../../lib/remediationApi";
import type { DirectoryMap, TrackedRemediationItem, WorksheetRemediationFeedback } from "./types";

export interface AffectedControlRef {
  readonly controlId: string;
  readonly assessmentSections: readonly string[];
}

export interface PostReassessOutcome {
  readonly passed: boolean;
  readonly summaryText: string;
}

export interface UseWorksheetRemediationOptions<TView> {
  readonly tenantId: string;
  readonly enabled: boolean;
  readonly canPlan: boolean;
  readonly canApply: boolean;
  readonly canCreateRun: boolean;
  readonly latestRunId: string | null;
  readonly fetcher?: Fetcher;
  readonly onReloadWorksheet: () => Promise<TView | null>;
  /** Given a base check id (e.g. "CA-MFA-ALL-001"), returns controls affected in the current worksheet view. */
  readonly resolveAffectedControls: (checkId: string) => readonly AffectedControlRef[];
  /** Given a tracked control and refreshed worksheet view, reports whether re-assessment confirmed it passing. */
  readonly resolvePostReassessOutcome: (
    tracked: TrackedRemediationItem,
    updatedView: TView,
  ) => PostReassessOutcome | null;
}

export interface ActiveReassessState {
  readonly runId: string;
  readonly sections: readonly string[];
  readonly status: string;
  readonly refreshPlanAfter?: boolean;
  readonly trackedChecks?: readonly TrackedRemediationItem[];
}

export interface PendingReassessState {
  readonly sections: readonly string[];
  readonly trackedChecks: readonly TrackedRemediationItem[];
}

export interface WorksheetRemediationState {
  readonly enabled: boolean;
  readonly plan: RemediationPlanResponse | null;
  readonly planId: string | null;
  readonly planInputs: RemediationPlanInputs | null;
  readonly planStale: boolean;
  readonly planBehindLatestRun: boolean;
  readonly planHasNewlyScriptedChecks: boolean;
  readonly planGenerating: boolean;
  readonly allowedChecks: ReadonlySet<string>;
  readonly directories: DirectoryMap;
  readonly remediationNotice: string | null;
  readonly setRemediationNotice: (notice: string | null) => void;
  readonly remediationFeedback: ReadonlyMap<string, WorksheetRemediationFeedback>;
  readonly applyModal: { readonly actions: readonly RemediationActionItem[]; readonly dryRun: boolean } | null;
  readonly setApplyModal: (next: { readonly actions: readonly RemediationActionItem[]; readonly dryRun: boolean } | null) => void;
  readonly verifyingActionId: string | null;
  readonly pendingActionsMap: ReadonlyMap<string, "dryrun" | "apply" | "verify">;
  readonly hasPendingApply: boolean;
  readonly activeReassess: ActiveReassessState | null;
  readonly autoReassess: boolean;
  readonly setAutoReassess: (next: boolean) => void;
  readonly pendingReassess: PendingReassessState | null;
  readonly clearPendingReassess: () => void;
  readonly actionsByCheck: ReadonlyMap<string, readonly RemediationActionItem[]>;
  readonly actionInputsByCheck: ReadonlyMap<string, RemediationActionInputs>;
  readonly autoFixChecks: ReadonlySet<string>;
  readonly missingInputChecks: ReadonlySet<string>;
  readonly loadRemediation: () => Promise<void>;
  readonly ensureDirectory: (picker: RemediationInputPicker) => void;
  readonly retryDirectory: (picker: RemediationInputPicker) => void;
  readonly handleGeneratePlan: () => Promise<void>;
  readonly ensureChecksAllowed: (checks: readonly string[]) => Promise<void>;
  readonly handleToggleAllowlist: (check: string, allowed: boolean) => Promise<void>;
  readonly handleInputSaved: () => Promise<void>;
  readonly handleReassessSections: (sections: readonly string[]) => Promise<void>;
  readonly handleReassessPending: () => Promise<void>;
  readonly handleVerifyAction: (action: RemediationActionItem, targetSection: string) => Promise<void>;
  readonly handleApplySubmitted: (planId: string, actions: readonly RemediationActionItem[], dryRun: boolean) => void;
}

export function useWorksheetRemediation<TView>({
  tenantId,
  enabled,
  canPlan,
  canCreateRun,
  latestRunId,
  fetcher,
  onReloadWorksheet,
  resolveAffectedControls,
  resolvePostReassessOutcome,
}: UseWorksheetRemediationOptions<TView>): WorksheetRemediationState {
  const [plan, setPlan] = useState<RemediationPlanResponse | null>(null);
  const [planInputs, setPlanInputs] = useState<RemediationPlanInputs | null>(null);
  const [allowedChecks, setAllowedChecks] = useState<ReadonlySet<string>>(new Set());
  const allowedChecksRef = useRef<ReadonlySet<string>>(allowedChecks);
  allowedChecksRef.current = allowedChecks;
  const allowlistMutexRef = useRef<Promise<void>>(Promise.resolve());
  const [planGenerating, setPlanGenerating] = useState(false);
  const [remediationNotice, setRemediationNotice] = useState<string | null>(null);
  const [remediationFeedback, setRemediationFeedback] = useState<ReadonlyMap<string, WorksheetRemediationFeedback>>(
    new Map(),
  );
  const [applyModal, setApplyModal] = useState<{
    readonly actions: readonly RemediationActionItem[];
    readonly dryRun: boolean;
  } | null>(null);
  const [verifyingActionId, setVerifyingActionId] = useState<string | null>(null);
  const [pendingJobs, setPendingJobs] = useState<
    ReadonlyArray<{
      readonly planId: string;
      readonly actionId: string;
      readonly mode: "dryrun" | "apply" | "verify";
      readonly prevStamp: string;
      readonly startedAt: number;
    }>
  >([]);
  const pendingJobsRef = useRef(pendingJobs);
  pendingJobsRef.current = pendingJobs;

  const completedApplyBatchRef = useRef<{
    sections: Set<string>;
    trackedChecks: Map<string, TrackedRemediationItem>;
    messages: string[];
  }>({ sections: new Set(), trackedChecks: new Map(), messages: [] });

  const queuedReassessRef = useRef<{
    sections: Set<string>;
    trackedChecks: Map<string, TrackedRemediationItem>;
    messages: string[];
  }>({ sections: new Set(), trackedChecks: new Map(), messages: [] });

  const [activeReassess, setActiveReassess] = useState<ActiveReassessState | null>(null);
  const activeReassessRef = useRef(activeReassess);
  activeReassessRef.current = activeReassess;

  const [autoReassess, setAutoReassess] = useState(false);
  const autoReassessRef = useRef(autoReassess);
  autoReassessRef.current = autoReassess;

  const [pendingReassess, setPendingReassess] = useState<PendingReassessState | null>(null);
  const pendingReassessRef = useRef(pendingReassess);
  pendingReassessRef.current = pendingReassess;

  const [directories, setDirectories] = useState<DirectoryMap>({});
  const requestedDirsRef = useRef<Set<RemediationInputPicker>>(new Set());

  const resolveAffectedRef = useRef(resolveAffectedControls);
  resolveAffectedRef.current = resolveAffectedControls;
  const resolveOutcomeRef = useRef(resolvePostReassessOutcome);
  resolveOutcomeRef.current = resolvePostReassessOutcome;

  const loadPlanInputs = useCallback(
    async (planId: string): Promise<void> => {
      try {
        setPlanInputs(await fetchRemediationPlanInputs(planId, fetcher));
      } catch {
        // Non-fatal: inputs panel falls back gracefully.
      }
    },
    [fetcher],
  );

  const loadRemediation = useCallback(async (): Promise<void> => {
    if (!enabled) return;
    const loadErrors: string[] = [];
    const [latestPlan, allowlist] = await Promise.all([
      fetchLatestRemediationPlan(tenantId, fetcher).catch((err: unknown) => {
        loadErrors.push(err instanceof Error ? err.message : String(err));
        return null;
      }),
      fetchRemediationAllowlist(tenantId, fetcher).catch((err: unknown) => {
        loadErrors.push(err instanceof Error ? err.message : String(err));
        return null;
      }),
    ]);
    setPlan(latestPlan);
    if (allowlist) {
      setAllowedChecks(new Set((allowlist.checks ?? []).map((entry) => entry.check)));
    }
    if (latestPlan?.plan?.id) {
      await loadPlanInputs(latestPlan.plan.id);
    } else {
      setPlanInputs(null);
    }
    if (loadErrors.length > 0) {
      setRemediationNotice(`Could not load remediation data: ${loadErrors.join(" · ")}`);
    }
  }, [enabled, tenantId, fetcher, loadPlanInputs]);

  useEffect(() => {
    requestedDirsRef.current = new Set();
    setDirectories({});
    void loadRemediation();
  }, [loadRemediation]);

  const fetchDirectory = useCallback(
    async (picker: RemediationInputPicker) => {
      setDirectories((prev) => ({
        ...prev,
        [picker]: { loading: true, items: prev[picker]?.items ?? null, error: null },
      }));
      try {
        const items = await fetchDirectoryOptionsForPicker(tenantId, picker, fetcher);
        setDirectories((prev) => ({
          ...prev,
          [picker]: { loading: false, items, error: null },
        }));
      } catch (err) {
        setDirectories((prev) => ({
          ...prev,
          [picker]: {
            loading: false,
            items: null,
            error: err instanceof Error ? err.message : String(err),
          },
        }));
      }
    },
    [tenantId, fetcher],
  );

  const ensureDirectory = useCallback(
    (picker: RemediationInputPicker) => {
      if (requestedDirsRef.current.has(picker)) return;
      requestedDirsRef.current.add(picker);
      void fetchDirectory(picker);
    },
    [fetchDirectory],
  );

  const retryDirectory = useCallback(
    (picker: RemediationInputPicker) => {
      requestedDirsRef.current.add(picker);
      void fetchDirectory(picker);
    },
    [fetchDirectory],
  );

  const refreshMergedPlan = useCallback(
    async (formatNotice?: (actionCount: number) => string): Promise<void> => {
      setPlanGenerating(true);
      if (!formatNotice) setRemediationNotice(null);
      try {
        const created = await generateRemediationPlan({ tenantId, useLatestMerged: true }, fetcher);
        const loaded = await waitForRemediationPlan(created.planId, fetcher);
        setPlan(loaded);
        await loadPlanInputs(loaded.plan.id);
        setRemediationNotice(
          formatNotice
            ? formatNotice(loaded.actions.length)
            : `Remediation plan ready (${loaded.actions.length} actions across latest findings).`,
        );
      } catch (err) {
        setRemediationNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setPlanGenerating(false);
      }
    },
    [tenantId, fetcher, loadPlanInputs],
  );

  const handleGeneratePlan = useCallback((): Promise<void> => refreshMergedPlan(), [refreshMergedPlan]);

  const startReassessSections = useCallback(
    async (
      sections: readonly string[],
      options?: {
        readonly refreshPlanAfter?: boolean;
        readonly noticePrefix?: string;
        readonly trackedChecks?: readonly TrackedRemediationItem[];
      },
    ): Promise<void> => {
      if (!options?.noticePrefix) setRemediationNotice(null);
      try {
        const started = await startSectionReassessment(tenantId, sections, fetcher);
        setActiveReassess({
          runId: started.runId,
          sections,
          status: started.status,
          refreshPlanAfter: options?.refreshPlanAfter,
          trackedChecks: options?.trackedChecks,
        });
        if (options?.trackedChecks && options.trackedChecks.length > 0) {
          setRemediationFeedback((prev) => {
            const nextMap = new Map(prev);
            for (const tracked of options.trackedChecks!) {
              nextMap.set(tracked.controlId, { phase: "reassessing", sections });
            }
            return nextMap;
          });
        }
        const suffix = options?.refreshPlanAfter
          ? `Re-assessing ${sections.join(", ")}… the worksheet and remediation plan will refresh automatically when done.`
          : `Re-assessing ${sections.join(", ")}… the worksheet will refresh automatically when done.`;
        setRemediationNotice(options?.noticePrefix ? `${options.noticePrefix} ${suffix}` : suffix);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setRemediationNotice(
          options?.noticePrefix ? `${options.noticePrefix} Could not start re-assessment: ${message}` : message,
        );
      }
    },
    [tenantId, fetcher],
  );

  // Poll active section re-assessment run until it finishes, then refresh worksheet & plan.
  useEffect(() => {
    if (!activeReassess) return;
    const terminal = ["succeeded", "partial", "failed", "cancelled"];
    if (terminal.includes(activeReassess.status.toLowerCase())) return;
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const next = await fetchRunStatus(activeReassess.runId, fetcher);
          if (!active) return;
          if (terminal.includes(next.status.toLowerCase())) {
            const { sections: doneSections, refreshPlanAfter, trackedChecks } = activeReassess;
            const failed = next.status.toLowerCase() === "failed";
            setActiveReassess(null);
            setRemediationNotice(
              failed
                ? `Re-assessment of ${doneSections.join(", ")} failed. Check Runs for details.`
                : refreshPlanAfter && canPlan
                  ? `Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Updating worksheet and syncing remediation plan…`
                  : `Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Worksheet updated.`,
            );
            const updatedView = await onReloadWorksheet();
            const outcomeSummaries: string[] = [];
            if (!failed && trackedChecks && trackedChecks.length > 0 && updatedView) {
              const updates: Array<readonly [string, WorksheetRemediationFeedback]> = [];
              for (const tracked of trackedChecks) {
                const outcome = resolveOutcomeRef.current(tracked, updatedView);
                if (!outcome) continue;
                updates.push([
                  tracked.controlId,
                  { phase: outcome.passed ? "passed" : "still-open", checkId: tracked.checkId },
                ]);
                outcomeSummaries.push(outcome.summaryText);
              }
              setRemediationFeedback((prev) => {
                const nextMap = new Map(prev);
                for (const [controlId, fb] of updates) nextMap.set(controlId, fb);
                return nextMap;
              });
            } else if (failed && trackedChecks && trackedChecks.length > 0) {
              setRemediationFeedback((prev) => {
                const nextMap = new Map(prev);
                for (const tracked of trackedChecks) nextMap.delete(tracked.controlId);
                return nextMap;
              });
            }
            const outcomePrefix = outcomeSummaries.length > 0 ? `${outcomeSummaries.join(" ")} ` : "";
            const hasMorePendingApplies = pendingJobsRef.current.some((job) => job.mode === "apply");
            const queuedFollowUp = queuedReassessRef.current;
            if (!failed && !hasMorePendingApplies && queuedFollowUp.sections.size > 0 && canCreateRun) {
              const followSections = [...queuedFollowUp.sections];
              const followTracked = [...queuedFollowUp.trackedChecks.values()];
              const followPrefix = [outcomePrefix.trim(), ...queuedFollowUp.messages].filter(Boolean).join(" ");
              queuedReassessRef.current = { sections: new Set(), trackedChecks: new Map(), messages: [] };
              await startReassessSections(followSections, {
                refreshPlanAfter: canPlan,
                noticePrefix: followPrefix || undefined,
                trackedChecks: followTracked,
              });
            } else if (!failed && !hasMorePendingApplies && refreshPlanAfter && canPlan) {
              await refreshMergedPlan(
                (actionCount) =>
                  `${outcomePrefix}Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Worksheet and remediation plan updated (${actionCount} actions).`,
              );
            } else {
              if (outcomePrefix) {
                setRemediationNotice(
                  `${outcomePrefix}Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Worksheet updated.`,
                );
              }
              if (!hasMorePendingApplies) {
                await loadRemediation();
              }
            }
          } else {
            setActiveReassess((prev) => (prev ? { ...prev, status: next.status } : null));
          }
        } catch {
          // Retry on next cycle.
        }
      })();
    }, 3000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    activeReassess,
    fetcher,
    onReloadWorksheet,
    loadRemediation,
    canPlan,
    canCreateRun,
    refreshMergedPlan,
    startReassessSections,
  ]);

  const ensureChecksAllowed = useCallback(
    async (checks: readonly string[]): Promise<void> => {
      const run = async (): Promise<void> => {
        const current = allowedChecksRef.current;
        const missing = checks.filter((check) => !current.has(check));
        if (missing.length === 0) return;
        const next = new Set(current);
        for (const check of missing) next.add(check);
        const saved = await saveRemediationAllowlist(tenantId, [...next].sort(), fetcher);
        const updated = new Set((saved.checks ?? []).map((entry) => entry.check));
        allowedChecksRef.current = updated;
        setAllowedChecks(updated);
      };
      const chained = allowlistMutexRef.current.then(run, run);
      allowlistMutexRef.current = chained.catch(() => undefined);
      return chained;
    },
    [tenantId, fetcher],
  );

  const handleToggleAllowlist = useCallback(
    async (check: string, allowed: boolean): Promise<void> => {
      const run = async (): Promise<void> => {
        const next = new Set(allowedChecksRef.current);
        if (allowed) next.add(check);
        else next.delete(check);
        const saved = await saveRemediationAllowlist(tenantId, [...next].sort(), fetcher);
        const updated = new Set((saved.checks ?? []).map((entry) => entry.check));
        allowedChecksRef.current = updated;
        setAllowedChecks(updated);
      };
      const chained = allowlistMutexRef.current.then(run, run);
      allowlistMutexRef.current = chained.catch(() => undefined);
      return chained;
    },
    [tenantId, fetcher],
  );

  const handleInputSaved = useCallback(async (): Promise<void> => {
    if (plan?.plan?.id) {
      await loadPlanInputs(plan.plan.id);
    }
  }, [plan?.plan?.id, loadPlanInputs]);

  const actionStamp = useCallback((action: RemediationActionItem | undefined): string => {
    if (!action) return "";
    const preview = action.result?.["dryRunPreview"] as { ranAt?: string } | undefined;
    return JSON.stringify([
      action.state,
      action.error ?? null,
      action.before ?? null,
      action.after ?? null,
      preview?.ranAt ?? null,
      action.result?.["verifiedStatus"] ?? null,
      action.result?.["autoPopulatedInputs"] ?? null,
    ]);
  }, []);

  const handleReassessSections = useCallback(
    (sections: readonly string[]): Promise<void> => {
      const currentPending = pendingReassessRef.current;
      let trackedFromPending: readonly TrackedRemediationItem[] | undefined;
      if (currentPending) {
        const ran = new Set(sections);
        const remainingSections = currentPending.sections.filter((sec) => !ran.has(sec));
        trackedFromPending = currentPending.trackedChecks;
        setPendingReassess(
          remainingSections.length === 0 ? null : { sections: remainingSections, trackedChecks: currentPending.trackedChecks },
        );
      }
      return startReassessSections(sections, {
        refreshPlanAfter: canPlan,
        ...(trackedFromPending && trackedFromPending.length > 0 ? { trackedChecks: trackedFromPending } : {}),
      });
    },
    [startReassessSections, canPlan],
  );

  const handleReassessPending = useCallback(async (): Promise<void> => {
    if (!pendingReassess || pendingReassess.sections.length === 0) return;
    const { sections: pendingSections, trackedChecks } = pendingReassess;
    setPendingReassess(null);
    await startReassessSections(pendingSections, {
      refreshPlanAfter: canPlan,
      trackedChecks,
    });
  }, [pendingReassess, startReassessSections, canPlan]);

  const watchActions = useCallback(
    (planId: string, actions: readonly RemediationActionItem[], mode: "dryrun" | "apply" | "verify"): void => {
      const now = Date.now();
      setPendingJobs((prev) => {
        const ids = new Set(actions.map((a) => a.id));
        const kept = prev.filter((item) => !ids.has(item.actionId));
        return [
          ...kept,
          ...actions.map((a) => ({
            planId,
            actionId: a.id,
            mode,
            prevStamp: actionStamp(plan?.actions.find((existing) => existing.id === a.id) ?? a),
            startedAt: now,
          })),
        ];
      });
    },
    [actionStamp, plan?.actions],
  );

  // Poll the remediation plan while any dry-run, apply, or verify job is running.
  useEffect(() => {
    if (pendingJobs.length === 0) return;
    let active = true;
    let inFlight = false;
    const poll = async (): Promise<void> => {
      if (inFlight || !active) return;
      inFlight = true;
      try {
        const planIds = [...new Set(pendingJobs.map((item) => item.planId))];
        const updatedByAction = new Map<string, RemediationActionItem>();
        for (const id of planIds) {
          try {
            const refreshed = await fetchRemediationPlan(id, fetcher);
            if (!active) return;
            if (id === plan?.plan?.id) setPlan(refreshed);
            for (const act of refreshed.actions) updatedByAction.set(act.id, act);
          } catch {
            // Keep polling on transient errors.
          }
        }
        if (!active) return;
        const now = Date.now();
        const finishedMessages: string[] = [];
        let changed = false;
        let breakGlassUpdated = false;
        const appliedChecks: string[] = [];
        const remaining = pendingJobs.filter((job) => {
          const current = updatedByAction.get(job.actionId);
          if (current && actionStamp(current) !== job.prevStamp) {
            changed = true;
            const check = registryCheckOf(current.check);
            const autoPop = current.result?.["autoPopulatedInputs"] as
              | { BreakGlassAccountId?: unknown; BreakGlassUpn?: unknown }
              | undefined;
            const autoPopIds = Array.isArray(autoPop?.BreakGlassAccountId) ? autoPop.BreakGlassAccountId : [];
            const autoPopUpns = Array.isArray(autoPop?.BreakGlassUpn) ? autoPop.BreakGlassUpn : [];
            const hasAutoPop = autoPopIds.length > 0 || autoPopUpns.length > 0;
            if (job.mode === "dryrun") {
              finishedMessages.push(`Dry run preview ready for ${check}.`);
            } else if (job.mode === "apply") {
              const appliedOk =
                current.state === "applied" || (current.state === "skipped" && current.error === "already-compliant");
              if (appliedOk) appliedChecks.push(check);
              if ((check === "ENTRA-BREAKGLASS-001" || check === "ENTRA-ADMIN-003") && (current.state === "applied" || hasAutoPop)) {
                breakGlassUpdated = true;
                const count = autoPopUpns.length || autoPopIds.length;
                const populatedNote =
                  count > 0
                    ? ` Auto-populated BreakGlassAccountId and BreakGlassUpn (${count} account${count === 1 ? "" : "s"}) for all dependent controls.`
                    : "";
                finishedMessages.push(
                  `${current.state === "applied" ? `Applied ${check}.` : `${check} already compliant.`}${populatedNote} Reset break-glass passwords and enroll MFA in the Entra admin center.`,
                );
              } else {
                finishedMessages.push(
                  current.state === "applied"
                    ? `Applied ${check}.`
                    : current.state === "skipped" && current.error === "already-compliant"
                      ? `${check} is already compliant on the tenant.`
                      : `Remediation for ${check} finished (${current.state}${current.error ? `: ${current.error}` : ""}).`,
                );
              }
            } else {
              finishedMessages.push(`Verification finished for ${check}.`);
            }
            return false;
          }
          if (now - job.startedAt >= 600_000) {
            changed = true;
            return false;
          }
          return true;
        });
        if (changed) {
          pendingJobsRef.current = remaining;
          setPendingJobs(remaining);
        }
        if (breakGlassUpdated) {
          for (const picker of ["user", "user-upn"] as const) {
            if (requestedDirsRef.current.has(picker)) {
              void fetchDirectory(picker);
            }
          }
        }
        if (finishedMessages.length > 0) {
          const summaryMsg = finishedMessages.join(" ");
          if (plan?.plan?.id) await loadPlanInputs(plan.plan.id);

          const batch = completedApplyBatchRef.current;
          const newlyAffectedControlIds: string[] = [];
          if (appliedChecks.length > 0 || breakGlassUpdated) {
            if (breakGlassUpdated) batch.sections.add("Security");
            for (const check of appliedChecks) {
              for (const affected of resolveAffectedRef.current(check)) {
                batch.trackedChecks.set(affected.controlId, {
                  controlId: affected.controlId,
                  checkId: check,
                });
                newlyAffectedControlIds.push(affected.controlId);
                for (const sec of affected.assessmentSections) batch.sections.add(sec);
              }
            }
            batch.messages.push(summaryMsg);
          }

          const remainingApplies = remaining.filter((job) => job.mode === "apply").length;
          if (remainingApplies > 0) {
            if (newlyAffectedControlIds.length > 0) {
              setRemediationFeedback((prev) => {
                const nextMap = new Map(prev);
                for (const controlId of newlyAffectedControlIds) {
                  nextMap.set(controlId, { phase: "queued-reassess", pendingCount: remainingApplies });
                }
                return nextMap;
              });
            }
            setRemediationNotice(
              autoReassessRef.current
                ? `${summaryMsg} Waiting for ${remainingApplies} remaining queued fix${remainingApplies === 1 ? "" : "es"} before running one combined re-assessment…`
                : `${summaryMsg} Waiting for ${remainingApplies} remaining queued fix${remainingApplies === 1 ? "" : "es"}…`,
            );
          } else if (batch.sections.size > 0 && canCreateRun) {
            const sectionsToRun = [...batch.sections];
            const trackedChecks = [...batch.trackedChecks.values()];
            const combinedNotice = batch.messages.join(" ");
            completedApplyBatchRef.current = { sections: new Set(), trackedChecks: new Map(), messages: [] };
            if (!autoReassessRef.current) {
              setPendingReassess((prev) => {
                const mergedSections = new Set(prev?.sections ?? []);
                for (const sec of sectionsToRun) mergedSections.add(sec);
                const mergedTracked = new Map(
                  (prev?.trackedChecks ?? []).map((item) => [item.controlId, item] as const),
                );
                for (const tc of trackedChecks) mergedTracked.set(tc.controlId, tc);
                return {
                  sections: [...mergedSections],
                  trackedChecks: [...mergedTracked.values()],
                };
              });
              setRemediationFeedback((prev) => {
                const nextMap = new Map(prev);
                for (const tc of trackedChecks) {
                  nextMap.set(tc.controlId, { phase: "ready-reassess", sections: sectionsToRun });
                }
                return nextMap;
              });
              setRemediationNotice(
                `${combinedNotice} Ready to re-assess ${sectionsToRun.join(", ")} when you're done applying fixes.`,
              );
            } else if (activeReassessRef.current) {
              for (const sec of sectionsToRun) queuedReassessRef.current.sections.add(sec);
              for (const tc of trackedChecks) queuedReassessRef.current.trackedChecks.set(tc.controlId, tc);
              if (combinedNotice) queuedReassessRef.current.messages.push(combinedNotice);
              setRemediationFeedback((prev) => {
                const nextMap = new Map(prev);
                for (const tc of trackedChecks) {
                  nextMap.set(tc.controlId, { phase: "queued-reassess", pendingCount: 1 });
                }
                return nextMap;
              });
              setRemediationNotice(
                `${combinedNotice} A re-assessment is already running — will re-assess ${sectionsToRun.join(", ")} automatically right after it finishes.`,
              );
            } else {
              await startReassessSections(sectionsToRun, {
                refreshPlanAfter: canPlan,
                noticePrefix: combinedNotice,
                trackedChecks,
              });
            }
          } else {
            setRemediationNotice(summaryMsg);
          }
        }
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(() => void poll(), 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [
    pendingJobs,
    fetcher,
    plan?.plan?.id,
    actionStamp,
    loadPlanInputs,
    fetchDirectory,
    canCreateRun,
    canPlan,
    startReassessSections,
  ]);

  const handleVerifyAction = useCallback(
    async (action: RemediationActionItem, targetSection: string): Promise<void> => {
      setVerifyingActionId(action.id);
      setRemediationNotice(null);
      try {
        await verifyRemediationAction(action.id, targetSection, fetcher);
        setRemediationNotice(`Verification queued for ${registryCheckOf(action.check)}. Waiting for result…`);
        if (plan?.plan?.id) watchActions(plan.plan.id, [action], "verify");
      } catch (err) {
        setRemediationNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setVerifyingActionId(null);
      }
    },
    [fetcher, plan?.plan?.id, watchActions],
  );

  const handleApplySubmitted = useCallback(
    (planId: string, actions: readonly RemediationActionItem[], dryRun: boolean): void => {
      const count = actions.length;
      setRemediationNotice(
        dryRun
          ? `Dry run queued for ${count} fix${count === 1 ? "" : "es"} — connecting to tenant to preview changes. Previews will appear on each card automatically.`
          : autoReassessRef.current
            ? `Remediation apply queued for ${count} fix${count === 1 ? "" : "es"} — running sequentially on tenant and will automatically run one combined re-assessment when all queued fixes finish.`
            : `Remediation apply queued for ${count} fix${count === 1 ? "" : "es"} — running sequentially on tenant. Re-assess changed sections together from the banner when ready.`,
      );
      watchActions(planId, actions, dryRun ? "dryrun" : "apply");
    },
    [watchActions],
  );

  const actionsByCheck = useMemo(() => {
    const map = new Map<string, RemediationActionItem[]>();
    for (const action of plan?.actions ?? []) {
      const base = registryCheckOf(action.check);
      const list = map.get(base) ?? [];
      list.push(action);
      map.set(base, list);
    }
    return map;
  }, [plan]);

  const actionInputsByCheck = useMemo(() => {
    const map = new Map<string, RemediationActionInputs>();
    for (const entry of planInputs?.actions ?? []) {
      const base = registryCheckOf(entry.check);
      if (!map.has(base)) map.set(base, entry);
    }
    return map;
  }, [planInputs]);

  const autoFixChecks = useMemo(() => {
    const set = new Set<string>();
    for (const action of plan?.actions ?? []) {
      if (action.mode === "auto" && action.result?.["validated"] === true) {
        set.add(registryCheckOf(action.check));
      }
    }
    return set;
  }, [plan]);

  const missingInputChecks = useMemo(() => {
    const set = new Set<string>();
    for (const entry of planInputs?.actions ?? []) {
      const base = registryCheckOf(entry.check);
      if (!autoFixChecks.has(base)) continue;
      if (entry.missing.length > 0 || (entry.missingOneOf?.length ?? 0) > 0) {
        set.add(base);
      }
    }
    return set;
  }, [planInputs, autoFixChecks]);

  const pendingActionsMap = useMemo(() => {
    const map = new Map<string, "dryrun" | "apply" | "verify">();
    for (const job of pendingJobs) map.set(job.actionId, job.mode);
    return map;
  }, [pendingJobs]);

  const planBehindLatestRun = Boolean(plan && latestRunId && plan.plan.runId !== latestRunId);
  const planHasNewlyScriptedChecks = Boolean(
    plan && plan.actions.some((action) => !action.command && Boolean(action.scriptPreview)),
  );
  const planStale = planBehindLatestRun || planHasNewlyScriptedChecks;

  const clearPendingReassess = useCallback(() => setPendingReassess(null), []);

  return {
    enabled,
    plan,
    planId: plan?.plan?.id ?? null,
    planInputs,
    planStale,
    planBehindLatestRun,
    planHasNewlyScriptedChecks,
    planGenerating,
    allowedChecks,
    directories,
    remediationNotice,
    setRemediationNotice,
    remediationFeedback,
    applyModal,
    setApplyModal,
    verifyingActionId,
    pendingActionsMap,
    hasPendingApply: pendingJobs.some((job) => job.mode === "apply"),
    activeReassess,
    autoReassess,
    setAutoReassess,
    pendingReassess,
    clearPendingReassess,
    actionsByCheck,
    actionInputsByCheck,
    autoFixChecks,
    missingInputChecks,
    loadRemediation,
    ensureDirectory,
    retryDirectory,
    handleGeneratePlan,
    ensureChecksAllowed,
    handleToggleAllowlist,
    handleInputSaved,
    handleReassessSections,
    handleReassessPending,
    handleVerifyAction,
    handleApplySubmitted,
  };
}
