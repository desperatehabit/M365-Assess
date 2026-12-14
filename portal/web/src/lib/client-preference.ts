// Client selection persistence helpers (mirrors tenant-preference.ts).
// Keeps the active MSP Client ID in localStorage and notifies subscribers across components/tabs.

export const CURRENT_CLIENT_KEY = "m365_assess_current_client";
export const CLIENT_CHANGED_EVENT = "m365:client-changed";

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

export function getCurrentClientId(): string | null {
  if (!isBrowser()) return null;
  try {
    const val = window.localStorage.getItem(CURRENT_CLIENT_KEY);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setCurrentClientId(clientId: string | null): void {
  if (!isBrowser()) return;
  try {
    if (clientId && clientId.trim().length > 0) {
      window.localStorage.setItem(CURRENT_CLIENT_KEY, clientId.trim());
    } else {
      window.localStorage.removeItem(CURRENT_CLIENT_KEY);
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
