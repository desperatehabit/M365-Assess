"use client";

// Remediation plan view (EPIC-006 SPEC.md §3.2, T-0112), rendered by app/remediation/page.tsx.
// Unified with CIS Benchmark and CMMC SSP worksheets:
//   - Auto-loads the tenant's latest remediation plan (or explicit ?planId=)
//   - Wired single & bulk Dry run / Apply dialog with auto-allowlisting
//   - Live job polling with concise per-check error summaries (CHECK-ID: reason)
//   - Sticky batched post-fix re-assessment banner + opt-in Auto re-assess toggle
//   - Collapsible Allowlist & Tenant Inputs panels with live directory & SIT pickers
// Zero colour literals: report theme tokens only.

import React, { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { cisCollectorToRunSection } from "@m365-assess/contracts/cis";
import {
  EXPORT_FORMATS,
  deriveCollector,
  downloadPlan,
  fetchLatestRemediationPlan,
  fetchRemediationAllowlist,
  fetchRemediationPlan,
  fetchRemediationPlanInputs,
  fetchRunStatus,
  generateRemediationPlan,
  registryCheckOf,
  saveRemediationAllowlist,
  startSectionReassessment,
  waitForRemediationPlan,
  type ExportFormat,
  type RemediationActionItem,
  type RemediationPlanInputs,
  type RemediationPlanResponse,
} from "../../lib/remediationApi";
import { PendingReassessBanner } from "../compliance-worksheet/PendingReassessBanner";
import type { TrackedRemediationItem } from "../compliance-worksheet/types";
import { ApplyActionDialog } from "./ApplyActionDialog";
import { RemediationAllowlistPanel } from "./RemediationAllowlistPanel";
import { RemediationInputsPanel } from "./RemediationInputsPanel";
import { RemediationPlanTable } from "./RemediationPlanTable";

const pageStyle: CSSProperties = {
  padding: "32px",
  maxWidth: "1280px",
  margin: "0 auto",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  color: "var(--text)",
  display: "flex",
  flexDirection: "column",
  gap: "20px",
};

const headerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: "16px",
  borderBottom: "1px solid var(--border)",
  paddingBottom: "16px",
  flexWrap: "wrap",
};

const titleStyle: CSSProperties = {
  fontSize: "24px",
  fontWeight: 700,
  margin: 0,
  fontFamily: "var(--font-display, var(--font-sans))",
};

const cardStyle: CSSProperties = {
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  boxShadow: "var(--shadow-card)",
  padding: "14px 18px",
};

const buttonStyle: CSSProperties = {
  padding: "7px 14px",
  background: "var(--surface)",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  fontWeight: 600,
  fontSize: "13px",
  cursor: "pointer",
};

const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  background: "var(--accent)",
  color: "var(--on-accent)",
  border: "1px solid var(--accent)",
};

const toolbarStyle: CSSProperties = {
  display: "flex",
  gap: "8px",
  alignItems: "center",
  flexWrap: "wrap",
};

const linkStyle: CSSProperties = {
  fontSize: "13px",
  fontWeight: 600,
  color: "var(--accent-text)",
};

const mutedStyle: CSSProperties = {
  color: "var(--text-soft)",
  fontSize: "13px",
};

function isPlanResponse(value: unknown): value is RemediationPlanResponse {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  return Array.isArray(rec["actions"]) && (rec["plan"] !== undefined || typeof rec["id"] === "string");
}

function sectionForAction(action: RemediationActionItem): string | null {
  return (
    cisCollectorToRunSection(action.checkInfo?.collector, action.check) ??
    cisCollectorToRunSection(action.collector, action.check) ??
    cisCollectorToRunSection(deriveCollector(action), action.check) ??
    null
  );
}

function actionStamp(action: RemediationActionItem | undefined): string {
  if (!action) return "";
  const preview = action.result?.["dryRunPreview"] as { ranAt?: string } | undefined;
  return JSON.stringify([
    action.state,
    action.error ?? null,
    action.before ?? null,
    action.after ?? null,
    preview?.ranAt ?? null,
    action.result?.["verifiedStatus"] ?? null,
  ]);
}

