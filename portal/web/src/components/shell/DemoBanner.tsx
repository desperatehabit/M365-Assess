"use client";

// Persistent shell banner displayed across every portal route whenever system-wide
// demo mode is explicitly active (T-0892). Uses report theme tokens exclusively.
// T-1002: also says when the current page asked for data that has no demo fixture,
// so an empty or "not available" panel reads as expected rather than broken.

import React, { useEffect, useState, type CSSProperties, type ReactElement } from "react";
import { usePathname } from "next/navigation";
import { DEMO_UNAVAILABLE_EVENT } from "../../lib/demo-mode";
import { useDemoMode } from "./DemoProvider";

const bannerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  flexWrap: "wrap",
  padding: "10px 16px",
  marginTop: "12px",
  marginBottom: "12px",
  background: "var(--warn-soft)",
  border: "1px solid var(--warn)",
  borderRadius: "var(--radius, 8px)",
  color: "var(--warn-text)",
  fontSize: "13px",
  fontWeight: 600,
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
};

const messageWrapStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
};

const exitButtonStyle: CSSProperties = {
  padding: "5px 12px",
  background: "var(--surface)",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 6px)",
  fontSize: "12px",
  fontWeight: 600,
  cursor: "pointer",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
};

const noticeStyle: CSSProperties = {
  flexBasis: "100%",
  fontWeight: 500,
};

export function DemoBanner(): ReactElement | null {
  const { enabled, setEnabled } = useDemoMode();
  const pathname = usePathname() ?? "";
  const [mounted, setMounted] = useState(false);
  const [unavailable, setUnavailable] = useState<readonly string[]>([]);

  useEffect(() => {
    setMounted(true);
  }, []);

  // A new page starts with a clean list.
  useEffect(() => {
    setUnavailable([]);
  }, [pathname]);

  useEffect(() => {
    if (!enabled) return undefined;
    const onUnavailable = (event: Event): void => {
      const detail = (event as CustomEvent<{ path?: string }>).detail;
      const path = (detail?.path ?? "").split("?")[0] ?? "";
      if (!path) return;
      setUnavailable((prev) => (prev.includes(path) ? prev : [...prev, path]));
    };
    window.addEventListener(DEMO_UNAVAILABLE_EVENT, onUnavailable);
    return () => window.removeEventListener(DEMO_UNAVAILABLE_EVENT, onUnavailable);
  }, [enabled]);

  if (!mounted || !enabled) {
    return null;
  }

  return (
    <div style={bannerStyle} role="status" data-testid="demo-banner">
      <div style={messageWrapStyle}>
        <span aria-hidden="true">⚠</span>
        <span>Demo data active — Simulated tenant data is displayed; writes are not persisted.</span>
      </div>
      <button
        type="button"
        data-testid="exit-demo-mode-button"
        onClick={() => setEnabled(false)}
        style={exitButtonStyle}
      >
        Exit demo mode
      </button>
      {unavailable.length > 0 && (
        <div style={noticeStyle} data-testid="demo-unavailable-notice" title={unavailable.join("\n")}>
          Some data on this page is not available in demo mode ({unavailable.length}{" "}
          {unavailable.length === 1 ? "request" : "requests"} answered locally with no data). Nothing was sent to the
          portal API.
        </div>
      )}
    </div>
  );
}
