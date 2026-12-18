// System-wide demo mode and its network guard (T-0892, T-1002).
//
// Demo mode is opt-in, admin-only and scoped to one browser tab (see demo-session.ts).
// While it is on, the guard installed here is the single choke point between the web
// UI and the BFF:
//   - fetch: every request whose path is /v1 (relative or absolute) is answered locally,
//     either from its demo fixture (data/demo-dataset.ts) or with a 404
//     "not available in demo mode" result. It never falls through to the network.
//     Writes are answered with a non-persistence marker. Non-/v1 requests (Next.js
//     assets and the like) pass through.
//   - EventSource: /v1 streams get an inert stand-in that never connects.
//   - Link clicks and download anchors that point at /v1 are cancelled.
// When demo mode is off, the original fetch and EventSource are restored untouched.

import { resolveDemoResponse } from "../data/demo-dataset";
import {
  clearDemoSession,
  isDemoSessionActive,
  readDemoSession,
  removeLegacyDemoModeFlag,
  writeDemoSession,
} from "./demo-session";

export {
  DEMO_SESSION_KEY,
  LEGACY_DEMO_MODE_STORAGE_KEY,
  clearDemoSession,
  isDemoClientId,
  isDemoTenantId,
  readDemoSession,
  removeLegacyDemoModeFlag,
  writeDemoSession,
  type DemoSessionRecord,
} from "./demo-session";

export const DEMO_MODE_CHANGED_EVENT = "m365:demo-mode-changed";
/** Fired (detail: { method, path }) each time the guard answers a /v1 call that has no fixture. */
export const DEMO_UNAVAILABLE_EVENT = "m365:demo-unavailable";
/** Fire this on sign-out; the demo provider turns demo mode off and purges demo IDs. */
export const SIGN_OUT_EVENT = "m365:sign-out";

export const DEMO_UNAVAILABLE_CODE = "demo.unavailable";
export const DEMO_UNAVAILABLE_MESSAGE = "Not available in demo mode: this view has no simulated data.";
export const DEMO_UNAVAILABLE_STATUS = 404;
export const DEMO_RESPONSE_HEADER = "X-M365-Demo";
export const DEMO_UNAVAILABLE_HEADER = "X-M365-Demo-Unavailable";

/** Portal roles (GET /v1/me `roles`) allowed to turn demo mode on. */
export const DEMO_ADMIN_ROLES: readonly string[] = Object.freeze(["admin", "superadmin"]);

const DEMO_FETCH_MARKER = Symbol.for("m365-assess.demo-fetch");
const DEMO_EVENT_SOURCE_MARKER = Symbol.for("m365-assess.demo-event-source");

type MarkedFetch = typeof fetch & { [DEMO_FETCH_MARKER]?: true };
type EventSourceCtor = typeof EventSource;

let savedWindowFetch: typeof fetch | null = null;
let savedGlobalFetch: typeof fetch | null = null;
let savedEventSource: EventSourceCtor | null = null;
let clickGuardInstalled = false;

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function isWrappedFetch(fn: unknown): fn is MarkedFetch {
  return typeof fn === "function" && (fn as MarkedFetch)[DEMO_FETCH_MARKER] === true;
}

// ─── Session flag ───────────────────────────────────────────────────────────

/** True when this tab is in demo mode. Only the session flag counts: not localStorage, not ?demo=1. */
export function isDemoModeEnabled(): boolean {
  return isDemoSessionActive();
}

/** Kept for callers of the T-0892 API: reads the session flag. */
export function readDemoModePreference(): boolean {
  return isDemoSessionActive();
}

/** Turns the session flag on (for `userId`) or off, and notifies listeners in this tab. */
export function writeDemoModePreference(enabled: boolean, userId: string | null = null): void {
  if (enabled) {
    writeDemoSession({ userId, enabledAt: new Date().toISOString() });
  } else {
    clearDemoSession();
  }
  removeLegacyDemoModeFlag();
  if (isBrowser()) {
    window.dispatchEvent(new CustomEvent(DEMO_MODE_CHANGED_EVENT, { detail: { enabled } }));
  }
}

