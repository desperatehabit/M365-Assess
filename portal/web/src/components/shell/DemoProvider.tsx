"use client";

// System-wide demo mode React context (T-0892, T-1002).
//
// - Session-scoped: the flag lives in this tab's sessionStorage (lib/demo-session.ts).
//   It does not sync across tabs, and a legacy localStorage flag is removed on load.
// - Admin-only: turning it on needs an admin role from the real GET /v1/me, checked
//   when the toggle renders and again when the user confirms.
// - Confirmed: enabling always goes through a confirmation dialog. ?demo=1 only opens
//   that dialog; it does not switch demo mode on by itself.
// - Fail closed: the network guard is installed synchronously before child effects run
//   whenever demo mode is on or being requested, so no page reaches the BFF.
// - Cleared on sign-out (SIGN_OUT_EVENT, or /v1/me answering 401/403 or a different
//   user on reload); demo tenant and client IDs are purged from recents on exit.
// - Every switch reloads the page so no page keeps data from the other mode.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { DEMO_DASHBOARD_PAYLOAD } from "../../data/dashboard-demo";
import { purgeDemoClientPreference } from "../../lib/client-preference";
import {
  SIGN_OUT_EVENT,
  clearDemoQueryParam,
  fetchDemoCallerIdentity,
  hasDemoQueryParam,
  installDemoFetchInterceptor,
  isDemoFetchInterceptorInstalled,
  isDemoModeEnabled,
  readDemoSession,
  removeLegacyDemoModeFlag,
  shouldEndDemoSession,
  uninstallDemoFetchInterceptor,
  writeDemoModePreference,
  type DemoCallerCheck,
} from "../../lib/demo-mode";
import { purgeDemoTenantPreferences, setCurrentTenantId } from "../../lib/tenant-preference";
import { resetPermissionCache } from "../PermissionGate";

export interface DemoModeContextValue {
  readonly enabled: boolean;
  /** True when the signed-in user may turn demo mode on (admin role); null while unknown. */
  readonly canEnable: boolean | null;
  /** setEnabled(true) opens the confirmation dialog; setEnabled(false) exits demo mode. */
  readonly setEnabled: (enabled: boolean) => void;
  readonly toggle: () => void;
}

const DEFAULT_DEMO_MODE_CONTEXT: DemoModeContextValue = {
  enabled: false,
  canEnable: false,
  setEnabled: () => {},
  toggle: () => {},
};

const DemoModeContext = createContext<DemoModeContextValue>(DEFAULT_DEMO_MODE_CONTEXT);

export interface DemoProviderProps {
  readonly children: ReactNode;
  /** Reloads the page after a mode switch. Tests inject a stub. */
  readonly reload?: () => void;
  /** Reads the signed-in caller from the real BFF. Tests inject a stub. */
  readonly checkCaller?: () => Promise<DemoCallerCheck>;
}

type DialogState =
  | { readonly phase: "checking" }
  | { readonly phase: "confirm"; readonly userId: string | null }
  | { readonly phase: "denied"; readonly message: string };

function defaultReload(): void {
  if (typeof window !== "undefined") window.location.reload();
}

/** Removes demo tenant and client IDs from current, recent and favourite selections. */
export function purgeDemoPreferences(): void {
  purgeDemoTenantPreferences();
  purgeDemoClientPreference();
}