export interface RemediationViewProps {
  readonly tenantId?: string;
  readonly planId?: string;
  /** Plan from this run; the BFF uses the tenant's latest finished run when omitted. */
  readonly runId?: string;
  /** True when the caller holds `Remediation.Apply`. */
  readonly canApply?: boolean;
  /** True when the caller holds `Remediation.Plan`, which storing a plan input requires. */
  readonly canPlan?: boolean;
  /** True when the caller can launch section re-assessment runs. */
  readonly canCreateRun?: boolean;
  readonly fetcher?: typeof fetch;
}

export function RemediationView({
  tenantId = "",
  planId = "",
  runId = "",
  canApply = false,
  canPlan = false,
  canCreateRun = false,
  fetcher,
}: RemediationViewProps): ReactElement {
  const [plan, setPlan] = useState<RemediationPlanResponse | null>(null);
  const [planInputs, setPlanInputs] = useState<RemediationPlanInputs | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ readonly text: string; readonly tone: "info" | "ok" | "danger" } | null>(null);
  const [applyModal, setApplyModal] = useState<{ readonly actions: readonly RemediationActionItem[]; readonly dryRun: boolean } | null>(null);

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

  const [autoReassess, setAutoReassess] = useState(false);
  const autoReassessRef = useRef(autoReassess);
  autoReassessRef.current = autoReassess;

  const [pendingReassess, setPendingReassess] = useState<{
    readonly sections: readonly string[];
    readonly trackedChecks: readonly TrackedRemediationItem[];
  } | null>(null);
  const [activeReassess, setActiveReassess] = useState<{
    readonly runId: string;
    readonly sections: readonly string[];
    readonly status: string;
  } | null>(null);

  const allowlistMutexRef = useRef<Promise<void>>(Promise.resolve());

  const loadPlanInputs = useCallback(
    async (id: string): Promise<void> => {
      try {
        setPlanInputs(await fetchRemediationPlanInputs(id, fetcher));
      } catch {
        setPlanInputs(null);
      }
    },
    [fetcher],
  );

  const load = useCallback(
    async (id: string): Promise<void> => {
      if (!id) return;
      setLoading(true);
      setError(null);
      try {
        const loaded = await fetchRemediationPlan(id, fetcher);
        setPlan(loaded);
        if (loaded?.plan?.id) await loadPlanInputs(loaded.plan.id);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [fetcher, loadPlanInputs],
  );

  // Load explicit planId, or gracefully auto-load the tenant's latest plan when none is specified.
  useEffect(() => {
    if (planId) {
      void load(planId);
      return;
    }
    if (!tenantId) return;
    let active = true;
    void (async () => {
      try {
        const latest = await fetchLatestRemediationPlan(tenantId, fetcher);
        if (!active || !latest || !isPlanResponse(latest)) return;
        setPlan(latest);
        if (latest.plan?.id) await loadPlanInputs(latest.plan.id);
      } catch {
        // No plan yet or endpoint unavailable — leave empty until operator clicks Generate plan.
      }
    })();
    return () => {
      active = false;
    };
  }, [planId, tenantId, load, fetcher, loadPlanInputs]);

  const handleGenerate = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await generateRemediationPlan(runId ? { tenantId, runId } : { tenantId }, fetcher);
      const loaded = await waitForRemediationPlan(result.planId, fetcher);
      setPlan(loaded);
      if (loaded?.plan?.id) await loadPlanInputs(loaded.plan.id);
      setNotice({ text: `Remediation plan ready (${loaded.actions?.length ?? 0} actions).`, tone: "ok" });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExport = (format: ExportFormat): void => {
    if (plan) downloadPlan(plan, format);
  };

  const ensureChecksAllowed = useCallback(
    async (checks: readonly string[]): Promise<void> => {
      if (!tenantId || checks.length === 0) return;
      const run = async (): Promise<void> => {
        try {
          const current = await fetchRemediationAllowlist(tenantId, fetcher);
          const existing = new Set((current.checks ?? []).map((entry) => entry.check));
          const missing = checks.filter((c) => !existing.has(c));
          if (missing.length === 0) return;
          for (const c of missing) existing.add(c);
          await saveRemediationAllowlist(tenantId, [...existing].sort(), fetcher);
        } catch {
          // If allowlist fetch fails, let the apply endpoint enforce its own check.
        }
      };
      const chained = allowlistMutexRef.current.then(run, run);
      allowlistMutexRef.current = chained.catch(() => undefined);
      return chained;
    },
    [tenantId, fetcher],
  );

  const startReassess = useCallback(
    async (sections: readonly string[], prefix?: string): Promise<void> => {
      if (!tenantId || sections.length === 0) return;
      try {
        const started = await startSectionReassessment(tenantId, sections, fetcher);
        setActiveReassess({ runId: started.runId, sections, status: started.status });
        const msg = `Re-assessing ${sections.join(", ")}… remediation plan will sync automatically when done.`;
        setNotice({ text: prefix ? `${prefix} ${msg}` : msg, tone: "info" });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setNotice({ text: prefix ? `${prefix} Could not start re-assessment: ${msg}` : msg, tone: "danger" });
      }
    },
    [tenantId, fetcher],
  );

  // Poll active section re-assessment run and regenerate merged plan when finished.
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
            const doneSections = activeReassess.sections;
            const failed = next.status.toLowerCase() === "failed";
            setActiveReassess(null);
            if (failed) {
              setNotice({ text: `Re-assessment of ${doneSections.join(", ")} failed. Check Runs for details.`, tone: "danger" });
              return;
            }
            if (canPlan && tenantId) {
              setBusy(true);
              try {
                const created = await generateRemediationPlan({ tenantId, useLatestMerged: true }, fetcher);
                const refreshed = await waitForRemediationPlan(created.planId, fetcher);
                if (!active) return;
                setPlan(refreshed);
                if (refreshed.plan?.id) await loadPlanInputs(refreshed.plan.id);
                setNotice({
                  text: `Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Remediation plan updated (${refreshed.actions.length} actions).`,
                  tone: "ok",
                });
              } catch (err) {
                setNotice({ text: err instanceof Error ? err.message : String(err), tone: "danger" });
              } finally {
                if (active) setBusy(false);
              }
            } else {
              setNotice({ text: `Re-assessment of ${doneSections.join(", ")} finished (${next.status}).`, tone: "ok" });
            }
          } else {
            setActiveReassess((prev) => (prev ? { ...prev, status: next.status } : null));
          }
        } catch {
          // Retry on next poll cycle.
        }
      })();
    }, 3000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [activeReassess, fetcher, canPlan, tenantId, loadPlanInputs]);

  const watchActions = useCallback(
    (targetPlanId: string, actions: readonly RemediationActionItem[], mode: "dryrun" | "apply" | "verify"): void => {
      const now = Date.now();
      setPendingJobs((prev) => {
        const ids = new Set(actions.map((a) => a.id));
        const kept = prev.filter((item) => !ids.has(item.actionId));
        return [
          ...kept,
          ...actions.map((a) => ({
            planId: targetPlanId,
            actionId: a.id,
            mode,
            prevStamp: actionStamp(plan?.actions.find((existing) => existing.id === a.id) ?? a),
            startedAt: now,
          })),
        ];
      });
    },
    [plan?.actions],
  );

  // Poll remediation plan while dry-run or apply actions are in flight, surfacing per-check failures cleanly.
  useEffect(() => {
    if (pendingJobs.length === 0) return;
    let active = true;
    let inFlight = false;
    const poll = async (): Promise<void> => {
      if (inFlight || !active) return;
      inFlight = true;
      try {
        const planIds = [...new Set(pendingJobs.map((j) => j.planId))];
        const updatedByAction = new Map<string, RemediationActionItem>();
        for (const id of planIds) {
          try {
            const refreshed = await fetchRemediationPlan(id, fetcher);
            if (!active) return;
            if (id === plan?.plan?.id) setPlan(refreshed);
            for (const act of refreshed.actions ?? []) updatedByAction.set(act.id, act);
          } catch {
            // Keep polling on transient errors.
          }
        }
        if (!active) return;
        const now = Date.now();
        const okMessages: string[] = [];
        const errorSummaries: string[] = [];
        const appliedSections = new Set<string>();
        const appliedTracked: TrackedRemediationItem[] = [];
        let changed = false;

        const remaining = pendingJobs.filter((job) => {
          const current = updatedByAction.get(job.actionId);
          if (current && actionStamp(current) !== job.prevStamp) {
            changed = true;
            const check = registryCheckOf(current.check);
            if (job.mode === "dryrun") {
              if (current.error && current.error !== "not-allowlisted") {
                errorSummaries.push(`${check}: ${current.error}`);
              } else {
                okMessages.push(`Dry run preview ready for ${check}.`);
              }
            } else if (job.mode === "apply") {
              const appliedOk =
                current.state === "applied" || (current.state === "skipped" && current.error === "already-compliant");
              if (appliedOk) {
                okMessages.push(
                  current.state === "applied" ? `Applied ${check}.` : `${check} is already compliant.`,
                );
                const sec = sectionForAction(current);
                if (sec) appliedSections.add(sec);
                appliedTracked.push({ controlId: current.id, checkId: check });
              } else {
                errorSummaries.push(`${check}: ${current.error || current.state}`);
              }
            } else {
              okMessages.push(`Verification finished for ${check}.`);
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

        if (okMessages.length > 0 || errorSummaries.length > 0) {
          if (plan?.plan?.id) await loadPlanInputs(plan.plan.id);
          const combined = [
            ...okMessages,
            ...(errorSummaries.length > 0 ? [`Failed — ${errorSummaries.join(" | ")}`] : []),
          ].join(" ");

          if (appliedSections.size > 0 && canCreateRun) {
            const sections = [...appliedSections];
            if (autoReassessRef.current) {
              await startReassess(sections, combined);
            } else {
              setPendingReassess((prev) => {
                const mergedSections = new Set(prev?.sections ?? []);
                for (const s of sections) mergedSections.add(s);
                const mergedTracked = new Map(
                  (prev?.trackedChecks ?? []).map((item) => [item.checkId, item] as const),
                );
                for (const tc of appliedTracked) mergedTracked.set(tc.checkId, tc);
                return { sections: [...mergedSections], trackedChecks: [...mergedTracked.values()] };
              });
              setNotice({
                text: `${combined} Ready to re-assess ${sections.join(", ")} when you're done applying fixes.`,
                tone: errorSummaries.length > 0 ? "danger" : "ok",
              });
            }
          } else {
            setNotice({ text: combined, tone: errorSummaries.length > 0 ? "danger" : "ok" });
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
  }, [pendingJobs, fetcher, plan?.plan?.id, loadPlanInputs, canCreateRun, startReassess]);

  const pendingActionsMap = useMemo(() => {
    const map = new Map<string, "dryrun" | "apply" | "verify">();
    for (const job of pendingJobs) map.set(job.actionId, job.mode);
    return map;
  }, [pendingJobs]);

  const missingInputChecks = useMemo(() => {
    const set = new Set<string>();
    for (const entry of planInputs?.actions ?? []) {
      if ((entry.missing?.length ?? 0) > 0 || (entry.missingOneOf?.length ?? 0) > 0) {
        set.add(registryCheckOf(entry.check));
      }
    }
    return set;
  }, [planInputs]);

  const activePlanId = plan?.plan?.id ?? "";
  const effectiveTenantId = plan?.plan?.tenantId || tenantId;

  return (
    <div style={pageStyle} data-testid="remediation-page">
      <div style={headerStyle}>
        <div>
          <h1 style={titleStyle}>Remediation Plan — {tenantId || "all tenants"}</h1>
          <p style={{ margin: "4px 0 0", ...mutedStyle }}>
            Review gated remediation actions, fill required tenant inputs, preview or apply automated fixes, and re-assess affected sections.
          </p>
          <div style={{ display: "flex", gap: "14px", alignItems: "center", flexWrap: "wrap", marginTop: "6px" }}>
            {plan?.plan?.runId && (
              <a
                data-testid="open-in-run-link"
                href={`/runs/${encodeURIComponent(plan.plan.runId)}?planId=${encodeURIComponent(plan.plan.id)}`}
                style={linkStyle}
              >
                Open in run
              </a>
            )}
            {tenantId && (
              <a
                data-testid="remediation-history-link"
                href={`/remediation/history?tenantId=${encodeURIComponent(tenantId)}`}
                style={linkStyle}
              >
                Remediation history
              </a>
            )}
            {canCreateRun && (
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "12px",
                  color: "var(--text-soft)",
                  cursor: "pointer",
                  userSelect: "none",
                }}
              >
                <input
                  type="checkbox"
                  checked={autoReassess}
                  onChange={(event) => setAutoReassess(event.target.checked)}
                  data-testid="remediation-auto-reassess-toggle"
                />
                Auto re-assess after fixes
              </label>
            )}
          </div>
        </div>

        <div style={toolbarStyle}>
          <div style={{ display: "flex", gap: "4px" }} data-testid="export-toolbar">
            {EXPORT_FORMATS.map((format) => (
              <button
                key={format}
                type="button"
                style={buttonStyle}
                disabled={!plan}
                onClick={() => handleExport(format)}
                data-testid={`export-${format}`}
              >
                Export {format.toUpperCase()}
              </button>
            ))}
          </div>
          <button
            type="button"
            style={primaryButtonStyle}
            disabled={busy || !tenantId || activeReassess !== null}
            onClick={handleGenerate}
            data-testid="generate-plan-button"
          >
            {busy ? "Generating…" : plan ? "Refresh plan" : "Generate plan"}
          </button>
        </div>
      </div>

      {notice && (
        <div
          role={notice.tone === "danger" ? "alert" : "status"}
          data-testid="remediation-notice"
          style={{
            ...cardStyle,
            padding: "10px 14px",
            fontSize: "13px",
            border:
              notice.tone === "danger"
                ? "1px solid var(--danger)"
                : notice.tone === "ok"
                  ? "1px solid var(--success)"
                  : "1px solid var(--accent)",
            background:
              notice.tone === "danger"
                ? "var(--danger-soft)"
                : notice.tone === "ok"
                  ? "var(--success-soft)"
                  : "var(--accent-soft)",
            color:
              notice.tone === "danger"
                ? "var(--danger-text)"
                : notice.tone === "ok"
                  ? "var(--success-text)"
                  : "var(--accent-text)",
          }}
        >
          {notice.text}
        </div>
      )}

      {canCreateRun && pendingReassess && pendingReassess.sections.length > 0 && !activeReassess && (
        <PendingReassessBanner
          sections={pendingReassess.sections}
          trackedChecks={pendingReassess.trackedChecks}
          canPlan={canPlan}
          disabled={pendingJobs.some((job) => job.mode === "apply")}
          onReassessNow={() => {
            const sections = pendingReassess.sections;
            setPendingReassess(null);
            void startReassess(sections);
          }}
          onDismiss={() => setPendingReassess(null)}
          testIdPrefix="remediation"
        />
      )}

      {activePlanId && (
        <RemediationAllowlistPanel tenantId={effectiveTenantId} plan={plan!} canEdit={canApply} fetcher={fetcher} />
      )}

      {activePlanId && (
        <RemediationInputsPanel
          planId={activePlanId}
          canEdit={canPlan}
          fetcher={fetcher}
          onChange={setPlanInputs}
        />
      )}

      <RemediationPlanTable
        plan={plan}
        loading={loading}
        error={error}
        canApply={canApply}
        pendingActions={pendingActionsMap}
        missingInputChecks={missingInputChecks}
        onDryRun={activePlanId ? (action) => setApplyModal({ actions: [action], dryRun: true }) : undefined}
        onApply={activePlanId ? (action) => setApplyModal({ actions: [action], dryRun: false }) : undefined}
        onBulkApply={activePlanId ? (actions, dryRun) => setApplyModal({ actions, dryRun }) : undefined}
        fetcher={fetcher}
      />

      {applyModal && activePlanId && (
        <ApplyActionDialog
          planId={activePlanId}
          tenantId={effectiveTenantId}
          actions={applyModal.actions}
          initialDryRun={applyModal.dryRun}
          fetcher={fetcher}
          onBeforeSubmit={async (actions) => {
            await ensureChecksAllowed(actions.map((a) => registryCheckOf(a.check)));
          }}
          onApplied={(result) => {
            const count = applyModal.actions.length;
            setNotice({
              text: result.dryRun
                ? `Dry run queued for ${count} action${count === 1 ? "" : "s"} — watching for previews…`
                : autoReassessRef.current
                  ? `Remediation apply queued for ${count} action${count === 1 ? "" : "s"} — will re-assess changed sections automatically when done.`
                  : `Remediation apply queued for ${count} action${count === 1 ? "" : "s"} — re-assess changed sections together from the banner when ready.`,
              tone: "info",
            });
            watchActions(result.planId, applyModal.actions, result.dryRun ? "dryrun" : "apply");
          }}
          onClose={() => setApplyModal(null)}
        />
      )}
    </div>
  );
}
