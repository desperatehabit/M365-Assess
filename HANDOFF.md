# Handoff — M365-Assess Portal & Assessment Engine

_Last updated: 2026-12-14 (Merged on `main`: PRs **#83–#93**, **#96** [rolled up #94/#95/#96], **#97–#114**; Open PR: `feat/first-class-clients`)._

## Recently Merged on `main` (2026-12-09 – 2026-12-11)

- **PR #92 (Claude Track C):** First-party read-only Go posture collector agent (`agent/**`, `docs/adr/ADR-0020-portal-agent.md`, `.github/workflows/agent-ci.yml`).
- **PR #93 (Antigravity Phase 6 / EPIC-044, migration `0146`):** Intune CIS & STIG Baseline Console, package registry, staged ring rollouts, expiring exceptions, and `WIN-*` rollup.
- **PR #96 (Antigravity Phase 7A/7B + Hardening, migrations `0147`–`0148`):** Live NinjaOne / ConnectWise Automate / Auvik HTTP adapters, gated RMM script allow-list & dispatch UI (`/devices/all`), `POST /v1/agent/evidence`, signed `pilot → all` agent release channels (`/devices/agents`), daily evidence freshness & policy review overdue alert timers, and multi-host abort-aware worker pool.
- **PR #97 (Claude Track D):** `Import-IntuneBaselinePackage.ps1`, `Compare-IntuneBaselineDrift.ps1`, `IntuneBaselineHelper.ps1`, synthetic fixtures, and Pester tests.
- **PR #98 (Claude ADR-0021):** `docs/adr/0021-remote-control-via-embedded-meshcentral.md` (embed MeshCentral for remote control with RustDesk fallback; keep posture agent read-only).
- **PR #99 (Antigravity Phase 6B / EPIC-044, migration `0149`):** Live Intune baseline Graph workers (`deploy-intune-baseline.ps1`, `sync-intune-baseline-drift.ps1`), Track D drift sync + per-device status readback (`POST /v1/tenants/:tenantId/intune-baselines/drift/sync`), pre-deploy conflict preview (`POST .../preview`), and native `baseline:<packageId>:<policyKey>` refs in `/v1/tenants/:tenantId/intune/compare`.
- **PR #100 (Antigravity Phase 10 / EPIC-048):** Cross-Client Coverage Gap Dashboard (`GET /v1/frameworks/coverage-gaps`, `/frameworks/coverage-gaps` wired into `AppNav.tsx` and `/frameworks/fleet`) breaking down Manual vs. Automated coverage by surface, OS (with Linux server spotlight), telemetry source mix, client heatmap, and top manual checks.
- **PR #101 (Antigravity Phase 11, migration `0150`):** 6-year Evidence Locker retention policy (`2190` days default), WAL-safe SQLite + Evidence Locker self-backup & verified restore (`/v1/admin/portal-snapshots*` + `portal/scripts/portal-backup.mjs`), hardened RMM script dispatch & security audit suite (`security-audit.test.ts`), and `docs/portal/PRODUCTION-READINESS-RUNBOOK.md`.
- **PR #103 (Antigravity Decisions Update):** Recorded all 8 governance, compliance-model, and operational decisions from 2026-12-11 in `MASTER_PLAN.md` and closed Phase 3 (EPIC-042–048 formally Approved).
- **PR #104 (Antigravity Handoff Update):** Updated Claude's parallel next-track queue (Track F/H/I/G).
- **PR #105 (Antigravity Track 1, migration `0151`):** Compliance model decisions implemented end-to-end — distinct `inherited` control state (with provider & CRM reference, counted as satisfied in readiness rollups), full **NIST SP 800-171A 320-objective** CMMC L2 catalog/persistence/API/HTML+DOCX SSP export & `/ssp` UI, dual-source Intune + on-device agent/RMM corroboration (strictest-fails for regulated/CMMC clients), and operator-recorded policy approval with signed PDF/email Evidence Locker upload.
- **PR #106 (Antigravity Track 2, migration `0152`):** Embedded MeshCentral remote control & RustDesk fallback (ADR-0021 + 2026-12-11 defaults) — short-lived AES-256-GCM brokered login tokens, separate high-privilege RBAC (`Endpoint.RemoteControl.Connect`, `CIPP.Admin.RemoteControl`), per-client opt-in policy & unattended client-approval gate, tenant-scoped Intune/RMM MeshAgent deployment scripts, Evidence Locker recording archival, and `/devices/all` Remote Control panel.
- **PR #108 (Antigravity Track 3):** Private `portal/` repo split prep — centralized `M365_ASSESS_MODULE_ROOT` / `vendor/M365-Assess` resolver across DB, BFF & workers, `portal/scripts/prepare-private-split.mjs` (`--audit`/`--stage`), and `docs/portal/PRIVATE-REPO-SPLIT-GUIDE.md`.
- **PR #109 (Antigravity Dry-Run Bugfix):** Fixed HTTP raw byte streaming (`raw:` + `contentType:`) on Evidence Locker, Policy, POA&M, and Portal Snapshot download routes, suppressed `Disconnect-MgGraph` stdout pollution in `Test-TenantConnection.ps1`, and forwarded `tenant.initialDomain` so live `Graph` + `ExchangeOnline` + `Purview` connection tests all pass.
- **PR #102 (Claude Track E):** Phase 7B Go posture agent evidence upload (`POST /v1/agent/evidence`), signed release check (`update --check`), and 3 new checks (`WIN-USB-001`, `SVR-BACKUP-001`, `LNX-SERVICES-001`).
- **PR #107 (Claude Track F):** Phase 8 read-only Hyper-V, UniFi, and SonicWall/FortiGate posture collectors (`src/M365-Assess/Network/**`) + `Send-NetworkPostureReport.ps1` + synthetic fixtures and Pester suites.
- **PR #110 (Claude Track G — T-0906):** Global stub cleanup in worker tests + `tests/Smoke/Test-Stub-Cleanup.Tests.ps1` guard.
- **PR #111 (Antigravity Phase 8 Portal Integration):** Wired PR #107's Hyper-V, UniFi & SonicWall/FortiGate collectors into `/devices/network` (`POST /v1/tenants/:tenantId/network/import-report`, `POST /v1/tenants/:tenantId/network/parse-firewall-config` + `portal/workers/parse-firewall-config.ps1`, Evidence Locker archival, and **Collectors & Import** UI tab).
- **PR #112 (Claude + Antigravity Track I — ADR-0021):** Self-hosted MeshCentral Docker Compose stack (`deploy/meshcentral/**`), digest-pinned hardened container, `New-MeshCentralSecret.ps1` / `New-MeshCentralConfig.ps1`, `Export-MeshSessionRecording.ps1` Evidence Locker export hook, Intune Win32 & RMM MeshAgent scripts, ADR-0021 operational defaults addendum, and 359 Pester tests.
- **PR #113 (Claude + Antigravity Track H — Check Set `1.2.0` / Agent `0.3.0`):** Expanded Go posture agent from 16 to **19 checks** — added `WIN-DNS-001` (DNS filtering + SmartScreen/Safe Browsing), `SVR-STIG-001` (Windows Server STIG sample), `MAC-BASE-001` (`macos.go` + `host_darwin.go` FileVault/Firewall/Gatekeeper/MDM), and deepened `WIN-ADMIN-001` (LAPS), `SVR-HARDEN-001` (SMB signing + RDP NLA), `LNX-SSH-001` (weak ciphers/MACs/KEX), and `LNX-AUDIT-001` (sudoers + log forwarding).

## Active / Open PRs

- **`feat/first-class-clients` (Antigravity, migration `0153`):** First-class MSP Clients (`1 Client → 0..N M365 Tenants`), client profile & sites hub (`/clients`, `/clients/new`, `/clients/[id]`), per-framework M365 tenant/CUI-enclave scoping with strictest-fails multi-tenant rollup, optional enclave/site tags on agents/devices/RMM maps, and Client-first top bar with Tenant/Enclave sub-selector.

---

## Claude — Next Parallel Tracks (Zero Conflict with `portal/**`)

> **Clear ownership rule:** Claude owns non-portal directories (`agent/**`, `src/M365-Assess/**`, `tests/**`, `docs/adr/**`, `deploy/**`, `.github/workflows/agent-ci.yml`). Do **not** touch `portal/**`, `MASTER_PLAN.md`, or `HANDOFF.md`.
> **What just landed while Claude was paused:** Antigravity finished, fixed tests/CI, rebased, and merged **Track I (PR #112)** and **Track H (PR #113)** from your existing `M365-Assess-meshcentral` and `M365-Assess-agent-cis-stig` worktrees (both are now merged into `origin/main` — you can safely remove those two worktrees after pulling `main`).

### Track G2 (Recommended Next — Remaining Phase 1 Hygiene Tickets `T-0907`, `T-0908`)
- **Worktree / branch:** Fresh worktree off `origin/main`, branch `chore/lint-and-macos-smoke`.
- **Exclusive ownership:** `tests/**`, `src/M365-Assess/Common/Invoke-DomainAction.ps1`, `.github/workflows/ci.yml`.
- **Deliverables:**
  - `T-0907`: Resolve pre-existing PSScriptAnalyzer findings in `Invoke-DomainAction.ps1` (`$Error` parameter / verb) and Linux test `ps` aliases.
  - `T-0908`: Gate/clean up the advisory macOS smoke job in `.github/workflows/ci.yml`.

### Track J (Optional — Agent Release Build & Cross-Platform Artifact Packaging, `agent/**`)
- **Worktree / branch:** Fresh worktree off `origin/main`, branch `feat/agent-release-packaging`.
- **Exclusive ownership:** `agent/**`, `.github/workflows/agent-ci.yml`.
- **Deliverables:**
  - Add a tagged/manual release workflow or packaging script for `m365-assess-agent` `v0.3.0` producing reproducible `windows/amd64`, `linux/amd64`, `linux/arm64`, and `darwin/arm64` binaries with SHA-256 checksums and Ed25519 manifest template matching `PUT /v1/agent-releases`.

---

## Antigravity — Active & Next Queue (Strictly `portal/**`)

1. **[DONE — PRs #105, #106, #108, #109, #111, #112, #113]** All core `MASTER_PLAN.md` tracks (Compliance Model / 320 800-171A objectives / `inherited`, MeshCentral/RustDesk Remote Control + self-hosted stack, Phase 8 network/hypervisor collectors + portal UI/worker, Agent check set `1.2.0`, Private Repo Split Prep & staging dry run, and live test-tenant end-to-end dry run).
2. **[NEXT — Production Go-Live]** Execute the private `portal/` repository cutover per `docs/portal/PRIVATE-REPO-SPLIT-GUIDE.md` and walk the first production M365 Business Premium client through `docs/portal/PRODUCTION-READINESS-RUNBOOK.md` §4 (final Phase 11 exit box in `MASTER_PLAN.md`).

---

## Shared Wire Protocols (Pinned)

### Portal Agent API (Antigravity ↔ Claude Track C & Track E)
- **`POST /v1/agent/enrol`** (no operator session; authenticated by one-time/limited `enrolmentToken`): returns `{ agentId, deviceId, tenantId, agentSecret, role, checkInIntervalSeconds, checkSetVersion }`.
- **`POST /v1/agent/checkin`** (Header: `X-Agent-Token: agsec_...`): submits `facts[]` and `findings[]`; returns `{ agentId, deviceId, tenantId, role, checkInIntervalSeconds, acceptedFacts, acceptedFindings, serverTime }`.
- **`POST /v1/agent/evidence`** (Header: `X-Agent-Token: agsec_...`):
  ```json
  // Request
  {
    "agentId": "uuid",
    "filename": "sshd-posture.json",
    "title": "Linux SSHD Effective Configuration",
    "description": "Read-only sshd posture extract",
    "mediaType": "application/json",
    "contentText": "{\"permitRootLogin\":\"no\"}",   // OR "contentBase64": "..." (max 10 MB)
    "expectedSha256": "<64-char lowercase hex>",    // optional integrity check (400 on mismatch)
    "checkIds": ["LNX-SSH-001"]
  }
  // Response 201
  {
    "uploadId": "agev_...",
    "artifactId": "ev_...",
    "tenantId": "tenant-id",
    "deviceId": "device-id",
    "filename": "sshd-posture.json",
    "sha256": "<64-char hex>",
    "sizeBytes": 24,
    "checkIds": ["LNX-SSH-001"],
    "uploadedAt": "2026-12-09T20:00:00.000Z"
  }
  ```
- **`GET /v1/agent-releases`** / **`PUT /v1/agent-releases`** (operator RBAC `Endpoint.Agents.Read` / `ReadWrite`):
  - Channels: `"pilot"` and `"all"`. Every platform artifact requires `https://` `url`, 64-hex `sha256`, and non-empty `signature`. Promote via `{ "promoteFrom": "pilot", "channel": "all" }`.

### Intune Baseline Package & Drift Schema (Antigravity ↔ Claude Track D)
- **`schemaVersion`: `"1.0.0"`**, `sourceKind`: `"cis-intune-build-kit" | "microsoft-security-baseline" | "disa-stig" | "custom"`, `benchmarkVersion`, `level`, `sha256`, `importedAt`, `policies[]` (`policyKey`, `name`, `description`, `platform`, `policyType`, `format`, `technologies`, `policyJson`, `settings[]`, `settingCount`, `contentHash`, `provenance`).
- **Drift report:** `comparedAt`, `baseline`, `matchBy`, `summary` (`aligned`, `drifted`, `missing`, `extra`, `policiesCompared`, `policiesMissing`, `livePoliciesUnmatched`, `identical`), `policies[]`, `findings[]`, `controlFindings[]` (`source: "intune"`).

---

## Verification Commands

```powershell
cd portal
npm run build --workspace @m365-assess/contracts
npm run build --workspace @m365-assess/db
npm run build --workspace @m365-assess/bff
npm run typecheck
npm test --workspace @m365-assess/db
npm test --workspace @m365-assess/bff
npm test --workspace @m365-assess/web
```

Targeted Pester (always use `pwsh`, never `powershell.exe`):
```powershell
pwsh -NoProfile -Command "Invoke-Pester -Path './tests/Common/IfAssignmentUnroll.Tests.ps1' -Output Detailed"
```

PSScriptAnalyzer lint (always include `-Settings './PSScriptAnalyzerSettings.psd1'`):
```powershell
pwsh -NoProfile -Command "Invoke-ScriptAnalyzer -Path './src/M365-Assess' -Recurse -Settings './PSScriptAnalyzerSettings.psd1' -Severity Warning"
```

---

## Environment Caveats

- **OpenAPI contract drift:** `portal/contracts/openapi/portal.v1.yaml` is enforced by `portal/bff/src/routes/openapi.test.ts`. Whenever routes change in `portal/bff/src/routes/openapi.ts`, rebuild `@m365-assess/bff` and regenerate `portal.v1.yaml` via `await renderOpenApiYaml()` from `portal/bff/dist/routes/openapi.js`. OpenAPI fragment path keys omit the `/v1` prefix.
- **Workspace builds:** After editing `portal/contracts/src` or `portal/db/src`, rebuild those workspaces so `@m365-assess/bff` and `@m365-assess/web` typecheck against updated declarations.
- **BFF guard test:** `portal/bff/src/guard.test.ts` bans collector constructs (`securityconfighelper`, `Initialize-SecurityConfig`, `Add-Setting`, raw PowerShell cmdlet calls) inside `portal/bff/src`.
- **T-0950 if-assignment unroll guard:** `tests/Common/IfAssignmentUnroll.Tests.ps1` fails CI if module PowerShell code assigns `$x = if (...) { @(...) }` and later counts/indexes `$x`; always wrap the whole statement as `$x = @(if (...) { ... })`.
- **Web Vitest / BFF load flakes:** `Settings.test.tsx` (Web) and `branding.test.ts` (BFF) can occasionally flake under heavy parallel load; rerun the single file before treating as a regression.
- **SQLite migrations:** Forward-only — always add a new numbered migration rather than editing an applied one (next migration is `0154_*` after `0153_clients.sql`).
- **Git & privacy rules:** Never commit tenant names, domains, or UPNs; never bump module version without explicit user approval; never force-push `main` (always use a feature branch + PR).
