// Client selection persistence helpers (mirrors tenant-preference.ts).
// Keeps the active MSP Client ID in localStorage and notifies subscribers across components/tabs.
// In demo mode (T-1002) the ID lives in the tab's sessionStorage, so demo client IDs never
// reach localStorage.

import { isDemoClientId, preferenceStorage } from "./demo-session";

export const CURRENT_CLIENT_KEY = "m365_assess_current_client";
export const CLIENT_CHANGED_EVENT = "m365:client-changed";

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function store(): Storage {
  return preferenceStorage() ?? window.localStorage;
}

export function getCurrentClientId(): string | null {
  if (!isBrowser()) return null;
  try {
    const val = store().getItem(CURRENT_CLIENT_KEY);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setCurrentClientId(clientId: string | null): void {
  if (!isBrowser()) return;
  try {
    if (clientId && clientId.trim().length > 0) {
      store().setItem(CURRENT_CLIENT_KEY, clientId.trim());
    } else {
      store().removeItem(CURRENT_CLIENT_KEY);
    }
    window.dispatchEvent(
      new CustomEvent(CLIENT_CHANGED_EVENT, {
        detail: { clientId: clientId ? clientId.trim() : null },
      }),
    );
  } catch {
    // Ignore storage errors
  }
}

export function onClientChange(listener: (clientId: string | null) => void): () => void {
  if (!isBrowser()) return () => {};
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ clientId?: string | null }>).detail;
    listener(detail?.clientId ?? getCurrentClientId());
  };
  window.addEventListener(CLIENT_CHANGED_EVENT, handler);
  return () => window.removeEventListener(CLIENT_CHANGED_EVENT, handler);
}

/** Clears a demo client ID (cli_demo_*) from localStorage and sessionStorage (T-1002). */
export function purgeDemoClientPreference(): boolean {
  if (typeof window === "undefined") return false;
  let changed = false;
  for (const pick of [() => window.localStorage, () => window.sessionStorage]) {
    try {
      const storage = pick();
      const current = storage?.getItem(CURRENT_CLIENT_KEY) ?? null;
      if (storage && current !== null && isDemoClientId(current.trim())) {
        storage.removeItem(CURRENT_CLIENT_KEY);
        changed = true;
      }
    } catch {
      // Ignore storage errors
    }
  }
  if (changed) {
    window.dispatchEvent(new CustomEvent(CLIENT_CHANGED_EVENT, { detail: { clientId: null } }));
  }
  return changed;
}
