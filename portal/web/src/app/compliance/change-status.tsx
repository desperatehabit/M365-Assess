"use client";

// Purview change status (EPIC-030; T-0999).
//
// A Purview change route answers 202 `pending` with the write job id and the change id:
// the change has been queued, not applied. The pages show it as queued, then follow
// GET /v1/tenants/:tenantId/purview/changes/:changeId until the write worker reports
// `applied`, `failed` (with the worker's reason) or `dry_run`. Nothing is shown as
// applied before the worker confirms it.

import React, { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";

export type Fetcher = typeof fetch;

export type PurviewChangeStatus = "pending" | "applied" | "failed" | "dry_run" | "unverified";

export interface QueuedPurviewChange {
  readonly jobId: string | null;
  readonly changeId: string | null;
  readonly dryRun: boolean;
}

export interface TrackedPurviewChange extends QueuedPurviewChange {
  readonly label: string;
  readonly target: string;
  readonly status: PurviewChangeStatus;
  readonly detail: string | null;
  /** True when polling stopped before the worker reported. */
  readonly timedOut: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The job and change ids from a 202 change response. */
export function queuedChangeOf(body: unknown): QueuedPurviewChange {
  const record = asRecord(body);
  const plan = asRecord(record["plan"]);
  return {
    jobId: stringOrNull(record["jobId"]),
    changeId: stringOrNull(record["changeId"]),
    dryRun: plan["dryRun"] === true || record["dryRun"] === true,
  };
}

const STATUSES: readonly PurviewChangeStatus[] = ["pending", "applied", "failed", "dry_run", "unverified"];

/** Reads one change's status from the BFF. */
export async function getPurviewChangeStatus(
  tenantId: string,
  changeId: string,
  fetcher: Fetcher = fetch,
): Promise<{ status: PurviewChangeStatus; detail: string | null }> {
  const response = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/purview/changes/${encodeURIComponent(changeId)}`,
  );
  if (!response.ok) {
    throw new Error(`Read change status: HTTP ${response.status}`);
  }
  const change = asRecord(asRecord(await response.json())["change"]);
  const status = STATUSES.includes(change["status"] as PurviewChangeStatus)
    ? (change["status"] as PurviewChangeStatus)
    : "unverified";
  return { status, detail: stringOrNull(change["statusDetail"]) };
}

function subject(change: Pick<TrackedPurviewChange, "label" | "target">): string {
  return `${change.label}${change.target ? ` for “${change.target}”` : ""}`;
}

/** The sentence the banner shows for a tracked change. */
export function describePurviewChange(change: TrackedPurviewChange): string {
  const job = change.jobId ? ` (job ${change.jobId})` : "";
  switch (change.status) {
    case "applied":
      return `${subject(change)} applied.`;
    case "failed":
      return `${subject(change)} failed${change.detail ? `: ${change.detail}` : "."}`;
    case "dry_run":
      return `${subject(change)}: dry run only, no change was made.`;
    case "unverified":
      return `${subject(change)}: the outcome was not recorded.`;
    default:
      return change.timedOut
        ? `${subject(change)} queued${job}. Still pending: the write worker has not reported yet. Check the change history later.`
        : `${subject(change)} queued${job}. Pending until the write worker reports.`;
  }
}

const TONES: Record<PurviewChangeStatus, { background: string; border: string; color: string }> = {
  pending: { background: "var(--info-soft)", border: "var(--info-text)", color: "var(--info-text)" },
  unverified: { background: "var(--warning-soft)", border: "var(--warning-text)", color: "var(--warning-text)" },
  dry_run: { background: "var(--info-soft)", border: "var(--info-text)", color: "var(--info-text)" },
  applied: { background: "var(--success-soft)", border: "var(--success)", color: "var(--success-text)" },
  failed: { background: "var(--danger-soft)", border: "var(--danger-text)", color: "var(--danger-text)" },
};

export function PurviewChangeBanner({
  change,
  testId,
}: {
  readonly change: TrackedPurviewChange | null;
  readonly testId: string;
}): ReactElement | null {
  if (!change) return null;
  const tone = TONES[change.status];
  const style: CSSProperties = {
    padding: "12px 16px",
    borderRadius: "6px",
    background: tone.background,
    border: `1px solid ${tone.border}`,
    color: tone.color,
    fontSize: "14px",
  };
  return (
    <div style={style} role={change.status === "failed" ? "alert" : "status"} data-testid={testId} data-status={change.status}>
      {describePurviewChange(change)}
    </div>
  );
}

export interface PurviewChangeTrackerOptions {
  readonly intervalMs?: number;
  readonly timeoutMs?: number;
  /** Called once when the worker reports (applied, failed or dry_run). */
  readonly onSettled?: (change: TrackedPurviewChange) => void;
}

/**
 * Tracks the most recent queued change: shows it as pending, polls its status and
 * moves it to applied / failed / dry_run when the worker reports.
 */
export function usePurviewChangeTracker(
  tenantId: string,
  fetcher: Fetcher,
  options: PurviewChangeTrackerOptions = {},
): {
  readonly change: TrackedPurviewChange | null;
  readonly track: (label: string, target: string, body: unknown) => void;
  readonly clear: () => void;
} {
  const [change, setChange] = useState<TrackedPurviewChange | null>(null);
  const token = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(
    () => () => {
      token.current += 1;
    },
    [],
  );

  const clear = useCallback(() => {
    token.current += 1;
    setChange(null);
  }, []);

  const track = useCallback(
    (label: string, target: string, body: unknown) => {
      token.current += 1;
      const mine = token.current;
      const queued = queuedChangeOf(body);
      const initial: TrackedPurviewChange = {
        ...queued,
        label,
        target,
        status: "pending",
        detail: null,
        timedOut: false,
      };
      setChange(initial);
      if (!queued.changeId) return;

      const intervalMs = optionsRef.current.intervalMs ?? 3000;
      const deadline = Date.now() + (optionsRef.current.timeoutMs ?? 180_000);
      const changeId = queued.changeId;
      const poll = async (): Promise<void> => {
        if (token.current !== mine) return;
        try {
          const { status, detail } = await getPurviewChangeStatus(tenantId, changeId, fetcher);
          if (token.current !== mine) return;
          if (status !== "pending") {
            const settled = { ...initial, status, detail };
            setChange(settled);
            optionsRef.current.onSettled?.(settled);
            return;
          }
        } catch {
          // A failed status read leaves the change pending; the next poll retries.
        }
        if (token.current !== mine) return;
        if (Date.now() >= deadline) {
          setChange({ ...initial, timedOut: true });
          return;
        }
        setTimeout(() => void poll(), intervalMs);
      };
      setTimeout(() => void poll(), intervalMs);
    },
    [tenantId, fetcher],
  );

  return { change, track, clear };
}
