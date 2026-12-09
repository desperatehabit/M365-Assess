# Handoff — M365-Assess Portal & Assessment Engine

_Last updated: 2026-12-09 (Open PR train: **#83** Phase 4A Environment Profile + Multi-Surface Controls + CIS v8/Frameworks Hub, **#84** Phase 4B Enrolment + Fleet Compliance Matrix, **#85** Phase 5 Immutable Evidence Locker, **#86** Phase 4A Intune Quick Wins, **#87** Phase 9 Policies Lifecycle + POA&M Console; active build: Phases 6/7/8 Shared Device, RMM, Network & Agent Foundation)._

## Active PR Train (Ready for Review / Merge)

Merge order (zero conflicts between the portal train and the PowerShell Intune PR):
1. **PR #83** (`feat/phase-4a-environment-profile-and-frameworks` → `main`, **all CI checks green**)
   - Per-client **Environment Profile** (`0139_tenant_environment_profile.sql`, `@m365-assess/contracts/environment-profile`, `GET/PUT /v1/tenants/:tenantId/environment-profile`, Tenant Detail `Environment Profile` tab, reusable `EnvironmentProfileChip`).
   - **40-control multi-surface manual catalog** (`src/M365-Assess/controls/manual-controls.json`, added to `M365-Assess.psd1` `FileList`) covering Windows/macOS endpoints (`WIN-*`, `MAC-*`), Windows & Linux servers (`SVR-*`, `LNX-*`), VMware & Hyper-V hypervisors (`HYP-*`), firewalls/switches (`NET-*` incl. SonicWall FIPS), wireless (`WIFI-*`), and governance docs (`DOC-*`), mapped to **CIS Controls v8 (IG1/IG2/IG3)** and cross-mapped to CMMC 2.0, HIPAA, PCI DSS, NIST 800-53/CSF, SOC 2, ISO 27001/27002, Essential Eight, and DISA STIG — with applicability rules, verification steps, evidence prompts, and vendor playbooks.
   - **Unified rollup engine & API** (`0140_framework_control_decisions.sql`, `@m365-assess/contracts/frameworks`, `portal/bff/src/domain/frameworks/`, `/v1/tenants/:tenantId/frameworks*`), **CIS Controls v8 (IG1/IG2)** worksheet, and `/frameworks` Hub across all 15 shipped frameworks.
2. **PR #84** (`feat/phase-4b-enrolment-and-fleet`, stacked on #83)
   - Per-client **framework enrolment** (`0141_tenant_framework_enrolments.sql`, `GET/PUT/DELETE /v1/tenants/:tenantId/frameworks/enrolments*`, Enrol/Unenrol + target profile on `/frameworks`).
   - Cross-client **Fleet Compliance Matrix** (`GET /v1/frameworks/fleet` + `/frameworks/fleet` UI, caller-scoped, vendor stack summary, MSP Core vs All 15 toggle).
3. **PR #85** (`feat/phase-5-evidence-locker`, stacked on #84)
   - **Immutable Evidence Locker (`EPIC-043`, Phase 5):** `0142_evidence_locker.sql`, write-once `SqliteEvidenceRepository`, content-addressed SHA-256 `EvidenceBlobStore` with read-time tamper detection (`EvidenceIntegrityError`), `withEvidenceCapture` middleware automatically capturing structured configuration snapshots from completed assessment runs & `remediation-before`/`remediation-after` applies across all 15 frameworks, freshness policies (`fresh` / `expiring-soon` / `stale`), offline-verifiable Auditor ZIP export (`README.txt`, `manifest.json`, `index.csv`, verified blobs), `/evidence` UI, and direct control-to-evidence links from `FrameworkWorksheet.tsx`.
4. **PR #86** (`feat/intune-quick-wins-remediation` → `main`, **Claude** — **MERGED**)
   - New `INTUNE-FIREWALL-001.ps1` remediation script, hardening + Pester coverage for the 15 existing `INTUNE-*` scripts (`src/M365-Assess/Remediate/Scripts/Intune/`). Ready for live test-tenant validation via `scripts/Invoke-RemediationValidation.ps1`.
5. **PR #87** (`feat/phase-9-policies-and-poam`, stacked on #85)
   - **Phase 9 (`EPIC-046` — Policies & POA&M Portal):** migration `0143_policies_and_poam.sql`, `@m365-assess/contracts/policies`, `SqlitePoliciesPoamRepository`, template loader reading `src/M365-Assess/controls/policy-templates/index.json` (with 20-template fallback until Track B merges), variable substitution from tenant + Environment Profile, immutable SHA-256 published versions archived in the Evidence Locker (`source: "policy"`) and feeding `policy` findings into EPIC-042 rollup, POA&M auto-proposal from failing controls + live closure suggestions, Word/HTML/Markdown/CSV exports, and `/policies` + `/poam` consoles wired into `AppNav.tsx`.
6. **PR #88** (`feat/phase-9-policy-templates` → `main`, **Claude** — **MERGED**)
   - **Phase 9 Track B:** Complete 20-document original MSP policy template library (`src/M365-Assess/controls/policy-templates/*.md` + `index.json`), Pester tests, and `M365-Assess.psd1` `FileList` registration.
7. **PR #89** (`feat/phase-6-8-devices-rmm-agent-foundation`, stacked on #87)
   - **Phases 6/7/8 Shared Device, RMM, Network & First-Party Agent Foundation:** migration `0144_unified_devices_and_agents.sql`, `@m365-assess/contracts/fleet-devices`, `SqliteFleetDevicesRepository`, vendor-neutral `RmmVendorAdapter` / `NetworkSourceAdapter` registry, cross-source reconciliation engine, posture-fact → EPIC-042 rollup bridge, `/v1/agent/enrol` & `/v1/agent/checkin` protocol, and `/devices/all` + `/devices/agents` consoles.
8. **PR #90 (Opening now — `feat/phase-8-network-posture`, stacked on #89)**
   - **Phase 8 (`EPIC-047` — Network, Wireless & Hypervisor Posture):** migration `0145_network_posture.sql`, `@m365-assess/contracts/network-posture`, `SqliteNetworkPostureRepository`, firmware currency & End-of-Support evaluator (stale reference > 90d → `Review`), cross-source fact disagreement surfacing, config-backup freshness, strictly operator-scoped external exposure prober (403 refusal on unconfirmed addresses), network boundary record + Evidence Locker diagram archival, EPIC-042 rollup integration (`NET-FW-PATCH-001`, `NET-WANMGMT-001`, `HYP-PATCH-001`), and `/devices/network` console.

> After merging PRs to `main`, rebuild `portal` and restart `node scripts/dev.mjs` so the BFF loads the rebuilt `portal/bff/dist`. Nothing in this batch bumps the module version.

---

## Active Parallel Sprint — Phases 6 / 7 / 8 (Unified Devices, RMM, Network & First-Party Agent)

Zero-conflict file ownership across parallel worktrees:
- **Antigravity (`portal/**`, branch `feat/phase-6-8-devices-rmm-agent-foundation` stacked on #87):** Exclusively owns `portal/**` (migration `0144_unified_devices_and_agents.sql`, contracts, BFF routes/engines, Web UI) + `MASTER_PLAN.md` / `HANDOFF.md`.
- **Claude (separate git worktree off `origin/main`):** Exclusively owns non-portal directories (`src/M365-Assess/**`, `tests/**`, `agent/**`, `docs/adr/**`). Do **not** touch `portal/**`, `MASTER_PLAN.md`, or `HANDOFF.md`.

### Antigravity — Portal Foundation (`portal/**`, in progress)
1. **Unified Device, RMM & Agent Schema (`0144_unified_devices_and_agents.sql`):**
   - Shared `fleet_devices`, `device_source_links`, `device_facts`, `rmm_connections`, `rmm_client_maps`, `tenant_source_assignments`, `agent_enrolment_tokens` (SHA-256 hash only), and `portal_agents` tables.
   - Cross-source device matching (by `(tenantId, source, externalId)` → normalized `serial` → `mac_address` → lowercase `hostname`) so Intune, Entra, RMM, Auvik, Agent, and Manual entries unify cleanly without duplicates.
2. **Vendor-Neutral Adapters, Reconciliation & Rollup Bridge (`portal/bff/src/domain/fleet-devices/`):**
   - `RmmVendorAdapter` & `NetworkSourceAdapter` interfaces + registry (`ninjaone`, `automate`, `auvik`).
   - Device reconciliation engine comparing every device's sources against `TenantSourceAssignment` (`endpoint` / `network`).
   - Posture-fact → `ControlFinding` bridge wired into `portal/bff/src/domain/frameworks/rollup.ts`, automatically upgrading `WIN-*`, `MAC-*`, `SVR-*`, `LNX-*`, `HYP-*`, `NET-*`, and `WIFI-*` controls from `manual` → `automated` (while stale facts degrade to `Review`).
3. **BFF Routes & Web UI:**
   - RMM/Network connections, unified `/v1/tenants/:tenantId/fleet-devices*` + `/reconciliation`, `/v1/tenants/:tenantId/agents*`, and machine-to-machine `/v1/agent/enrol` + `/v1/agent/checkin` endpoints.
   - `/devices/all` (`AllDevicesConsole.tsx`) and `/devices/agents` (`AgentsConsole.tsx`), wired into `AppNav.tsx`.

---

### Claude — Next Parallel Tracks (Zero Conflict with `portal/**`)

> **Track B (PR #88) is now open!** Claude is clear to pick up **Track C** (recommended next) and/or **Track D** immediately in fresh git worktrees off `origin/main` with **zero file overlap** against `portal/**`.

#### Track C (Next Up) — Phase 7B (`EPIC-048`): First-Party Cross-Platform Read-Only Posture Collector Agent
- **Worktree / branch:** Fresh worktree off `origin/main`, branch `feat/phase-7b-portal-agent-collector`.
- **Exclusive ownership:** `agent/**` and `docs/adr/ADR-0020-portal-agent.md` (do **not** touch `portal/**`, `MASTER_PLAN.md`, or `HANDOFF.md`).
- **Design constraints (`EPIC-048`):**
  - Strictly **read-only** posture collector — no remote shell, no arbitrary command execution, no inbound listener; outbound HTTPS-only.
  - Least privilege by default; clearly document which checks need elevated/SYSTEM/root read access vs unprivileged read access.
  - Supports **Windows** (workstations & Windows Server) and **Linux** (Ubuntu/RHEL/Debian servers) with `--dry-run` / `--output json` local mode so it can be run and tested cleanly offline without a live portal server.
- **Deliverables:**
  1. `docs/adr/ADR-0020-portal-agent.md`: concise ADR covering runtime choice, read-only security boundary, enrolment/credential storage (`0600` / Windows ACL), check-set versioning, and Linux/Windows deployment (`systemd` / Windows Service / Intune / RMM).
  2. `agent/` implementation covering exact `manual-controls.json` check IDs:
     - **Windows Workstation (`WIN-*`):** `WIN-DISK-001` (BitLocker protection status), `WIN-ADMIN-001` (local Administrators membership), `WIN-EDR-001` (Defender/EDR real-time status), `WIN-PATCH-001` (Windows Update / hotfix recency), `WIN-FIREWALL-001` (Defender Firewall Domain/Private/Public profiles), `WIN-LOCK-001` (inactivity screen lock timeout).
     - **Windows Server (`SVR-*`):** `SVR-PATCH-001` (OS patch recency), `SVR-HARDEN-001` (SMBv1 disabled, TLS 1.0/1.1 disabled, Windows Firewall enabled), `SVR-LOGGING-001` (Security event log & PowerShell Script Block Logging enabled).
     - **Linux Server (`LNX-*`):** `LNX-SSH-001` (`PermitRootLogin no`, `PasswordAuthentication no` in `sshd_config`), `LNX-PATCH-001` (`unattended-upgrades` / `dnf-automatic` or pending security patch count), `LNX-FW-001` (`ufw` / `firewalld` / `nftables` active), `LNX-AUDIT-001` (`auditd` active).
  3. Enrolment & check-in HTTP client speaking the exact Portal Wire Protocol below.
  4. Unit tests under `agent/` using mocked OS probe outputs (zero host mutations, fast CI execution).

##### Shared Wire Protocol: Portal Agent API (Agreed between Antigravity & Claude)
- **`POST /v1/agent/enrol`** (no operator session; authenticated by one-time/limited `enrolmentToken`):
  ```json
  // Request
  {
    "enrolmentToken": "agtok_...",
    "hostname": "WKSTN-01.contoso.example",
    "serial": "SN-12345678",
    "macAddress": "00:11:22:33:44:55",
    "kind": "workstation",          // "workstation" | "server" | "hypervisor" | "network" | "wireless" | "other"
    "platform": "windows",          // "windows" | "macos" | "linux" | "vmware-esxi" | "hyper-v" | "other"
    "osName": "Windows 11 Pro",
    "osVersion": "10.0.26100",
    "agentVersion": "0.1.0"
  }
  // Response 201
  {
    "agentId": "uuid",
    "deviceId": "uuid",
    "tenantId": "tenant-id",
    "agentSecret": "agsec_...",     // Store securely (0600 / restricted ACL); sent in X-Agent-Token on check-in
    "role": "endpoint",             // "endpoint" | "collector"
    "checkInIntervalSeconds": 3600,
    "checkSetVersion": "1.0.0"
  }
  ```
- **`POST /v1/agent/checkin`** (Header: `X-Agent-Token: agsec_...`):
  ```json
  // Request
  {
    "agentId": "uuid",
    "agentVersion": "0.1.0",
    "hostname": "WKSTN-01.contoso.example",
    "osName": "Windows 11 Pro",
    "osVersion": "10.0.26100",
    "ipAddress": "192.0.2.10",
    "facts": [
      {
        "factKind": "disk-encryption", // "os-patch"|"disk-encryption"|"av-edr"|"firewall"|"local-admins"|"ssh-hardening"|"firmware"|"support-status"|"management-exposure"|"config-backup"|"hypervisor-patching"|"wireless-encryption"|"custom"
        "checkId": "WIN-DISK-001",
        "status": "pass",              // "pass" | "fail" | "warning" | "review" | "unknown"
        "summary": "BitLocker ProtectionStatus=On on C:",
        "currentValue": "On (XTS-AES 256)",
        "recommendedValue": "BitLocker enabled on all fixed drives",
        "observedAt": "2026-12-09T18:00:00.000Z",
        "raw": { "volume": "C:", "method": "XtsAes256" }
      }
    ],
    "findings": [
      {
        "checkId": "WIN-DISK-001",
        "status": "Pass",              // "Pass" | "Fail" | "Warning" | "Review"
        "setting": "Windows Endpoint Full-Disk Encryption (BitLocker)",
        "currentValue": "On (XTS-AES 256)",
        "recommendedValue": "BitLocker enabled on all fixed drives",
        "severity": "High",
        "evidence": { "volume": "C:" }
      }
    ]
  }
  // Response 200
  {
    "agentId": "uuid",
    "deviceId": "uuid",
    "tenantId": "tenant-id",
    "role": "endpoint",
    "checkInIntervalSeconds": 3600,
    "acceptedFacts": 1,
    "acceptedFindings": 1,
    "serverTime": "2026-12-09T18:00:01.000Z"
  }
  ```

#### Track D (After Track C, or Parallel in a Second Worktree) — Phase 6 (`EPIC-044`): Intune CIS Build Kit & STIG Baseline Importer Helpers
- **Worktree / branch:** Fresh worktree off `origin/main`, branch `feat/phase-6-intune-baseline-importer`.
- **Exclusive ownership:** `src/M365-Assess/Intune/Import-IntuneBaselinePackage.ps1` (and helper files under `src/M365-Assess/Intune/`), `tests/Intune/Import-IntuneBaselinePackage.Tests.ps1`, and adding those paths to `src/M365-Assess/M365-Assess.psd1` `FileList` (do **not** touch `portal/**`).
- **Licensing guardrail:** Zero copyrighted CIS Build Kit JSONs or DISA STIG benchmark prose committed to the repo — only parsers/normalizers/differs + synthetic `*.example` test fixtures!
- **Deliverables:**
  1. `Import-IntuneBaselinePackage.ps1`: reads a customer-supplied local folder or `.zip` containing Microsoft Security Baseline / CIS Intune Build Kit Settings Catalog JSON exports (or DISA STIG GPO/Intune XML), validates schema, strips tenant-specific IDs/assignments, and outputs normalized portable M365-Assess baseline policy objects with provenance metadata (`sourceKind`, `benchmarkVersion`, `sha256`, `importedAt`).
  2. `Compare-IntuneBaselineDrift.ps1`: compares a normalized baseline package against live Intune Settings Catalog / Compliance policies (passed as objects or mocked in tests) and emits structured drift findings (`Missing`, `Drifted`, `Aligned`, `Extra`) compatible with the portal's Intune diff and `ControlFinding` pipeline.
  3. Pester tests (`tests/Intune/`) passing with `pwsh` + PSScriptAnalyzer clean (`-Settings './PSScriptAnalyzerSettings.psd1'`) + `IfAssignmentUnroll.Tests.ps1` clean.

---

## Completed / In-Flight Phase 9 Reference (`EPIC-046`: Policies, SSP & POA&M)

- **Track A — Antigravity (`portal/**`, PR #87):** Shipped and verified.
- **Track B — Claude (`src/M365-Assess/controls/policy-templates/**` + `tests/controls/`, PR #88):** Shipped and open on GitHub. Keep the agreed contract below intact:

### Track B — Claude (`src/M365-Assess/controls/policy-templates/**` + `tests/controls/`, fresh worktree off `origin/main`)
**Exclusive ownership:** `src/M365-Assess/controls/policy-templates/**`, `tests/controls/policy-templates.Tests.ps1`, and adding those paths to `src/M365-Assess/M365-Assess.psd1` `FileList` (do **not** touch `portal/**`, `MASTER_PLAN.md`, or `HANDOFF.md`).
- Author the **20 original, redistributable Markdown MSP Policy Templates** listed in `docs/portal-specs/01-feature-epics/EPIC-046-policy-ssp-poam/SPEC.md` §11.5:
  1. `information-security-policy.md` — Information Security Policy (umbrella)
  2. `access-control-policy.md` — Access Control (incl. remote access)
  3. `identification-authentication-policy.md` — Identification & Authentication
  4. `acceptable-use-policy.md` — Acceptable Use
  5. `security-awareness-training-policy.md` — Security Awareness & Training
  6. `audit-logging-monitoring-policy.md` — Audit Logging & Monitoring
  7. `configuration-change-management-policy.md` — Configuration & Change Management (referencing CIS / STIG baselines)
  8. `incident-response-plan.md` — Incident Response Plan
  9. `system-maintenance-policy.md` — System Maintenance
  10. `media-protection-disposal-policy.md` — Media Protection & Disposal
  11. `personnel-security-policy.md` — Personnel Security
  12. `physical-protection-policy.md` — Physical Protection
  13. `risk-assessment-management-policy.md` — Risk Assessment & Management
  14. `security-assessment-monitoring-policy.md` — Security Assessment & Monitoring
  15. `system-communications-protection-policy.md` — System & Communications Protection
  16. `system-information-integrity-policy.md` — System & Information Integrity
  17. `contingency-backup-recovery-policy.md` — Contingency, Backup & Recovery
  18. `third-party-vendor-management-policy.md` — Third-Party & Vendor Management
  19. `data-classification-handling-policy.md` — Data Classification & Handling
  20. `hipaa-privacy-breach-sanctions-policy.md` — HIPAA Privacy, Breach Notification & Sanctions

#### Shared Contract: `src/M365-Assess/controls/policy-templates/index.json`
Both Track A (Portal loader) and Track B (Template library) agree on this exact JSON schema:
```json
{
  "schemaVersion": "1.0.0",
  "provenance": "Original M365-Assess redistributable MSP policy starter templates (MIT).",
  "templates": [
    {
      "id": "incident-response-plan",
      "title": "Incident Response Plan",
      "category": "Incident Response",
      "version": "1.0.0",
      "file": "incident-response-plan.md",
      "reviewCadenceDays": 365,
      "summary": "Establishes incident detection, escalation, containment, notification, and annual tabletop testing.",
      "variables": ["clientName", "effectiveDate", "securityOfficer", "m365TenantDomain", "reviewCadence"],
      "checkIds": ["DOC-IR-001"],
      "frameworks": {
        "cis-controls-v8": ["17.1", "17.2", "17.3", "17.4", "17.7"],
        "cmmc": ["IR.L2-3.6.1", "IR.L2-3.6.2", "IR.L2-3.6.3"],
        "hipaa": ["164.308(a)(6)(i)", "164.308(a)(6)(ii)"],
        "pci-dss": ["12.10.1", "12.10.2"],
        "nist-800-53": ["IR-1", "IR-3", "IR-8"],
        "soc2": ["CC7.4"],
        "iso-27001": ["5.24"]
      }
    }
  ]
}
```
- **Standard template variables** (double curly braces): `{{clientName}}`, `{{m365TenantDomain}}`, `{{effectiveDate}}`, `{{securityOfficer}}`, `{{reviewCadence}}`, `{{firewallVendor}}`, `{{networkWirelessVendor}}`, `{{hypervisor}}`, `{{endpointManagement}}`.
- Add a Pester validation test `tests/controls/policy-templates.Tests.ps1` verifying all 20 entries in `index.json` resolve to existing `.md` files, have valid non-empty sections, declare only valid variable names, have non-empty framework mappings, and match `M365-Assess.psd1` `FileList`.

---

## Upcoming Tracks (After Phase 9)

1. **Live-Tenant Intune Validation (Operator + PR #86):** Validate the 15+ Intune scripts via `scripts/Invoke-RemediationValidation.ps1` against the pilot group on the test tenant and mark `approved` in `remediation-matrix.csv`.
2. **Phases 6, 7 & 8 Shared `Device` & `DeviceSourceLink` Model:** Unlocks Intune CIS Build Kit importer (`EPIC-044`), RMM adapters (`EPIC-045` — NinjaOne / Automate), First-Party Windows & Linux Collector Agent (`EPIC-048` — co-equal track), and Network/Wireless/Hypervisor collectors (`EPIC-047` — Auvik / UniFi / SonicWall / VMware / Hyper-V).
3. **Phase 2 & Priority Track Closeout:** Finish live-tenant verification of remaining `fixed-unverified` tickets and onboard the customer Business Premium tenant.

---

## Open Finding (Deferred): Single Warm Worker Host per Tenant

Still open from earlier smoke testing in `portal/bff/src/jobs/worker-pool.ts`:
- The pool keeps one PowerShell host per `(tenant, credential purpose)` running jobs FIFO, and HTTP disconnects do not cancel queued reads.
- Heavy report pages can queue behind one another and hit timeouts during rapid navigation.
- Options to revisit when needed: allow 2–3 hosts per tenant (pick least busy), propagate HTTP abort signals to drop abandoned reads, or isolate slow report workers into their own lane.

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
- **Pester 6.2.0 / 3.4.0 locally:** Prefer targeted file/folder Pester runs; full-suite local runs can trip over legacy Pester 5 mocks or `Get-LicenseReport.Tests.ps1` global `Test-Path` mock leakage.
- **Web Vitest flake:** `src/components/settings/Settings.test.tsx` occasionally flakes under heavy jsdom load (both locally and in CI); rerun the file or failed CI job before treating it as a regression.
- **SQLite migrations:** Forward-only — always add a new numbered migration rather than editing an applied one (next migration is `0146_*` after `feat/phase-8-network-posture`).
- **Git & privacy rules:** Never commit tenant names, domains, or UPNs; never bump module version without explicit user approval; never force-push `main` (always use a feature branch + PR).
