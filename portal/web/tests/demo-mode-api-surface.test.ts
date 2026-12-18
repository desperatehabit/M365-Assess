/** @vitest-environment jsdom */

// Demo mode API surface (T-1002, audit MOCK-06).
// Proves that, with the demo guard installed, no web API call reaches the network:
//   1. every `/v1` path literal in the web source, with every HTTP method, is answered
//      locally (fixture or "not available in demo mode");
//   2. every exported function in src/lib/*Api.ts, called with placeholder arguments,
//      goes through the guard and never reaches the real fetch.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DEMO_RESPONSE_HEADER,
  installDemoFetchInterceptor,
  uninstallDemoFetchInterceptor,
} from "../src/lib/demo-mode";

const SRC_DIR = join(process.cwd(), "src");
const PLACEHOLDER = "demo-tenant-sample-01";
// The guard itself mentions "/v1" only in prose.
const GUARD_FILES = new Set(["demo-mode.ts", "demo-session.ts"]);
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !GUARD_FILES.has(name)) {
      out.push(full);
    }
  }
  return out;
}

/** Every `/v1` path literal (string or template) in the web source, placeholders filled in. */
function collectApiPathLiterals(): Map<string, string> {
  const found = new Map<string, string>();
  const literal = /(["'`])(\/v1(?:[/?][^"'`\s]*)?)\1/g;
  const templateHead = /`(\/v1[^`]*)/g;
  for (const file of listSourceFiles(SRC_DIR)) {
    const code = readFileSync(file, "utf8");
    const where = relative(SRC_DIR, file).replace(/\\/g, "/");
    for (const regex of [literal, templateHead]) {
      regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(code)) !== null) {
        const raw = (match[2] ?? match[1] ?? "").split("`")[0] ?? "";
        const path = raw.replace(/\$\{[^}]*\}?/g, PLACEHOLDER).replace(/[)}\];,]+$/, "");
        if (path.startsWith("/v1") && !found.has(path)) found.set(path, where);
      }
    }
  }
  return found;
}

let networkFetch: ReturnType<typeof vi.fn>;
let guardSeen: string[];

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
}

beforeAll(() => {
  networkFetch = vi.fn(async () => new Response("{}", { status: 200 }));
  window.fetch = networkFetch as unknown as typeof fetch;
  globalThis.fetch = networkFetch as unknown as typeof fetch;
  installDemoFetchInterceptor();
  // Count what reaches the guard, so the test can show the calls were real.
  const guarded = globalThis.fetch;
  guardSeen = [];
  const counting = ((input: RequestInfo | URL, init?: RequestInit) => {
    guardSeen.push(urlOf(input));
    return guarded(input, init);
  }) as typeof fetch;
  window.fetch = counting;
  globalThis.fetch = counting;
});

afterAll(() => {
  uninstallDemoFetchInterceptor();
});

describe("Demo mode never reaches the network (T-1002)", () => {
  const literals = collectApiPathLiterals();

  it("finds the web API surface", () => {
    // Sanity check that the scan works (the 2026-12-17 audit counted 391 literals).
    expect(literals.size).toBeGreaterThan(300);
    for (const path of ["/v1/frameworks/fleet", "/v1/jobs", "/v1/remediation/plans", "/v1/integrations/rmm/connections"]) {
      expect([...literals.keys()].some((p) => p.startsWith(path)), path).toBe(true);
    }
  });

  it.each([
    "/v1/frameworks/fleet",
    "/v1/frameworks/coverage-gaps",
    "/v1/jobs",
    "/v1/remediation/plans",
    "/v1/integrations/rmm/connections",
    "/v1/agent-releases",
    "/v1/admin/remote-control/config",
    "/v1/policy-templates",
    "/v1/sharepoint/templates",
    "/v1/intune-baselines/packages",
    "/v1/network/firmware-references",
    "/v1/branding/assets",
    "/v1/onboarding/preflight",
    "/v1/audit",
    "/v1/tenants/demo-tenant-sample-01/fleet-devices",
    "/v1/tenants/demo-tenant-sample-01/evidence",
    "/v1/tenants/demo-tenant-sample-01/cis",
    "/v1/tenants/demo-tenant-sample-01/agents",
  ])("answers GET %s (named by the audit as a leak) locally", async (path) => {
    const res = await fetch(path);
    expect(res.headers.get(DEMO_RESPONSE_HEADER)).toBe("true");
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it("catches /v1 calls behind a base-URL prefix", async () => {
    for (const url of ["/api/v1/tenants", "http://127.0.0.1:8080/v1/jobs", "https://bff.example.invalid/x/v1/audit"]) {
      const res = await fetch(url);
      expect(res.headers.get(DEMO_RESPONSE_HEADER), url).toBe("true");
    }
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it("answers every /v1 path literal and every method locally", async () => {
    const leaks: string[] = [];
    for (const [path, file] of literals) {
      for (const method of METHODS) {
        const res = await fetch(path, { method });
        if (res.headers.get(DEMO_RESPONSE_HEADER) !== "true") leaks.push(`${method} ${path} (${file})`);
      }
    }
    expect(leaks).toEqual([]);
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it("keeps every exported *Api.ts function off the network", async () => {
    const modules = import.meta.glob("../src/lib/*Api.ts", { eager: true }) as Record<string, Record<string, unknown>>;
    const argPatterns: unknown[][] = [
      [PLACEHOLDER],
      [PLACEHOLDER, "demo-id-01"],
      [PLACEHOLDER, "demo-id-01", "demo-id-02"],
      [PLACEHOLDER, {}],
      [PLACEHOLDER, "demo-id-01", {}],
      [PLACEHOLDER, "demo-id-01", "demo-id-02", {}],
      [{}],
      [],
    ];
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let functions = 0;
    const reached = new Set<string>();
    for (const [file, mod] of Object.entries(modules)) {
      for (const [name, value] of Object.entries(mod)) {
        if (typeof value !== "function" || /^use[A-Z]/.test(name) || /^[A-Z]/.test(name)) continue;
        functions += 1;
        for (const args of argPatterns) {
          const before = guardSeen.length;
          try {
            const result = (value as (...a: unknown[]) => unknown)(...args);
            if (result && typeof (result as Promise<unknown>).then === "function") {
              await Promise.race([
                (result as Promise<unknown>).catch(() => undefined),
                new Promise((resolve) => setTimeout(resolve, 50)),
              ]);
            }
          } catch {
            // Placeholder arguments may be rejected before any request; that is fine.
          }
          if (guardSeen.length > before) reached.add(`${file}#${name}`);
        }
      }
    }
    errorSpy.mockRestore();
    expect(networkFetch).not.toHaveBeenCalled();
    expect(functions).toBeGreaterThan(100);
    // Most functions (299 of 345 when written) issue a request with placeholder arguments.
    expect(reached.size / functions).toBeGreaterThan(0.8);
  });
});