/** Returns true when ?demo=1 is in the query string. This is a request to turn demo on, not a switch. */
export function hasDemoQueryParam(search?: string): boolean {
  if (search !== undefined) {
    return new URLSearchParams(search).get("demo") === "1";
  }
  if (!isBrowser()) return false;
  try {
    return new URLSearchParams(window.location.search).get("demo") === "1";
  } catch {
    return false;
  }
}

/** Removes ?demo=1 from the address bar without reloading. */
export function clearDemoQueryParam(): void {
  if (!isBrowser() || typeof window.history === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("demo") === "1") {
      url.searchParams.delete("demo");
      const next = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state, "", next);
    }
  } catch {
    // Ignore history errors in restricted environments.
  }
}

/** Tells the demo provider that the user signed out. */
export function notifySignOut(): void {
  clearDemoSession();
  if (isBrowser()) {
    window.dispatchEvent(new CustomEvent(SIGN_OUT_EVENT));
  }
}

// ─── Request classification ─────────────────────────────────────────────────

function requestUrlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function requestMethodOf(input: RequestInfo | URL, init?: RequestInit): string {
  const fromRequest =
    typeof Request !== "undefined" && input instanceof Request ? input.method : undefined;
  return (init?.method ?? fromRequest ?? "GET").toUpperCase();
}

/**
 * Returns the API path (from its `v1` segment) and query when `rawUrl` addresses the
 * portal API, else null. Relative URLs resolve against the page; an absolute URL counts
 * whatever its host, so a call can never slip past the guard by naming the BFF origin.
 */
export function apiPathOf(rawUrl: string, options: { readonly sameOriginOnly?: boolean } = {}): string | null {
  if (!rawUrl) return null;
  const base = isBrowser() ? window.location.href : "http://localhost/";
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, base);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (options.sameOriginOnly && isBrowser() && parsed.origin !== window.location.origin) return null;
  // Match a `v1` segment anywhere, so a base-URL prefix (`${baseUrl}/v1/...`) cannot bypass the guard.
  // URL pathnames always start with "/", so the match starts at the segment's slash.
  const match = /\/v1(?:\/|$)/.exec(parsed.pathname);
  if (match === null) return null;
  return `${parsed.pathname.slice(match.index)}${parsed.search}`;
}

function notifyUnavailable(method: string, path: string): void {
  if (!isBrowser()) return;
  try {
    window.dispatchEvent(new CustomEvent(DEMO_UNAVAILABLE_EVENT, { detail: { method, path } }));
  } catch {
    // Ignore event errors.
  }
}

/**
 * The demo answer for one /v1 request: its fixture, or a 404 "not available in demo
 * mode" error in the BFF's `{ code, message }` shape. Never touches the network.
 */
export function demoResponseFor(apiPath: string, method: string): Response {
  const upper = method.toUpperCase();
  const resolved = resolveDemoResponse(apiPath, upper);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    [DEMO_RESPONSE_HEADER]: "true",
  };
  const status = resolved?.status ?? DEMO_UNAVAILABLE_STATUS;
  let body: unknown;
  if (resolved !== null) {
    body = resolved.body;
  } else {
    headers[DEMO_UNAVAILABLE_HEADER] = "true";
    body = { code: DEMO_UNAVAILABLE_CODE, message: DEMO_UNAVAILABLE_MESSAGE, demo: true };
    notifyUnavailable(upper, apiPath);
  }
  const noBody = upper === "HEAD" || status === 204 || status === 304;
  return new Response(noBody ? null : JSON.stringify(body), { status, headers });
}

// ─── Network guard ──────────────────────────────────────────────────────────

/** Returns true if the demo guard is currently active on fetch. */
export function isDemoFetchInterceptorInstalled(): boolean {
  const winFetch = isBrowser() ? window.fetch : undefined;
  const globFetch = typeof globalThis !== "undefined" ? globalThis.fetch : undefined;
  return isWrappedFetch(winFetch) || isWrappedFetch(globFetch);
}

/**
 * The real fetch, bypassing the demo guard. Only the demo provider's identity check
 * (GET /v1/me, to confirm the admin role and detect sign-out) uses it; its answer is
 * never rendered as page data.
 */
