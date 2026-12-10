# Handoff — M365-Assess Portal & Assessment Engine

_Last updated: 2026-12-10 (Merged on `main`: PRs **#83–#93**, **#96** [rolled up #94/#95/#96], **#97**, **#98**, **#99**, **#100**; Open PR: Antigravity Phase 11 `feat/phase-11-production-readiness`)._

## Recently Merged on `main` (2026-12-09 – 2026-12-10)

- **PR #92 (Claude Track C):** First-party read-only Go posture collector agent (`agent/**`, `docs/adr/ADR-0020-portal-agent.md`, `.github/workflows/agent-ci.yml`).
- **PR #93 (Antigravity Phase 6 / EPIC-044, migration `0146`):** Intune CIS & STIG Baseline Console, package registry, staged ring rollouts, expiring exceptions, and `WIN-*` rollup.
- **PR #96 (Antigravity Phase 7A/7B + Hardening, migrations `0147`–`0148`):** Live NinjaOne / ConnectWise Automate / Auvik HTTP adapters, gated RMM script allow-list & dispatch UI (`/devices/all`), `POST /v1/agent/evidence`, signed `pilot → all` agent release channels (`/devices/agents`), daily evidence freshness & policy review overdue alert timers, and multi-host abort-aware worker pool.
- **PR #97 (Claude Track D):** `Import-IntuneBaselinePackage.ps1`, `Compare-IntuneBaselineDrift.ps1`, `IntuneBaselineHelper.ps1`, synthetic fixtures, and Pester tests.
- **PR #98 (Claude ADR-0021):** `docs/adr/0021-remote-control-via-embedded-meshcentral.md` (embed MeshCentral for remote control with RustDesk fallback; keep posture agent read-only).
- **PR #99 (Antigravity Phase 6B / EPIC-044, migration `0149`):** Live Intune baseline Graph workers (`deploy-intune-baseline.ps1`, `sync-intune-baseline-drift.ps1`), Track D drift sync + per-device status readback (`POST /v1/tenants/:tenantId/intune-baselines/drift/sync`), pre-deploy conflict preview (`POST .../preview`), and native `baseline:<packageId>:<policyKey>` refs in `/v1/tenants/:tenantId/intune/compare`.
- **PR #100 (Antigravity Phase 10 / EPIC-048):** Cross-Client Coverage Gap Dashboard (`GET /v1/frameworks/coverage-gaps`, `/frameworks/coverage-gaps` wired into `AppNav.tsx` and `/frameworks/fleet`) breaking down Manual vs. Automated coverage by surface, OS (with Linux server spotlight), telemetry source mix, client heatmap, and top manual checks.

## Open / Ready PR

- **Phase 11 (`feat/phase-11-production-readiness` → `main`, migration `0150`):**
  - 6-year Evidence Locker retention policy (`0150_evidence_retention_policy.sql`, default `2190` days, configurable 365–3,650 days, `underRetentionHold` & `retentionExpiresAt` on Evidence Locker views).
  - Portal Self-Backup & Verified Restore (`portal/bff/src/backup/portal-snapshot.ts`, global-admin `/v1/admin/portal-snapshots` routes, and offline DR CLI `portal/scripts/portal-backup.mjs`) packing WAL-safe SQLite (`VACUUM INTO`) + Evidence Locker blobs with SHA-256 verification while strictly excluding OS keystore secrets.
  - Security audit pass & automated regression suite (`portal/bff/src/security-audit.test.ts`): hardened RMM script dispatch parameter safety & tenant-to-connection binding, verified credential isolation, cross-tenant scoping, and Evidence Locker immutability/tamper detection.
  - Production deployment, DR & M365 Business Premium client onboarding runbook (`docs/portal/PRODUCTION-READINESS-RUNBOOK.md`).

---

## Claude — Next Parallel Tracks (Zero Conflict with `portal/**`)

> **Clear ownership rule:** Claude owns non-portal directories (`agent/**`, `src/M365-Assess/**`, `tests/**`, `docs/adr/**`, `.github/workflows/agent-ci.yml`). Do **not** touch `portal/**`, `MASTER_PLAN.md`, or `HANDOFF.md`.

### Track E (Recommended Next After Track D PR Opens) — Agent Evidence Upload, Signed Release Verifier & Extended Controls (`agent/**`)
- **Worktree / branch:** Fresh worktree off `origin/main` (after PR #92 merges, or stacked on `feat/phase-7b-portal-agent-collector`), branch `feat/phase-7b-agent-evidence-and-checks`.
- **Exclusive ownership:** `agent/**`, `docs/adr/ADR-0020-portal-agent.md`, `.github/workflows/agent-ci.yml`.
- **Deliverables:**
  1. **On-device Evidence Upload (`POST /v1/agent/evidence`):** Add optional `--upload-evidence` / check-in evidence upload speaking the exact Portal wire contract below (SHA-256 calculated locally, read-only posture extracts such as BitLocker volume status JSON, Defender status JSON, Windows Firewall profile state, or redacted `sshd -T` effective settings — zero secrets/private keys ever read or uploaded).
  2. **Signed Release Manifest Check (`GET /v1/agent-releases` / local verifier):** Add a read-only release-check command (`m365-assess-agent update --check`) that verifies `https://` URL, 64-hex SHA-256 digest, and detached signature before reporting available update status (strictly verifying signatures; never executing unsigned binaries).
  3. **Extended `manual-controls.json` Coverage (read-only):** Add read-only probes for remaining high-value endpoint/server checks (`WIN-USB-001` removable storage policy, `SVR-BACKUP-001` Windows Server Backup / VSS recency, `LNX-SERVICES-001` listening ports / unnecessary services, and optional macOS `MAC-DISK-001` FileVault / `MAC-FW-001` Application Firewall probes where feasible).

### Track F (Parallel Option) — Phase 8 Read-Only Vendor Collectors (`src/M365-Assess/Network/**` or `agent/` collector role, EPIC-047)
- **Worktree / branch:** Fresh worktree off `origin/main`, branch `feat/phase-8-vendor-collectors`.
- **Exclusive ownership:** `src/M365-Assess/Network/**` (or `agent/internal/collector/**`), `tests/Network/**`, `src/M365-Assess/M365-Assess.psd1` `FileList`.
- **Deliverables:**
  - Strictly **read-only** API/local collectors for high-value MSP infrastructure that emits standard `Device` + `DeviceFact` JSON compatible with `POST /v1/agent/checkin` or `POST /v1/tenants/:tenantId/fleet-devices`:
    - **Hyper-V Host (`HYP-*`):** read-only host OS patch recency, Secure Boot/vTPM VM state, and BitLocker status (`HYP-PATCH-001`, `HYP-HARDEN-001`).
    - **UniFi Network Controller (`WIFI-*`, `NET-*`):** read-only AP/switch firmware versions, WPA2/WPA3-Enterprise SSID encryption check (`WIFI-CORP-001`), guest VLAN isolation (`WIFI-GUEST-001`).
    - **SonicWall / FortiGate (read-only API/config parser):** admin MFA/WAN management check (`NET-WANMGMT-001`), FIPS mode check (`NET-FIPS-001`), firmware version extraction (`NET-FW-PATCH-001`).

### Track G (Quick Quality Wins) — Phase 1 Hygiene Tickets (`T-0906`, `T-0907`, `T-0908`)
- **Worktree / branch:** Fresh worktree off `origin/main`, branch `chore/test-hygiene-and-lint`.
- **Exclusive ownership:** `tests/**`, `src/M365-Assess/Common/Invoke-DomainAction.ps1`, `.github/workflows/ci.yml`.
- **Deliverables:**
  - `T-0906`: Add `AfterAll { Remove-Item 'Function:\...' }` cleanup for global stub functions in Pester tests.
  - `T-0907`: Resolve pre-existing PSScriptAnalyzer findings in `Invoke-DomainAction.ps1` (`$Error` parameter / verb) and Linux test `ps` aliases.
  - `T-0908`: Gate/clean up the advisory macOS smoke job in `.github/workflows/ci.yml`.

---

## Antigravity — Next Session Queue (Strictly `portal/**`)

1. **Live Test-Tenant Dry Run & Phase 2 Closeout:** Walk the portal live against the test tenant (and Business Premium pilot client per `docs/portal/PRODUCTION-READINESS-RUNBOOK.md`), validate remaining environment-unblocked CIS & 15 Intune remediation scripts (`T-0976`), and close `fixed-unverified` tickets.
2. **Embedded MeshCentral Integration (ADR-0021):** Once MeshCentral hosting/auth details are finalized, wire the portal remote-control launch panel behind portal sign-in on `/devices/all` while keeping the posture agent read-only.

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
- **SQLite migrations:** Forward-only — always add a new numbered migration rather than editing an applied one (next migration is `0151_*` after Phase 11).
- **Git & privacy rules:** Never commit tenant names, domains, or UPNs; never bump module version without explicit user approval; never force-push `main` (always use a feature branch + PR).
