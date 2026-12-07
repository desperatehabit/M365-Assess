"use client";

// Global floating, minimizable bottom-right job queue & activity tray.
// Mounted in the root layout so operators can see running, queued, and recently
// finished assessments, remediation fixes, dry runs, and plan refreshes from
// any page in the portal. Zero colour literals: report theme tokens only.

import React, { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";

export interface QueueTrayJob {
  readonly jobId: string;
  readonly jobType: string;
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly runId: string;
  readonly state: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  readonly label: string;
  readonly detail: string | null;
  readonly checks: readonly string[];
  readonly sections: readonly string[];
  readonly dryRun: boolean;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly error: string | null;
}

export interface QueueTraySnapshot {
  readonly poolSize: number;
  readonly activeCount: number;
  readonly queuedCount: number;
  readonly active: readonly QueueTrayJob[];
  readonly queued: readonly QueueTrayJob[];
  readonly recent: readonly QueueTrayJob[];
}

export interface JobQueueTrayProps {
  readonly fetcher?: typeof fetch;
  /** Initial polling interval when jobs are active (ms). */
  readonly activePollMs?: number;
  /** Polling interval when idle & minimized (ms). */
  readonly idlePollMs?: number;
}

const STORAGE_MINIMIZED_KEY = "m365-assess.job-queue-tray.minimized";

function formatDuration(startIso: string | null, endMs: number): string {
  if (!startIso) return "";
  const startMs = Date.parse(startIso);
  if (Number.isNaN(startMs)) return "";
  const totalSec = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

function formatRelative(iso: string | null, nowMs: number): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

function pillStyle(tone: "accent" | "ok" | "danger" | "neutral"): CSSProperties {
  const base: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    padding: "1px 7px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 600,
    whiteSpace: "nowrap",
  };
  if (tone === "accent") {
    return { ...base, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" };
  }
  if (tone === "ok") {
    return { ...base, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
  }
  if (tone === "danger") {
    return { ...base, background: "var(--danger-soft)", color: "var(--danger-text)", border: "1px solid var(--danger)" };
  }
  return { ...base, background: "var(--chip, var(--surface))", color: "var(--text-soft)", border: "1px solid var(--border)" };
}

const iconButtonStyle: CSSProperties = {
  font: "inherit",
  fontSize: "12px",
  fontWeight: 600,
  padding: "3px 8px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--text)",
  cursor: "pointer",
};

const sectionHeadingStyle: CSSProperties = {
  fontSize: "11px",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--text-soft)",
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
};

export function JobQueueTray({
  fetcher = fetch,
  activePollMs = 2500,
  idlePollMs = 8000,
}: JobQueueTrayProps): ReactElement | null {
  const [snapshot, setSnapshot] = useState<QueueTraySnapshot | null>(null);
  const [minimized, setMinimized] = useState<boolean>(true);
  const [dismissedRecentIds, setDismissedRecentIds] = useState<ReadonlySet<string>>(new Set());
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [unavailable, setUnavailable] = useState(false);

  // Tracks whether the user manually minimized while jobs were active, so we don't
  // fight them by re-expanding during the same burst of work.
  const userMinimizedRef = useRef(false);
  const prevBusyRef = useRef(false);

  // Restore saved preference once mounted on the client.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_MINIMIZED_KEY);
      if (saved === "false") setMinimized(false);
      else if (saved === "true") {
        setMinimized(true);
        userMinimizedRef.current = true;
      }
    } catch {
      // Ignore storage access errors in private/restricted contexts.
    }
  }, []);

  const persistMinimized = useCallback((next: boolean, manual: boolean) => {
    setMinimized(next);
    if (manual) userMinimizedRef.current = next;
    try {
      window.localStorage.setItem(STORAGE_MINIMIZED_KEY, String(next));
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const loadSnapshot = useCallback(async (): Promise<void> => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    try {
      const res = await fetcher("/v1/jobs");
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        setUnavailable(true);
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as QueueTraySnapshot;
      setUnavailable(false);
      setSnapshot(data);

      const isBusy = data.activeCount > 0 || data.queuedCount > 0;
      if (isBusy && !prevBusyRef.current && !userMinimizedRef.current) {
        setMinimized(false);
      }
      if (!isBusy && prevBusyRef.current) {
        // Reset manual-minimize lock once a burst finishes so the next future job can surface.
        userMinimizedRef.current = false;
      }
      prevBusyRef.current = isBusy;
    } catch {
      // Transient network hiccup; retry on next poll cycle.
    }
  }, [fetcher]);

  const isBusy = Boolean(snapshot && (snapshot.activeCount > 0 || snapshot.queuedCount > 0));

  useEffect(() => {
    void loadSnapshot();
    const delay = isBusy || !minimized ? activePollMs : idlePollMs;
    const timer = setInterval(() => void loadSnapshot(), delay);
    return () => clearInterval(timer);
  }, [loadSnapshot, isBusy, minimized, activePollMs, idlePollMs]);

  // Smooth live elapsed clock while any job is running.
  useEffect(() => {
    if (!snapshot || snapshot.activeCount === 0) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [snapshot?.activeCount]);

  const handleCancel = async (jobId: string): Promise<void> => {
    setCancellingId(jobId);
    try {
      await fetcher(`/v1/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
      await loadSnapshot();
    } catch {
      // Non-fatal: next poll reflects actual state.
    } finally {
      setCancellingId(null);
    }
  };

  if (unavailable) return null;

  const active = snapshot?.active ?? [];
  const queued = snapshot?.queued ?? [];
  const recent = (snapshot?.recent ?? []).filter((item) => !dismissedRecentIds.has(item.jobId)).slice(0, 6);
  const activeCount = active.length;
  const queuedCount = queued.length;
  const poolSize = snapshot?.poolSize ?? 2;
  const latestRecent = recent[0] ?? null;

  const containerStyle: CSSProperties = {
    position: "fixed",
    right: "20px",
    bottom: "20px",
    zIndex: 40,
    fontFamily: "var(--font-sans, system-ui, sans-serif)",
    color: "var(--text)",
  };

  if (minimized) {
    const pillTone: CSSProperties = isBusy
      ? {
          background: "var(--bg-elev)",
          border: "1px solid var(--accent)",
          boxShadow: "var(--shadow-card)",
        }
      : {
          background: "var(--bg-elev)",
          border: "1px solid var(--border)",
          boxShadow: "var(--shadow-card)",
        };

    const dotColor = isBusy
      ? "var(--accent)"
      : latestRecent?.state === "failed"
        ? "var(--danger)"
        : latestRecent?.state === "succeeded"
          ? "var(--success)"
          : "var(--text-soft)";

    const summaryText = isBusy
      ? [
          activeCount > 0 ? `${activeCount} running` : null,
          queuedCount > 0 ? `${queuedCount} queued` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : recent.length > 0
        ? `Queue · idle (${recent.length} recent)`
        : "Queue · idle";

    return (
      <div style={containerStyle} data-testid="job-queue-tray">
        <button
          type="button"
          onClick={() => persistMinimized(false, true)}
          aria-expanded={false}
          aria-label="Open background job queue"
          data-testid="job-queue-pill"
          style={{
            ...pillTone,
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "8px 14px",
            borderRadius: "999px",
            color: "var(--text)",
            fontSize: "13px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: "8px",
              height: "8px",
              borderRadius: "999px",
              background: dotColor,
              flexShrink: 0,
            }}
          />
          <span>{summaryText}</span>
          <span style={{ fontSize: "11px", color: "var(--text-soft)" }} aria-hidden="true">
            ▲
          </span>
        </button>
      </div>
    );
  }

  return (
    <aside
      style={{
        ...containerStyle,
        width: "380px",
        maxWidth: "calc(100vw - 32px)",
        maxHeight: "min(460px, 70vh)",
        display: "flex",
        flexDirection: "column",
        background: "var(--bg-elev)",
        border: `1px solid ${isBusy ? "var(--accent)" : "var(--border)"}`,
        borderRadius: "var(--radius, 10px)",
        boxShadow: "var(--shadow-card)",
        overflow: "hidden",
      }}
      aria-label="Background job queue"
      data-testid="job-queue-tray"
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          padding: "10px 14px",
          borderBottom: "1px solid var(--border)",
          background: "var(--surface)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
          <strong style={{ fontSize: "13px", whiteSpace: "nowrap" }}>Activity &amp; queue</strong>
          <span style={pillStyle(isBusy ? "accent" : "neutral")} data-testid="job-queue-workers-pill">
            {isBusy ? `${activeCount}/${poolSize} workers${queuedCount > 0 ? ` · ${queuedCount} queued` : ""}` : "Idle"}
          </span>
        </div>
        <button
          type="button"
          style={iconButtonStyle}
          onClick={() => persistMinimized(true, true)}
          aria-label="Minimize background job queue"
          data-testid="job-queue-minimize"
        >
          Minimize —
        </button>
      </div>

      <div
        style={{
          padding: "12px 14px",
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
        }}
      >
        {activeCount === 0 && queuedCount === 0 && recent.length === 0 && (
          <p style={{ margin: 0, fontSize: "12px", color: "var(--text-soft)" }} data-testid="job-queue-empty">
            No background jobs running or queued. Assessments, remediation fixes, dry runs, and plan refreshes will appear here live.
          </p>
        )}

        {active.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }} data-testid="job-queue-active">
            <div style={sectionHeadingStyle}>
              <span>Running ({active.length})</span>
            </div>
            {active.map((job) => (
              <div
                key={job.jobId}
                style={{
                  padding: "8px 10px",
                  borderRadius: "6px",
                  border: "1px solid var(--accent)",
                  background: "var(--surface)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
                data-testid={`job-item-${job.jobId}`}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                  <span style={{ fontSize: "12px", fontWeight: 600, wordBreak: "break-word" }}>{job.label}</span>
                  <span style={pillStyle("accent")}>
                    {formatDuration(job.startedAt ?? job.createdAt, nowMs) || "Running"}
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                  <span style={{ fontSize: "11px", color: "var(--text-soft)" }}>
                    {job.tenantName ?? job.tenantId}
                    {job.detail ? ` · ${job.detail}` : ""}
                  </span>
                  <button
                    type="button"
                    style={{ ...iconButtonStyle, fontSize: "11px", padding: "2px 6px" }}
                    disabled={cancellingId === job.jobId}
                    onClick={() => void handleCancel(job.jobId)}
                    data-testid={`job-cancel-${job.jobId}`}
                  >
                    {cancellingId === job.jobId ? "Cancelling…" : "Cancel"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {queued.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }} data-testid="job-queue-waiting">
            <div style={sectionHeadingStyle}>
              <span>Queued ({queued.length})</span>
            </div>
            {queued.map((job, idx) => (
              <div
                key={job.jobId}
                style={{
                  padding: "8px 10px",
                  borderRadius: "6px",
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
                data-testid={`job-item-${job.jobId}`}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                  <span style={{ fontSize: "12px", fontWeight: 600, wordBreak: "break-word" }}>
                    #{idx + 1} · {job.label}
                  </span>
                  <span style={pillStyle("neutral")}>Queued</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                  <span style={{ fontSize: "11px", color: "var(--text-soft)" }}>
                    {job.tenantName ?? job.tenantId}
                  </span>
                  <button
                    type="button"
                    style={{ ...iconButtonStyle, fontSize: "11px", padding: "2px 6px" }}
                    disabled={cancellingId === job.jobId}
                    onClick={() => void handleCancel(job.jobId)}
                    data-testid={`job-cancel-${job.jobId}`}
                  >
                    {cancellingId === job.jobId ? "Cancelling…" : "Cancel"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {recent.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }} data-testid="job-queue-recent">
            <div style={sectionHeadingStyle}>
              <span>Recent ({recent.length})</span>
              <button
                type="button"
                style={{ ...iconButtonStyle, fontSize: "11px", padding: "1px 6px", fontWeight: 500 }}
                onClick={() =>
                  setDismissedRecentIds((prev) => {
                    const next = new Set(prev);
                    for (const item of recent) next.add(item.jobId);
                    return next;
                  })
                }
                data-testid="job-queue-clear-recent"
              >
                Clear
              </button>
            </div>
            {recent.map((job) => {
              const tone = job.state === "succeeded" ? "ok" : job.state === "failed" ? "danger" : "neutral";
              const stateLabel =
                job.state === "succeeded" ? "Done" : job.state === "failed" ? "Failed" : "Cancelled";
              const elapsed =
                job.startedAt && job.finishedAt
                  ? formatDuration(job.startedAt, Date.parse(job.finishedAt))
                  : "";
              return (
                <div
                  key={job.jobId}
                  style={{
                    padding: "7px 10px",
                    borderRadius: "6px",
                    border: "1px solid var(--border)",
                    background: "var(--surface)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "3px",
                  }}
                  data-testid={`job-item-${job.jobId}`}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                    <span style={{ fontSize: "12px", fontWeight: 500, wordBreak: "break-word" }}>{job.label}</span>
                    <span style={pillStyle(tone)}>{stateLabel}</span>
                  </div>
                  <div style={{ fontSize: "11px", color: "var(--text-soft)" }}>
                    {job.tenantName ?? job.tenantId}
                    {elapsed ? ` · ${elapsed}` : ""}
                    {job.finishedAt ? ` · ${formatRelative(job.finishedAt, nowMs)}` : ""}
                  </div>
                  {job.error && (
                    <div style={{ fontSize: "11px", color: "var(--danger-text)", wordBreak: "break-word" }}>
                      {job.error}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
