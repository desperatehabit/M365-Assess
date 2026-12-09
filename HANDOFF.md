# Handoff — M365-Assess Portal & Assessment Engine

_Last updated: 2026-12-09 (Merged on `main`: PRs **#83–#91**; Open & CI-green on GitHub: Claude Track C **PR #92**, Antigravity stacked portal train **PRs #93–#96**; in-flight local worktree: Claude Track D `feat/phase-6-intune-baseline-importer`)._

## Open PR Train (Ready to Merge — Zero Conflicts Between Tracks)

### Claude PRs (Non-Portal)
1. **PR #92** (`feat/phase-7b-portal-agent-collector` → `main`, **CI GREEN** — `Agent (ubuntu-latest)`, `Agent (windows-latest)`, `Docs Gates`, `CI`)
   - First-party read-only Go posture collector agent (`agent/**`, `docs/adr/ADR-0020-portal-agent.md`, `.github/workflows/agent-ci.yml`) covering all 13 `WIN-*` / `SVR-*` / `LNX-*` controls over `POST /v1/agent/enrol` & `POST /v1/agent/checkin`.
2. **Track D (In-Flight Worktree: `C:/Projects/M365-Assess-intune-baseline`, branch `feat/phase-6-intune-baseline-importer`)**
   - `src/M365-Assess/Intune/Import-IntuneBaselinePackage.ps1`, `Compare-IntuneBaselineDrift.ps1`, `IntuneBaselineHelper.ps1`, synthetic `.example` fixtures, and Pester tests. Ready to open PR once final polish finishes.

### Antigravity Stacked Portal PRs (Merge in Exact Order: #93 → #94 → #95 → #96)
1. **PR #93** (`feat/phase-6-intune-cis-baselines` → `main`, **CI GREEN** — `Portal (build, typecheck, test)` + `CI`)
   - **Phase 6 (`EPIC-044`, migration `0146`):** Baseline Package Registry (`@m365-assess/contracts/intune-baselines`, `SqliteIntuneBaselinesRepository`) accepting Track D normalized JSON packages (zero copyrighted CIS/STIG content committed), Staged Ring Deployments (`pilot → broad → all` + rollback), Time-Bound Expiring Exceptions, Baseline Drift Readback feeding `WIN-*` controls in EPIC-042 (`source: "intune"`), and `/intune/cis-baselines` UI wired into `AppNav.tsx`.
2. **PR #94** (`feat/phase-7a-rmm-live-adapters` → `feat/phase-6-intune-cis-baselines`)
   - **Phase 7A (`EPIC-045` / `EPIC-047`, migration `0147`):** Live HTTP clients behind `RmmVendorAdapter` / `NetworkSourceAdapter` for NinjaOne (OAuth2/bearer), ConnectWise Automate (REST v1), and Auvik (Basic Auth) fetching credentials via `CredentialStore` by `secretRef` (with recorded-fixture contract tests), plus Approved Script Allow-List & Gated Dispatch (`rmm_scripts` / `rmm_dispatches`, off by default per connection, separate `Endpoint.RmmScriptDispatch.ReadWrite` RBAC permission, Evidence Locker archival of output).
3. **PR #95** (`feat/phase-7b-agent-evidence-releases` → `feat/phase-7a-rmm-live-adapters`)
   - **Phase 7B (`EPIC-048`, migration `0148`):** `POST /v1/agent/evidence` (on-device artifact upload with SHA-256 verification straight into Evidence Locker), `GET/PUT /v1/agent-releases` (signed `pilot → all` release channel promotion on `/devices/agents`), and Track C wire-level E2E integration test (`agent-e2e.test.ts`) verifying `WIN-*` / `SVR-*` / `LNX-*` flip in `/frameworks/cis-controls-v8` from `manual` → `automated`.
4. **PR #96** (`feat/phase-hardening-freshness-scheduler` → `feat/phase-7b-agent-evidence-releases`)
   - **Hardening & UI Completion:** Daily `evidence-freshness` (`Invoke-EvidenceFreshnessScan`, EPIC-043) & `policy-review-overdue` (`Invoke-PolicyReviewScan`, EPIC-046) recurring background alert timers raising deduplicated EPIC-029 alerts; resolved single-warm-worker-host finding in `portal/bff/src/jobs/worker-pool.ts` (2 parallel warm hosts/tenant, isolated `report` lane, immediate queue cancellation on `AbortSignal`); Approved Script Allow-List & Gated Dispatch UI on `/devices/all`; `MASTER_PLAN.md` & `HANDOFF.md` updates.

> Note: GitHub CI runs `Portal (build, typecheck, test)` on PRs targeting `main`. After merging #93, retarget #94 → `main` (GitHub auto-retargets when the base branch is deleted on merge) so CI runs cleanly on each PR in sequence. After merging to `main`, rebuild `portal` and restart `node scripts/dev.mjs`.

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

1. **PR Train Closeout & CI Verification:** Once PRs #93–#96 (and Claude's PR #92 + Track D) merge to `main`, resolve any CI/rebase edge cases, rebuild `portal`, and refresh `HANDOFF.md`.
2. **Live Intune Baseline Worker Execution (`EPIC-044` Phase 6B):** Wire `/intune/cis-baselines` ring deploy / advance / rollback and live drift readback to actual Graph Intune Settings Catalog & Compliance policy workers (`portal/workers/` + Track D's `Compare-IntuneBaselineDrift.ps1`) plus pre-deploy conflict preview via `/v1/intune/compare`.
3. **Phase 10 Cross-Client Coverage Gap Dashboard (`portal/**`):** Build the fleet-wide Manual vs. Automated surface/OS coverage gap view so MSP operators can immediately see which clients/surfaces still rely on manual attestation vs. Intune/RMM/Agent/Auvik telemetry.
4. **Phase 11 Production Readiness & Security Hardening (`portal/**`):**
   - Security audit pass across RMM script dispatch, credential isolation, tenant scoping, and Evidence Locker artifact access/retention (6-year policy support).
   - Portal self-backup & restore workflow for SQLite DB + Evidence Locker blobs.
   - Operator deployment & Business Premium client onboarding runbook.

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
- **SQLite migrations:** Forward-only — always add a new numbered migration rather than editing an applied one (next migration is `0149_*` after PR #95).
- **Git & privacy rules:** Never commit tenant names, domains, or UPNs; never bump module version without explicit user approval; never force-push `main` (always use a feature branch + PR).
