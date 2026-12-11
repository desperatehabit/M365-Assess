# Handoff — M365-Assess Portal & Assessment Engine

_Last updated: 2026-12-11 (Merged on `main`: PRs **#83–#93**, **#96** [rolled up #94/#95/#96], **#97–#101**, **#103–#106**; Open on GitHub: Claude Track E **PR #102** [CI green, ready to merge], Antigravity Track 3 `feat/private-portal-repo-split-prep`)._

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

## Open PRs

- **PR #102 (Claude Track E, `feat/phase-7b-agent-evidence-and-checks` → `main`):** On-device agent evidence upload (`POST /v1/agent/evidence`), signed release check (`update --check`), and 3 new checks (`WIN-USB-001`, `SVR-BACKUP-001`, `LNX-SERVICES-001`). **All CI checks green — ready to merge.**
- **Track 3 (`feat/private-portal-repo-split-prep` → `main`):** Private `portal/` repository split preparation — centralized `M365_ASSESS_MODULE_ROOT` / `vendor/M365-Assess` resolver across DB, BFF & PowerShell workers, `portal/scripts/prepare-private-split.mjs` (`--audit` / `--stage`), and `docs/portal/PRIVATE-REPO-SPLIT-GUIDE.md`.

---

## Claude — Next Parallel Tracks (Zero Conflict with `portal/**`)

> **Clear ownership rule:** Claude owns non-portal directories (`agent/**`, `src/M365-Assess/**`, `tests/**`, `docs/adr/**`, `deploy/**`, `.github/workflows/agent-ci.yml`). Do **not** touch `portal/**`, `MASTER_PLAN.md`, or `HANDOFF.md`.
> **What Antigravity just shipped:** **Track 1 (PR #105, migration `0151`)**, **Track 2 (PR #106, migration `0152`)**, and **Track 3 (`feat/private-portal-repo-split-prep`)** — all strictly in `portal/**` and `docs/portal/**`.

### Track F (Recommended Next — Directly Implements 2026-12-11 Hybrid Decision) — Phase 8 Read-Only Network & Hypervisor Collectors (`src/M365-Assess/Network/**`, EPIC-047)
- **Worktree / branch:** Fresh worktree off `origin/main`, branch `feat/phase-8-vendor-collectors`.
- **Exclusive ownership:** `src/M365-Assess/Network/**`, `tests/Network/**`, `src/M365-Assess/M365-Assess.psd1` (`FileList` entries only — do not bump module version).
- **Context:** On 2026-12-11 we locked in the **Hybrid** collector model: network & hypervisor API collectors live in the PowerShell module / collector role, while on-box Windows/Linux CIS & STIG checks live in the read-only Go posture agent.
- **Deliverables:**
  - Strictly **read-only** collectors emitting normalized `Device` + `DeviceFact` + `ControlFinding` JSON compatible with the portal fleet ingestion contract (`POST /v1/tenants/:tenantId/fleet-devices` and `POST /v1/agent/checkin` facts/findings shapes), with deterministic synthetic fixtures and full Pester test coverage (`pwsh`, 0 PSScriptAnalyzer warnings, T-0950 compliant):
    1. **Hyper-V Host Collector (`Get-HyperVPosture.ps1` / `HYP-*`):** read-only host OS patch recency, Secure Boot / vTPM VM state, and BitLocker status (`HYP-PATCH-001`, `HYP-HARDEN-001`).
    2. **UniFi Network Controller Collector (`Get-UniFiPosture.ps1` / `WIFI-*`, `NET-*`):** read-only REST API client (read-only API key / local read-only account) checking AP/switch firmware versions, WPA2/WPA3-Enterprise SSID encryption (`WIFI-CORP-001`), and guest VLAN isolation (`WIFI-GUEST-001`).
    3. **SonicWall / FortiGate Collector (`Get-FirewallPosture.ps1` / `NET-*`):** read-only REST API + offline config-export parser checking WAN management / admin MFA (`NET-WANMGMT-001`), FIPS mode (`NET-FIPS-001`), and firmware currency (`NET-FW-PATCH-001`).
  - Shared normalizer helper (`src/M365-Assess/Network/NetworkPostureHelper.ps1`) mapping vendor outputs into standard `{ schemaVersion: "1.0.0", collectorKind, collectedAt, devices[], facts[], findings[] }` records without ever logging or persisting API keys, credentials, or client PII.

### Track H (Alternative Parallel Option — Hybrid Go Agent Expansion) — Deeper Read-Only Windows/Linux CIS & STIG On-Box Checks (`agent/**`, EPIC-048)
- **Worktree / branch:** Fresh worktree off `origin/main` (after PR #102 merges, or stacked on `feat/phase-7b-agent-evidence-and-checks`), branch `feat/phase-10-agent-cis-stig-checks`.
- **Exclusive ownership:** `agent/**`, `.github/workflows/agent-ci.yml`.
- **Deliverables:**
  - Expand the read-only Go posture agent with high-value Windows & Linux CIS/STIG on-box checks (and optional macOS FileVault `MAC-DISK-001` / Application Firewall `MAC-FW-001` probes) emitting findings keyed to `manual-controls.json` check IDs, with unit tests for all parsers on both `ubuntu-latest` and `windows-latest`.

### Track I (Alternative Parallel Option — Unblocks Antigravity Track 2) — Self-Hosted MeshCentral Deployment Stack & MeshAgent Intune/RMM Packaging (`deploy/meshcentral/**`, ADR-0021)
- **Worktree / branch:** Fresh worktree off `origin/main`, branch `feat/meshcentral-selfhost-packaging`.
- **Exclusive ownership:** `deploy/meshcentral/**`, `docs/adr/0021-remote-control-via-embedded-meshcentral.md` (add operational defaults addendum).
- **Deliverables:**
  - Production-hardened self-hosted MeshCentral `docker-compose.yml` + pinned `config.json.template` implementing the 2026-12-11 operational defaults: TLS reverse-proxy ready, portal SSO/login-token handoff enabled, attended + per-client opt-in unattended device-group model, session recording enabled with export hook path for Evidence Locker archiving, and zero hardcoded secrets.
  - Intune Win32 / PowerShell detection & install scripts (`deploy/meshcentral/intune/`) and RMM deployment script templates for silent MeshAgent rollout scoped per client device group.

### Track G (Quick Quality Wins) — Phase 1 Hygiene Tickets (`T-0906`, `T-0907`, `T-0908`)
- **Worktree / branch:** Fresh worktree off `origin/main`, branch `chore/test-hygiene-and-lint`.
- **Exclusive ownership:** `tests/**`, `src/M365-Assess/Common/Invoke-DomainAction.ps1`, `.github/workflows/ci.yml`.
- **Deliverables:**
  - `T-0906`: Add `AfterAll { Remove-Item 'Function:\...' }` cleanup for global stub functions in Pester tests.
  - `T-0907`: Resolve pre-existing PSScriptAnalyzer findings in `Invoke-DomainAction.ps1` (`$Error` parameter / verb) and Linux test `ps` aliases.
  - `T-0908`: Gate/clean up the advisory macOS smoke job in `.github/workflows/ci.yml`.

---

## Antigravity — Active & Next Queue (Strictly `portal/**`)

1. **[DONE — PR #105, migration `0151`] Compliance Model Decisions Implementation:** distinct `inherited` state + provider/CRM, all 320 NIST SP 800-171A objectives on `/ssp` & HTML/DOCX exports, dual-source Intune + agent/RMM corroboration, and operator-recorded policy approval.
2. **[DONE — PR #106, migration `0152`] Embedded MeshCentral & RustDesk Remote Control Integration (ADR-0021):** brokered AES-256-GCM login tokens, separate RBAC, per-client opt-in & unattended approval, Intune/RMM MeshAgent scripts, Evidence Locker recording archive, and `/devices/all` Remote Control panel.
3. **[READY FOR MERGE — Track 3] Private `portal/` Repo Split Prep:** centralized `M365_ASSESS_MODULE_ROOT` / `vendor/M365-Assess` resolver, `portal/scripts/prepare-private-split.mjs`, and `docs/portal/PRIVATE-REPO-SPLIT-GUIDE.md`.
4. **[NEXT] Live Test-Tenant & Business Premium Pilot Client Dry Run:** Walk the live portal end-to-end against the test tenant / first real client per `docs/portal/PRODUCTION-READINESS-RUNBOOK.md` (enrol, assess, collect evidence, remediate, produce assessor package) and execute the private repo split when ready.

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
- **SQLite migrations:** Forward-only — always add a new numbered migration rather than editing an applied one (next migration is `0153_*` after PR #106).
- **Git & privacy rules:** Never commit tenant names, domains, or UPNs; never bump module version without explicit user approval; never force-push `main` (always use a feature branch + PR).
