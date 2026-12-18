// Session-scoped demo-mode flag (T-1002, audit MOCK-07).
//
// Demo mode lives in sessionStorage, so it belongs to one browser tab, ends when
// the tab or browser session ends, and never syncs to other tabs. When
// sessionStorage is unavailable the flag falls back to module memory (it then
// lasts until the next page load). The legacy localStorage flag from T-0892 is
// never read: it is removed on sight.
//
// This module has no imports so tenant-preference.ts and client-preference.ts can
// ask "is this tab in demo mode?" without an import cycle through demo-mode.ts.

export const DEMO_SESSION_KEY = "m365-assess.demo-session";
/** The T-0892 localStorage flag. Ignored and removed; kept only so it can be cleaned up. */
export const LEGACY_DEMO_MODE_STORAGE_KEY = "m365-assess.demo-mode";

export const DEMO_TENANT_ID_PREFIX = "demo-tenant-";
export const DEMO_CLIENT_ID_PREFIX = "cli_demo_";

export interface DemoSessionRecord {
  /** Portal user who turned demo mode on (from GET /v1/me); null when unknown. */
  readonly userId: string | null;
  readonly enabledAt: string;
}

let memoryRecord: DemoSessionRecord | null = null;

function sessionStore(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function parseRecord(raw: string | null): DemoSessionRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { userId?: unknown; enabledAt?: unknown };
    if (typeof parsed !== "object" || parsed === null) return null;
    return {
      userId: typeof parsed.userId === "string" ? parsed.userId : null,
      enabledAt: typeof parsed.enabledAt === "string" ? parsed.enabledAt : "",
    };
  } catch {
    return null;
  }
}

/** The current tab's demo session, or null when demo mode is off. */
export function readDemoSession(): DemoSessionRecord | null {
  const store = sessionStore();
  if (store) {
    try {
      return parseRecord(store.getItem(DEMO_SESSION_KEY));
    } catch {
      return memoryRecord;
    }
  }
  return memoryRecord;
}

export function isDemoSessionActive(): boolean {
  return readDemoSession() !== null;
}

export function writeDemoSession(record: DemoSessionRecord): void {
  memoryRecord = record;
  const store = sessionStore();
  if (!store) return;
  try {
    store.setItem(DEMO_SESSION_KEY, JSON.stringify(record));
  } catch {
    // Quota or privacy mode: the memory fallback still holds the flag.
  }
}

export function clearDemoSession(): void {
  memoryRecord = null;
  const store = sessionStore();
  if (!store) return;
  try {
    store.removeItem(DEMO_SESSION_KEY);
  } catch {
    // Ignore storage errors.
  }
}

/** Removes the T-0892 localStorage flag. Returns true when one was present. */
export function removeLegacyDemoModeFlag(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const store = window.localStorage;
    if (!store || store.getItem(LEGACY_DEMO_MODE_STORAGE_KEY) === null) return false;
    store.removeItem(LEGACY_DEMO_MODE_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function isDemoTenantId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith(DEMO_TENANT_ID_PREFIX);
}

export function isDemoClientId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith(DEMO_CLIENT_ID_PREFIX);
}

/**
 * Storage for tenant and client selections. In demo mode the selection lives in
 * sessionStorage so demo IDs never reach the shared localStorage that real-mode
 * tabs read; otherwise localStorage.
 */
export function preferenceStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    if (isDemoSessionActive()) {
      return window.sessionStorage ?? null;
    }
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}
