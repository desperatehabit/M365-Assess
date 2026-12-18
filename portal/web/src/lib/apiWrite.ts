// apiWrite.ts — one way to read the result of a portal write call (T-1003).
//
// A write is only a success when the BFF says so. Two shapes are failures:
//   1. A non-2xx response. The BFF error body is `{ code, message, details? }`.
//   2. A 2xx response whose body reports a failed outcome. Provider-backed
//      writes (device actions, for example) answer HTTP 200 with
//      `{ result: "failed", error: "<reason>" }` when the provider refused; user
//      patch answers `{ status: "failed", error }`; test-connection answers
//      `{ success: false, services[] }`; others use `{ state: "failed" }` or `{ ok: false }`.
// Both become a thrown `ApiWriteError` carrying the server's reason, so a page
// that awaits the call can never report "applied" for a write that failed.

export class ApiWriteError extends Error {
  constructor(
    message: string,
    /** HTTP status; a 2xx here means the body reported the failure. */
    readonly status: number,
    readonly code?: string,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiWriteError";
  }
}

const FAILED_VALUES: ReadonlySet<string> = new Set(["failed", "failure", "error"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** The reason the server gave, from the usual error fields. */
export function serverReason(body: unknown): string | null {
  if (typeof body === "string") return nonEmptyString(body);
  const record = asRecord(body);
  if (!record) return null;
  const nested = asRecord(record["error"]);
  return (
    nonEmptyString(record["message"]) ??
    nonEmptyString(record["error"]) ??
    (nested ? nonEmptyString(nested["message"]) : null) ??
    nonEmptyString(record["reason"]) ??
    nonEmptyString(record["detail"])
  );
}

/** True when a 2xx body reports that the write did not happen. */
export function isFailedWriteBody(body: unknown): boolean {
  const record = asRecord(body);
  if (!record) return false;
  const failedField = (key: "result" | "state" | "status"): boolean => {
    const value = record[key];
    return typeof value === "string" && FAILED_VALUES.has(value.toLowerCase());
  };
  return (
    failedField("result") ||
    failedField("state") ||
    failedField("status") ||
    record["ok"] === false ||
    record["success"] === false
  );
}

async function readBody(res: Response): Promise<unknown> {
  if (res.status === 204 || res.status === 205) return undefined;
  const text = await res.text().catch(() => "");
  if (text.trim() === "") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/**
 * Reads a write response: returns the parsed body on success, and throws an
 * `ApiWriteError` with the server's reason on a non-2xx status or a 2xx body that
 * reports failure. `fallback` names the operation for errors without a reason.
 */
export async function readWriteResult<T = unknown>(res: Response, fallback: string): Promise<T> {
  const body = await readBody(res);
  const code = nonEmptyString(asRecord(body)?.["code"]) ?? undefined;
  if (!res.ok) {
    throw new ApiWriteError(serverReason(body) ?? `${fallback}: HTTP ${res.status}`, res.status, code, body);
  }
  if (isFailedWriteBody(body)) {
    throw new ApiWriteError(serverReason(body) ?? `${fallback}: the server reported the write failed`, res.status, code, body);
  }
  return body as T;
}

/** `fetch` then `readWriteResult`, for call sites that need nothing else from the response. */
export async function writeJson<T = unknown>(
  input: string,
  init: RequestInit,
  fallback: string,
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  return readWriteResult<T>(await fetchFn(input, init), fallback);
}