export function getNetworkFetch(): typeof fetch {
  if (savedWindowFetch) return savedWindowFetch;
  if (savedGlobalFetch) return savedGlobalFetch;
  return isBrowser() ? window.fetch : globalThis.fetch;
}

class DemoEventSource extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 2;
  readonly url: string;
  readonly withCredentials: boolean;
  readyState = 0;
  onopen: ((this: EventSource, ev: Event) => unknown) | null = null;
  onmessage: ((this: EventSource, ev: MessageEvent) => unknown) | null = null;
  onerror: ((this: EventSource, ev: Event) => unknown) | null = null;

  constructor(url: string | URL, init?: EventSourceInit) {
    super();
    this.url = String(url);
    this.withCredentials = init?.withCredentials ?? false;
  }

  close(): void {
    this.readyState = 2;
  }
}

function createDemoEventSource(original: EventSourceCtor | null): EventSourceCtor {
  const Guarded = function GuardedEventSource(url: string | URL, init?: EventSourceInit): EventSource {
    const path = apiPathOf(String(url));
    if (path !== null || original === null) {
      if (path !== null) notifyUnavailable("GET", path);
      return new DemoEventSource(url, init) as unknown as EventSource;
    }
    return new original(url, init);
  } as unknown as EventSourceCtor & { [DEMO_EVENT_SOURCE_MARKER]?: true };
  Object.assign(Guarded, { CONNECTING: 0, OPEN: 1, CLOSED: 2 });
  (Guarded as { [DEMO_EVENT_SOURCE_MARKER]?: true })[DEMO_EVENT_SOURCE_MARKER] = true;
  return Guarded;
}

function onGuardedClick(event: MouseEvent): void {
  const target = event.target as Element | null;
  const anchor = target && typeof target.closest === "function" ? target.closest("a[href]") : null;
  if (!anchor) return;
  const href = anchor.getAttribute("href") ?? "";
  // Links to other sites (documentation, admin centres) keep working.
  const path = apiPathOf(href, { sameOriginOnly: true });
  if (path === null) return;
  event.preventDefault();
  event.stopPropagation();
  notifyUnavailable("GET", path);
}

/** Installs the demo guard on fetch, EventSource and /v1 link clicks. Idempotent. */
export function installDemoFetchInterceptor(): void {
  const win = isBrowser() ? window : undefined;
  const currentWinFetch = win?.fetch;
  const currentGlobalFetch = typeof globalThis !== "undefined" ? globalThis.fetch : undefined;

  if (!isWrappedFetch(currentWinFetch) && !isWrappedFetch(currentGlobalFetch)) {
    const fallbackFetch = currentWinFetch ?? currentGlobalFetch;
    if (typeof fallbackFetch === "function") {
      savedWindowFetch = currentWinFetch ?? null;
      savedGlobalFetch = currentGlobalFetch ?? null;

      const demoFetch: MarkedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const apiPath = apiPathOf(requestUrlOf(input));
        if (apiPath !== null) {
          return demoResponseFor(apiPath, requestMethodOf(input, init));
        }
        const original = savedWindowFetch ?? savedGlobalFetch ?? fallbackFetch;
        return original.call(win ?? globalThis, input, init);
      };
      demoFetch[DEMO_FETCH_MARKER] = true;

      if (win) win.fetch = demoFetch;
      if (typeof globalThis !== "undefined") globalThis.fetch = demoFetch;
    }
  }

  if (win) {
    const currentEs = (win as { EventSource?: EventSourceCtor }).EventSource;
    const alreadyGuarded =
      typeof currentEs === "function" &&
      (currentEs as { [DEMO_EVENT_SOURCE_MARKER]?: true })[DEMO_EVENT_SOURCE_MARKER] === true;
    if (!alreadyGuarded) {
      savedEventSource = typeof currentEs === "function" ? currentEs : null;
      (win as { EventSource?: EventSourceCtor }).EventSource = createDemoEventSource(savedEventSource);
    }
    if (!clickGuardInstalled && typeof win.document !== "undefined") {
      win.document.addEventListener("click", onGuardedClick, true);
      win.document.addEventListener("auxclick", onGuardedClick, true);
      clickGuardInstalled = true;
    }
  }
}