export function DemoProvider({
  children,
  reload = defaultReload,
  checkCaller = fetchDemoCallerIdentity,
}: DemoProviderProps): ReactElement {
  const requestedByQuery = useRef(false);

  const [enabled, setEnabledState] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    removeLegacyDemoModeFlag();
    const active = isDemoModeEnabled();
    requestedByQuery.current = !active && hasDemoQueryParam();
    if (active || requestedByQuery.current) {
      // Fail closed while demo mode is on or being requested.
      installDemoFetchInterceptor();
    }
    return active;
  });
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [canEnable, setCanEnable] = useState<boolean | null>(null);

  // Keep the guard aligned before child effects run.
  if (typeof window !== "undefined") {
    const shouldGuard = enabled || requestedByQuery.current;
    if (shouldGuard && !isDemoFetchInterceptorInstalled()) {
      installDemoFetchInterceptor();
    } else if (!shouldGuard && isDemoFetchInterceptorInstalled()) {
      uninstallDemoFetchInterceptor();
    }
  }

  const exitDemo = useCallback(
    (options: { readonly reloadPage: boolean }): void => {
      requestedByQuery.current = false;
      writeDemoModePreference(false);
      uninstallDemoFetchInterceptor();
      purgeDemoPreferences();
      clearDemoQueryParam();
      resetPermissionCache();
      setDialog(null);
      setEnabledState(false);
      if (options.reloadPage) reload();
    },
    [reload],
  );

  const openEnableDialog = useCallback((): void => {
    setDialog({ phase: "checking" });
    void checkCaller().then((check) => {
      if (check.status === "ok" && check.identity.isAdmin) {
        setCanEnable(true);
        setDialog({ phase: "confirm", userId: check.identity.id });
        return;
      }
      if (check.status === "ok") setCanEnable(false);
      setDialog({
        phase: "denied",
        message:
          check.status === "ok"
            ? "Only portal admins can turn on demo mode."
            : "Your role could not be confirmed, so demo mode stays off.",
      });
    });
  }, [checkCaller]);

  const confirmEnable = useCallback(
    (userId: string | null): void => {
      requestedByQuery.current = false;
      writeDemoModePreference(true, userId);
      installDemoFetchInterceptor();
      // Demo selections live in sessionStorage now; start on the first demo tenant.
      setCurrentTenantId(DEMO_DASHBOARD_PAYLOAD.tenantId);
      clearDemoQueryParam();
      resetPermissionCache();
      setDialog(null);
      setEnabledState(true);
      reload();
    },
    [reload],
  );

  const cancelDialog = useCallback((): void => {
    setDialog(null);
    if (requestedByQuery.current) {
      // ?demo=1 installed the guard while the dialog was open; return to live data.
      requestedByQuery.current = false;
      clearDemoQueryParam();
      uninstallDemoFetchInterceptor();
      reload();
    }
  }, [reload]);

  // Startup: validate a restored session, or handle a ?demo=1 request, or learn whether
  // this user may turn demo mode on.
  useEffect(() => {
    let active = true;
    if (enabled) {
      clearDemoQueryParam();
      void checkCaller().then((check) => {
        if (!active) return;
        if (shouldEndDemoSession(check, readDemoSession())) {
          exitDemo({ reloadPage: true });
        }
      });
    } else {
      purgeDemoPreferences();
      if (requestedByQuery.current) {
        openEnableDialog();
      } else {
        void checkCaller().then((check) => {
          if (active) setCanEnable(check.status === "ok" && check.identity.isAdmin);
        });
      }
    }
    return () => {
      active = false;
    };
    // Startup only: runs once per page load.
  }, []);

  useEffect(() => {
    const onSignOut = (): void => exitDemo({ reloadPage: false });
    window.addEventListener(SIGN_OUT_EVENT, onSignOut);
    return () => window.removeEventListener(SIGN_OUT_EVENT, onSignOut);
  }, [exitDemo]);

  const setEnabled = useCallback(
    (next: boolean): void => {
      if (next) {
        if (!enabled) openEnableDialog();
        return;
      }
      if (enabled || isDemoFetchInterceptorInstalled()) exitDemo({ reloadPage: true });
    },
    [enabled, exitDemo, openEnableDialog],
  );

  const toggle = useCallback((): void => {
    setEnabled(!enabled);
  }, [enabled, setEnabled]);

  const value = useMemo<DemoModeContextValue>(
    () => ({ enabled, canEnable, setEnabled, toggle }),
    [enabled, canEnable, setEnabled, toggle],
  );

  return (
    <DemoModeContext.Provider value={value}>
      {children}
      {dialog && (
        <DemoConfirmDialog
          state={dialog}
          onConfirm={(userId) => confirmEnable(userId)}
          onCancel={cancelDialog}
        />
      )}
    </DemoModeContext.Provider>
  );
}

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 1000,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: "var(--overlay-bg, var(--subtle))",
};

const dialogStyle: CSSProperties = {
  width: "min(460px, calc(100vw - 32px))",
  padding: "20px",
  background: "var(--surface)",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 8px)",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  fontSize: "13px",
  lineHeight: 1.5,
};

const buttonStyle: CSSProperties = {
  padding: "6px 14px",
  borderRadius: "var(--radius, 6px)",
  border: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--text)",
  fontSize: "12px",
  fontWeight: 600,
  cursor: "pointer",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
};

const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  background: "var(--warn-soft)",
  borderColor: "var(--warn)",
  color: "var(--warn-text)",
};

interface DemoConfirmDialogProps {
  readonly state: DialogState;
  readonly onConfirm: (userId: string | null) => void;
  readonly onCancel: () => void;
}

function DemoConfirmDialog({ state, onConfirm, onCancel }: DemoConfirmDialogProps): ReactElement {
  return (
    <div style={overlayStyle} data-testid="demo-confirm-overlay">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="demo-confirm-title"
        data-testid="demo-confirm-dialog"
        style={dialogStyle}
      >
        <h2 id="demo-confirm-title" style={{ margin: "0 0 8px", fontSize: "16px" }}>
          Turn on demo mode?
        </h2>
        {state.phase === "checking" && <p data-testid="demo-confirm-checking">Checking your role…</p>}
        {state.phase === "denied" && (
          <p data-testid="demo-confirm-denied" role="alert">
            {state.message}
          </p>
        )}
        {state.phase === "confirm" && (
          <div data-testid="demo-confirm-body">
            <p style={{ margin: "0 0 8px" }}>
              Every page in this browser tab will show simulated data. Pages without simulated data show
              &quot;not available in demo mode&quot;. No request reaches the portal API, and changes are not saved.
            </p>
            <p style={{ margin: 0 }}>
              Demo mode applies to this tab only and ends when you sign out, close the tab, or choose Exit demo mode.
            </p>
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "16px" }}>
          <button type="button" data-testid="demo-confirm-cancel" style={buttonStyle} onClick={onCancel}>
            {state.phase === "confirm" ? "Cancel" : "Close"}
          </button>
          {state.phase === "confirm" && (
            <button
              type="button"
              data-testid="demo-confirm-enable"
              style={primaryButtonStyle}
              onClick={() => onConfirm(state.userId)}
            >
              Turn on demo mode
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Reads the current demo mode state and controls.
 * Returns safe disabled defaults when rendered outside DemoProvider (e.g. isolated shell tests).
 */
export function useDemoMode(): DemoModeContextValue {
  return useContext(DemoModeContext);
}