/** Restores the original fetch, EventSource and link behaviour. */
export function uninstallDemoFetchInterceptor(): void {
  const win = isBrowser() ? window : undefined;

  if (typeof globalThis !== "undefined" && savedGlobalFetch !== null && isWrappedFetch(globalThis.fetch)) {
    globalThis.fetch = savedGlobalFetch;
  }
  if (win && savedWindowFetch !== null && isWrappedFetch(win.fetch)) {
    win.fetch = savedWindowFetch;
  }
  savedWindowFetch = null;
  savedGlobalFetch = null;

  if (win) {
    const currentEs = (win as { EventSource?: EventSourceCtor }).EventSource;
    if (
      typeof currentEs === "function" &&
      (currentEs as { [DEMO_EVENT_SOURCE_MARKER]?: true })[DEMO_EVENT_SOURCE_MARKER] === true
    ) {
      if (savedEventSource) {
        (win as { EventSource?: EventSourceCtor }).EventSource = savedEventSource;
      } else {
        delete (win as { EventSource?: EventSourceCtor }).EventSource;
      }
    }
    if (clickGuardInstalled && typeof win.document !== "undefined") {
      win.document.removeEventListener("click", onGuardedClick, true);
      win.document.removeEventListener("auxclick", onGuardedClick, true);
    }
  }
  savedEventSource = null;
  clickGuardInstalled = false;
}

// ─── Caller identity (admin gate, sign-out detection) ───────────────────────

export interface DemoCallerIdentity {
  readonly id: string | null;
  readonly roles: readonly string[];
  readonly isAdmin: boolean;
}

export type DemoCallerCheck =
  | { readonly status: "ok"; readonly identity: DemoCallerIdentity }
  | { readonly status: "unauthenticated" }
  | { readonly status: "unavailable" };

export function hasDemoAdminRole(roles: readonly string[]): boolean {
  return roles.some((role) => DEMO_ADMIN_ROLES.includes(role));
}

/**
 * Reads the signed-in caller from the real BFF (GET /v1/me), bypassing the demo guard.
 * 401/403 means signed out; any other failure is "unavailable" (unknown).
 */
export async function fetchDemoCallerIdentity(fetcher: typeof fetch = getNetworkFetch()): Promise<DemoCallerCheck> {
  try {
    const response = await fetcher("/v1/me", { headers: { accept: "application/json" } });
    if (response.status === 401 || response.status === 403) {
      return { status: "unauthenticated" };
    }
    if (!response.ok) {
      return { status: "unavailable" };
    }
    const body = (await response.json()) as { id?: unknown; roles?: unknown };
    const roles = Array.isArray(body.roles)
      ? body.roles.filter((role): role is string => typeof role === "string")
      : [];
    return {
      status: "ok",
      identity: {
        id: typeof body.id === "string" ? body.id : null,
        roles,
        isAdmin: hasDemoAdminRole(roles),
      },
    };
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * Whether a restored demo session should end, given a fresh identity check: the caller
 * signed out, is no longer an admin, or is a different user from the one who turned it on.
 */
export function shouldEndDemoSession(check: DemoCallerCheck, session = readDemoSession()): boolean {
  if (session === null) return false;
  if (check.status === "unauthenticated") return true;
  if (check.status === "unavailable") return false;
  if (!check.identity.isAdmin) return true;
  return session.userId !== null && check.identity.id !== null && session.userId !== check.identity.id;
}

/**
 * Navigates to a BFF download URL (`window.location.assign`), which fetch cannot see.
 * In demo mode a /v1 target is not opened; the "not available in demo mode" notice fires instead.
 */
export function navigateToApiUrl(url: string, assign: (url: string) => void = (next) => window.location.assign(next)): void {
  const path = apiPathOf(url);
  if (path !== null && (isDemoSessionActive() || isDemoFetchInterceptorInstalled())) {
    notifyUnavailable("GET", path);
    return;
  }
  assign(url);
}
