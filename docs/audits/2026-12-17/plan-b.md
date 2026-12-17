# PLAN-B audit: MASTER_PLAN Phases 4A, 4B, 5 (EPIC-043), 6 (EPIC-044)

Scope: the claims in `MASTER_PLAN.md` lines 291-389, plus a spec gap analysis for EPIC-042, EPIC-043 and EPIC-044.
Method: read-only review of migrations, contracts, BFF routes, domain and adapters, the web UI, the PowerShell workers and importers, and the controls JSON. Small read-only pwsh scripts analysed `registry.json`, `manual-controls.json` and `frameworks/*.json`. Nothing in the repo was modified.

Legend: **[V]** = verified fact from code/data; **[I]** = inference (reasoned from code, not executed).

---

## 1. Per-item verification table

### Phase 4A

| Plan item | Claimed | Verified | Evidence |
|---|---|---|---|
| Client Environment Profile (DB + BFF + UI) | [x] | **Done** | [V] `portal/db/migrations/0139_tenant_environment_profile.sql`; `portal/contracts/src/environment-profile.ts`; `portal/bff/src/routes/environment-profile.ts` (GET/PUT, server/hypervisor surface coherence at write time, lines 233-239); mounted `app.ts:1788`; UI tab `portal/web/src/app/tenants/[id]/page.tsx:486`, `TenantEnvironmentProfilePanel.tsx`, `EnvironmentProfileChip.tsx`. Caveat: `requiresOnPremServers`/`serverOs` are not used by any manual-control rule; only `surfaces` drives scoping (PLAN-B-15). |
| Unified control & finding schema + roll-up + manual→automated upgrade | [x] | **Partial** | [V] Roll-up in `portal/bff/src/domain/frameworks/rollup.ts` handles `inherited` (l.227, l.343, l.387), Environment-Profile auto-N/A (l.158-166, l.631), and the manual→automated per-check flip (l.634-635). Decision history is kept through the `audit_events` before/after rows in `framework-decisions-repository.ts:168-216`. But: migration 0140 stores only *decisions*. There is no persisted `ControlFinding`/`source`/`assetRef` table; the "schema" is in-memory contract types computed at read time. A non-expired operator decision overrides a later failing automated finding (PLAN-B-05). Tests: 3+4 vitest cases, no table-driven roll-up tests. |
| Manual-first catalog: Endpoints | [x] | **Partial** | [V] 8 `WIN-*` + 1 `MAC-BASE-001` control. **No control** for "Intune enrollment & compliance" (only registry automated `INTUNE-ENROLLMENT/COMPLIANCE-001`, which RMM-only clients cannot satisfy). macOS is a single bundled control: no macOS local-admin, EDR, patching or screen-lock controls. |
| Manual-first catalog: Servers (Win & Linux) | [x] | **Done (thin)** | [V] `SVR-PATCH/HARDEN/LOGGING/BACKUP/STIG-001`, `LNX-SSH/PATCH/FW/AUDIT/SERVICES-001`. No Windows Server host-firewall control (only folded into `SVR-HARDEN-001`). No distro-specific (Ubuntu/RHEL/Debian) playbook keys; only `linux`/`linux-stig`. The Linux STIG overlay is a playbook key, not a separate control. |
| Manual-first catalog: Hypervisors | [x] | **Done** | [V] `HYP-MGMT/HARDEN/PATCH/BACKUP/VMSEC-001`, with `vmware` + `hyper-v` playbooks. vSAN-specific items are not separate. |
| Manual-first catalog: Network & firewalls | [x] | **Done (one defect)** | [V] `NET-MFA/WANMGMT/VLAN/EGRESS/IPS/FW-PATCH/SYSLOG/FIPS-001`, with sonicwall(-fips)/fortigate/cisco playbooks. `NET-FIPS-001` is auto-N/A unless `firewallVendor == "sonicwall-fips"`, so its FortiGate playbook can never be shown (PLAN-B-14). |
| Manual-first catalog: Wireless | [x] | **Done** | [V] `WIFI-CORP/GUEST/MGMT/ROGUE-001`, with unifi/aruba/cisco/dell playbooks. |
| Cross-mapping to CMMC/HIPAA/PCI/NIST/SOC2/ISO/STIG | (in item) | **Partial** | [V] Of 41 manual controls: STIG on 10, Essential Eight on 3, FedRAMP on 1, CISA SCuBA, MITRE and CIS-M365 on 0. One STIG mapping uses a checkId as the STIG control ID (`NET-FIPS-001`). |
| Validate & enable the 15 Intune scripts | [ ] | **Not done (correctly unchecked)** | [V] `Remediate/Scripts/Intune/` has **18** scripts: the 15 listed plus `INTUNE-FIREWALL-001`, `INTUNE-COMPLIANCE-001` and `INTUNE-SECURITY-001`. All 18 have an `Add-Setting` emitter in `src/M365-Assess/Intune/Get-Intune*Config.ps1`, and every listed script has a collector check. `docs/portal-specs/02-controls/remediation-matrix.csv` still lists every INTUNE row as `remediationMode=manual`. Live tenant validation is still outstanding. |
| CIS Controls v8 worksheet | [x] | **Partial** | [V] `/frameworks/[frameworkId]` → `FrameworkWorksheet.tsx` has filters for IG profile, surface, automated/manual/hybrid, family, status and search (l.347-394), plus `InlineRemediationPanel` (l.1392), `FindingDetailDrawer` (l.1682), and batched re-assess through `useWorksheetRemediation` and `PendingReassessBanner`. There is **no vendor-playbook filter**: the playbook is chosen from the profile and displayed (l.1356-1372), but it cannot be filtered. The IG1 filter is inflated (PLAN-B-08). 47 of 153 safeguards never appear (PLAN-B-07). |

### Phase 4B

| Plan item | Claimed | Verified | Evidence |
|---|---|---|---|
| Feed M365 & Intune findings into the unified model | [x] | **Done** | [V] `catalog.ts:121-127` (Intune collector → `endpoint-windows`/`intune`), `rollup.ts:486-606`. |
| `/frameworks` hub, 15 frameworks + framework-specific UI adapters | [x] | **Overstated** | [V] 15 framework JSONs load, and the hub is at `FrameworksHub.tsx`. "Adapters" amount to a metadata chip (`frameworkMeta`, `FrameworkWorksheet.tsx:1138`) plus one free-text metadata field for HIPAA, PCI and ISO (l.161-184). **SCuBA Shall/Should is always "Should"**: no "Shall" token exists in any data source (PLAN-B-03). **STIG CAT** comes from M365 check severity, not DISA CAT, and there are only 20 STIG control IDs against 148 (PLAN-B-04). **E8 ML** is derived correctly from IDs, but manual controls use a second ID scheme (`PA-ML1`, `RA-ML1` and similar), which gives mixed groupings. **ISO SoA** is a rationale textbox only; there is no SoA output. **PCI** is a free-text reference only. **HIPAA Required/Addressable** is real, and its prefix list matches 45 CFR 164. |
| Applicability (manual + auto N/A, justification) & attestation with expiry/cadence | [x] | **Partial** | [V] Auto N/A applies only to manual controls with an `applicabilityRule`. Registry checks always have `applicabilityRule: null` (`catalog.ts:348`), so `INTUNE-*` checks are never auto-scoped for RMM-only or no-endpoint clients (PLAN-B-09). A manual N/A requires a justification. An `implemented` attestation requires neither a justification nor a `reviewDate`, bulk save hard-codes `reviewDate: null` (`FrameworkWorksheet.tsx:521-522`), and there is no "review cadence" concept (PLAN-B-05). |
| Coverage view (automated vs manual vs **no source**) | [x] | **Partial** | [V] Surface breakdown (`rollup.ts:369-407`) counts automated/hybrid/manual. There is **no "no source" bucket**. A registry check with no finding still counts as `automated`, and framework controls with no mapped check never appear (PLAN-B-07). The `/frameworks/coverage-gaps` dashboard (Phase 10) exists. |
| Per-client enrolment + Fleet Compliance Matrix | [x] | **Done** | [V] `0141_tenant_framework_enrolments.sql`; `PUT/DELETE /v1/tenants/:tenantId/frameworks/enrolments/:frameworkId`; `GET /v1/frameworks/fleet` (`frameworks.ts:703-712`); UI `FrameworksHub.tsx:89-114`, `FleetComplianceMatrix.tsx`. No trend (spec §3.4). |

### Phase 5 (EPIC-043)

| Plan item | Claimed | Verified | Evidence |
|---|---|---|---|
| Immutable hashed artifact store linked to controls | [x] | **Done (immutability by convention)** | [V] `0142_evidence_locker.sql`; `domain/evidence/storage.ts` stores content-addressed blobs written with `wx` and recomputes SHA-256 on every read (l.90-98, 111-119). The download returns 500 on mismatch (`routes/evidence.ts:292-311`). There is no UPDATE/DELETE path in code, but also no DB trigger, so immutability is not enforced in the DB. |
| Automatic capture from assessment runs | [x] | **Done** | [V] `withEvidenceCapture` is the outermost `runWorker` wrapper (`app.ts:1367-1396`) and `jobType === "assessment"` matches `run-lifecycle.ts:163`. Caveats: only `succeeded` runs are captured, and the middleware itself has no test. Every snapshot embeds `runId` and `collectedAt`, so blob dedup never fires across runs (PLAN-B-11). |
| Before/after capture from remediations | [x] | **Not done (dead code path)** | [V] The middleware only fires when `payload.action/mode/kind === "apply"` (`capture.ts:289`), but the remediation envelope sets `payload.operation = "apply"` (`routes/remediation.ts:370`). It also reads `result.data.steps`, and `ResultEnvelope` has no `data` field (`contracts/src/envelope.ts`); apply output lives in `remediation-apply.json` `Results[]`. **Production remediation applies never create before/after evidence.** Only the direct unit call `captureRemediationEvidence` is tested (PLAN-B-01). |
| Manual upload | [x] | **Done** | [V] `POST /v1/tenants/:tenantId/evidence` (base64 or text, 15 MiB). Caveats: the caller can set `source` to `assessment-run` or `remediation-after` (spoofed provenance), and links are not validated against the catalog (PLAN-B-12). |
| On-demand collection + freshness + recurring scan | [x] | **Partial** | [V] The `evidence-freshness` system timer is scheduled (`scheduler/system-timers.ts:84-91`, cron `0 30 4 * * *`) and raises deduplicated EPIC-029 alerts (`compliance-alerts.ts:90-150`). But "Collect now" only re-hashes findings from **existing** runs with `collectedAt = run.finishedAt`. It triggers no new collection and cannot refresh stale evidence (`routes/evidence.ts:318-358`). Freshness is per **artifact**, not "newest artifact per control" (PLAN-B-02). |
| Auditor export package | [x] | **Done (with gaps)** | [V] `domain/evidence/export.ts` writes README.txt, manifest.json, index.csv and SHA-256-verified artifacts, and the export record is audited. The ZIP is built synchronously inside the request. It holds no control status, decisions or attestations, and the manifest is unsigned. Artifacts with no framework link are excluded: all Intune baseline deploy/rollback snapshots (`links: []`, `routes/intune-baselines.ts:255`). |
| Retention (Phase 11 migration 0150, relevant here) | n/a | **Not enforced** | [V] `retentionDays` is only used to compute the display fields `retentionExpiresAt`/`underRetentionHold` (`freshness.ts:77-125`). No cleanup job touches `evidence_artifacts` (PLAN-B-10). |

### Phase 6 (EPIC-044)

| Plan item | Claimed | Verified | Evidence |
|---|---|---|---|
| CIS Build Kit format confirmed + importer | [x] | **Partial** | [V] `src/M365-Assess/Intune/Import-IntuneBaselinePackage.ps1` (531 lines, 82 Pester `It`s) imports a folder, .zip or .json/.xml. No recorded artefact confirms that a real Build Kit was parsed (the spec only says SecureSuite is held). The portal does not run the importer: the operator pastes the JSON output into a textarea (`IntuneBaselinesConsole.tsx:587-591`). Packages are portal-global, and `DELETE /v1/intune-baselines/packages/:id` cascades to every tenant's deployments, drift runs and device results (PLAN-B-13). |
| Shared Device model | [x] | **Done** | [V] `0144_unified_devices_and_agents.sql`. |
| Staged deployment with rollback | [x] | **Partial / unsafe** | [V] The pilot→broad→all ring flow and live Graph workers exist (`portal/workers/M365Portal.Workers/Deploy-IntuneBaseline.ps1`, `adapters/intune-baselines.ts`, operator credential). This path does **not** go through the remediation engine (no plan/verify job; a synchronous BFF call). Without `executeLive` it is tracking only (`execution_mode='tracked'`). **Rollback is real for live deployments, but destructive for pre-existing policies.** Deploy with `overwrite` PUT/PATCHes an existing client policy and **replaces its assignments with the pilot group**. Rollback then unassigns it entirely, or DELETEs it, and never restores the before snapshot (PLAN-B-06). |
| Per-device, per-setting readback into control findings | [x] | **Partial** | [V] `POST .../drift/sync` runs `Sync-IntuneBaselineDrift.ps1` and stores drift runs and `intune_baseline_device_results`. However, only **policy-configuration drift** feeds controls (`buildIntuneBaselineRollupFindings`, `app.ts:1859-1870`). Per-device rows are stored and listed but never reach a control. `deviceCount` actually counts settings (`evaluate.ts:704`). Readback is manual-trigger only (no scheduler). |
| Map benchmark recommendations to `WIN-*`; widen sync-scope only when an endpoint source is enabled | [x] | **Overstated** | [V] Mapping is a keyword heuristic onto 6 *local manual* IDs (`evaluate.ts:29-54`; WIN-USB and WIN-DNS are not covered). The registry has 0 `WIN-*` checks, and `sync-scope.json` has no conditional widening mechanism. Drift evidence is linked to `cis-controls-v8` with `controlId = "WIN-DISK-001"` and similar, which are not real safeguard IDs (`routes/intune-baselines.ts:758-763, 880-885`). |
| Exceptions with reason & expiry (auto-fail on expiry) | [x] | **Done, with a scoping defect** | [V] A future `expiresAt` and a reason are required (`intune-baselines.ts:621-660`). Expired waivers are re-evaluated at read time and resurface as Drifted/Missing (`evaluate.ts:615-640`). But `groupId` is stored and never matched (`evaluate.ts:229-248`), so a "device-group" waiver applies tenant-wide (PLAN-B-16). |
| Drift detection **and alerting** | [x] | **Partial** | [V] Drift evaluation and Evidence Locker archival exist. **No alert** is raised anywhere in the intune-baselines route, adapter or domain (grep), and no timer runs drift. |
| STIG importer on the same model | [x] | **Overstated** | [V] `disa-stig` is a provenance label that "does not change parsing" (`Import-IntuneBaselinePackage.ps1:37`). The gpreport.xml parser keys settings by GPO path, not Intune `settingDefinitionId`. The helper says these settings "only line up with another GPO-derived policy" (`IntuneBaselineHelper.ps1:1372-1374`), and `Resolve-BaselinePolicyResource` has no GPO resource, so they cannot be deployed or drift-compared against live Intune. No V-ID or CAT metadata is captured. |

---

## 2. Findings

### PLAN-B-01 — High — Remediation before/after evidence capture never fires in production
- **Location:** `portal/bff/src/domain/evidence/capture.ts:286-317`; `portal/bff/src/routes/remediation.ts:350-372, 559-566`; `portal/contracts/src/envelope.ts` (`ResultEnvelope`).
- **Evidence [V]:** The middleware gates on `payload.action === "apply" || payload.mode === "apply" || payload.kind === "apply"`. `buildRemediationEnvelope` writes `operation: "apply"`, which is also what `withRemediationApplyIngestion` reads through `operationOf()` (`adapters/automation.ts:97`). It then reads `result.data.steps`, but `ResultEnvelope` has no `data` field; apply output is `remediation-apply.json` → `Results[]` with `before`/`after`. Neither condition can be met. No test covers `withEvidenceCapture`; `evidence.test.ts:143` calls `captureRemediationEvidence` directly.
- **Impact:** The Phase 5 bullet "Before and after capture from remediations" is checked but delivers nothing for the generic remediation engine. Only Intune baseline and fleet-device routes write their own before/after artifacts.
- **Recommendation:** Read `operationOf(envelope)`, take before/after from the already-ingested `remediation-apply.json` (or hook into `withRemediationApplyIngestion`), and add an integration test that runs a fake apply through the composed `runWorker`.

### PLAN-B-02 — High — Evidence freshness is per artifact, so every tenant goes permanently "stale"
- **Location:** `portal/bff/src/scheduler/compliance-alerts.ts:90-150`; `portal/bff/src/domain/evidence/freshness.ts`; `portal/bff/src/routes/evidence.ts:318-358`.
- **Evidence [V]:** The scan flags every artifact older than its interval. Artifacts are immutable, never deleted and created about once per check per run, so after 90 days (the default) every tenant has stale artifacts regardless of newer evidence. The High alert re-fires the day after any operator closes it. The spec (§4.3) says "marks **controls** stale when the newest artifact is older". "Collect now" reuses the original `run.finishedAt` as `collectedAt`, so it cannot clear staleness.
- **Recommendation:** Compute freshness over the newest artifact per (framework, control). Show "missing evidence" per control. Have "Collect now" enqueue a real assessment run (or set `collectedAt` to the capture time and label it accordingly).

### PLAN-B-03 — Medium — CISA SCuBA "Shall/Should" adapter always renders "Should"
- **Location:** `portal/bff/src/domain/frameworks/catalog.ts:267-269`.
- **Evidence [V]:** `directive: profiles.includes("Shall") ? "Shall" : "Should"`. Registry `cisa-scuba` mappings carry no profiles (52 checks, profiles `[]`), and the token "Shall" appears 0 times in `registry.json`, `manual-controls.json` and `frameworks/cisa-scuba.json`. All 47 SCuBA controls are therefore labelled "Should", even though most SCuBA M365 policies are SHALL.
- **Recommendation:** Source the directive from the SCuBA baseline data (add it to `cisa-scuba.json` or to the registry mapping). Until then, omit the badge rather than show a wrong one.

### PLAN-B-04 — Medium — STIG "CAT I–III" is a severity heuristic and STIG coverage is 20 of 148 IDs
- **Location:** `catalog.ts:258-262`; registry STIG mappings.
- **Evidence [V]:** CAT I is assigned when any mapped check has severity High/Critical, CAT II for Medium, otherwise CAT III. These are M365-Assess severities, not DISA CAT values. The catalog holds 20 STIG control IDs (10 M365 `V-2603xx`, plus Windows/RHEL IDs from manual controls), and one is a checkId (`NET-FIPS-001`).
- **Recommendation:** Carry the DISA severity per V-ID (from an operator-imported STIG, see PLAN-B-06/Phase 6) and drop the heuristic. Fix the `NET-FIPS-001` STIG mapping in `manual-controls.json`.

### PLAN-B-05 — Medium — Manual attestations can be permanent and can mask later automated failures
- **Location:** `rollup.ts:212-236`; `routes/frameworks.ts:187-190`; `FrameworkWorksheet.tsx:513-526`; `contracts/src/frameworks.ts:29-32`.
- **Evidence [V]:** `implemented` needs no justification, and `reviewDate` is optional (bulk save always sends `null`). A non-expired decision wins over the computed outcome. So once a manual control upgrades to automated and the new finding fails, an old "Implemented (checked by hand)" decision keeps showing "in-place" with no conflict flag. The spec requires attestations with "reviewer, date, and expiry" that revert the control.
- **Recommendation:** Require `reviewDate` (or a default cadence) for `implemented`/`inherited`. Surface a "decision conflicts with automated Fail" state, or let an automated Fail newer than the decision win.

### PLAN-B-06 — High — Live baseline deploy/rollback can strip or delete a client's pre-existing Intune policy
- **Location:** `portal/workers/M365Portal.Workers/Deploy-IntuneBaseline.ps1:428-447` (deploy) and `:567-600` (rollback); UI exposes `overwrite` at `IntuneBaselinesConsole.tsx:682`.
- **Evidence [V]:** With `overwrite`, an existing policy of the same name is PUT/PATCHed with baseline settings, and then `POST /assign` **replaces** its assignments with the pilot group only. All originally targeted devices lose it at pilot stage. Rollback unassigns every `graphPolicyId`, or deletes it when `deletePolicies=true`. It does not distinguish `actionTaken = 'updated'` from `'created'` and does not restore the captured `before` body or assignments. The "rollback" therefore leaves a pre-existing client policy unassigned with altered settings. The spec acceptance says "Rollback unassigns every policy the deployment **created**".
- **Recommendation:** For `updated` policies, merge pilot assignments with the existing ones. On rollback, restore the before body and assignments from the snapshot and never delete policies the deployment did not create. Add a Pester case for overwrite + rollback.

### PLAN-B-07 — Medium — Worksheets omit controls with no mapped check; no "no source" count exists
- **Location:** `catalog.ts:281-427` (controls exist only through `addMapping`); `rollup.ts:297-430`.
- **Evidence [V]:** The catalog control count compared with the framework's declared total: CIS v8 106/153, SCuBA 47/134, NIST 800-53 244/1189, NIST CSF 73/106, ISO 27001 74/93, FedRAMP 153/325. Unmapped controls are invisible, readiness is computed only over mapped controls, and checks with no finding still count as "automated". The other direction is inflated: CMMC 158 vs 110 (mixed L1 objective IDs and L2 practices, plus a malformed upstream ID `AC.L1-B.1.Ic]` repeated 55× in `registry.json`), SOC 2 201 vs 11 (points of focus), HIPAA 192 vs 59, MITRE 476 vs 201. EPIC-042 acceptance "Controls with no source are counted and filterable" is not met.
- **Recommendation:** Seed every control from the framework JSON (or a control list), add a `no-source` bucket and filter, and normalise ID granularity per framework. Report the malformed CMMC ID upstream to CheckID.

### PLAN-B-08 — Medium — CIS v8 IG1 filter includes IG2-only safeguards
- **Location:** `catalog.ts:318-327` (profiles are unioned); `manual-controls.json` CIS v8 profiles.
- **Evidence [V]:** Manual mappings set IG1 on multi-safeguard IDs (for example `SVR-HARDEN-001` → `4.1;4.8` IG1, `WIFI-GUEST-001` → `12.2;12.6` IG1, `SVR-LOGGING-001` → `8.2;8.5;8.9` IG1). `cis-v8-safeguards.ts` marks 4.8, 12.2, 8.5, 8.9, 7.5, 11.5 and 12.3 as IG2, and the union keeps IG1. In addition, safeguards 16.4 and 16.7 have no IG metadata, and the table has 139 of 153 entries.
- **Recommendation:** For `cis-controls-v8`, let `CIS_V8_SAFEGUARDS.minIg` replace mapping profiles rather than merge with them, and complete the table.

### PLAN-B-09 — Medium — Registry (M365/Intune) checks are never auto-scoped by the Environment Profile
- **Location:** `catalog.ts:339-352` (`applicabilityRule: null` for every registry check).
- **Evidence [V]:** `INTUNE-*` checks map to `endpoint-windows`, but an `rmm-only` client, or one with no `endpoint-windows` surface, still gets those findings counted against CIS v8, CMMC and similar controls. Only the 41 manual controls are auto-N/A'd.
- **Recommendation:** Derive a surface rule for registry checks (Intune → `requiresSurface: endpoint-windows` and `endpointManagement != rmm-only`).

### PLAN-B-10 — Medium — Evidence retention is display-only; no enforcement or purge
- **Location:** `freshness.ts:77-125`; `0150_evidence_retention_policy.sql`; no `DELETE FROM evidence_*` anywhere in `portal/db/src` or `portal/bff/src`.
- **Evidence [V]:** `retentionDays` produces `retentionExpiresAt` and `underRetentionHold` for the UI only. The spec says "retention is handled by the cleanup timer". Combined with PLAN-B-11, storage grows without bound.
- **Recommendation:** Add retention handling to `Invoke-PortalCleanup`: tombstone metadata and delete blobs past retention, with an audit row.

### PLAN-B-11 — Medium — Run evidence defeats content-address dedup, and the library is unpaginated
- **Location:** `capture.ts:103-133`; `db/src/evidence-repository.ts` `listArtifacts` (no LIMIT); `routes/evidence.ts:164-186`.
- **Evidence [V]:** Each snapshot embeds `runId` and `collectedAt`, so every run creates about one new blob and row per check (~290), each with an audit row. `GET /evidence` and the daily freshness scan load every artifact for the tenant. [I] At daily runs that is about 100k artifacts per tenant per year, and the page and timer will degrade.
- **Recommendation:** Hash the observed configuration only (keep run/time in metadata), link new runs to unchanged blobs, and paginate the library.

### PLAN-B-12 — Medium — Manual upload can forge automated provenance; links are not validated
- **Location:** `routes/evidence.ts:217-256`.
- **Evidence [V]:** `source` accepts any `EvidenceSource`, including `assessment-run`, `remediation-before` and `remediation-after`, and arbitrary `frameworkId`/`controlId` strings are stored.
- **Recommendation:** Restrict upload to `manual-upload`, and validate links against `loadAllFrameworkCatalogs()`.

### PLAN-B-13 — Medium — Deleting a global baseline package cascades away every tenant's deployment and drift history
- **Location:** `routes/intune-baselines.ts:193-202`; `db/src/intune-baselines-repository.ts:414-417`; `0146_intune_cis_baselines.sql` (`ON DELETE CASCADE` on deployments, drift runs and device results); `foreign_keys = ON` at repo l.306.
- **Evidence [V]:** One `Intune.Baselines.ReadWrite` call deletes live-deployment records, including the `deployed_policies_json` needed for rollback, for all clients.
- **Recommendation:** Block deletion while deployments exist (or soft-delete), and use `RESTRICT` for deployments.

### PLAN-B-14 — Low — `NET-FIPS-001` scoping hides FIPS gaps and makes its FortiGate playbook unreachable
- **Location:** `manual-controls.json` (`requiresFirewallVendor: ["sonicwall-fips"]`); `rollup.ts:83-89`.
- **Evidence [V]:** A CMMC/HIPAA client on a standard SonicWall or FortiGate gets FIPS auto-N/A, even though FIPS is precisely what those clients need to evidence.
- **Recommendation:** Scope on `requiresRegulatedFlag` (cmmc/itar), not on firewall vendor.

### PLAN-B-15 — Low — Environment Profile fields that are not used for scoping
- **Evidence [V]:** `officeCount`, `serverOs` and `hasOnPremServers` are not consulted by applicability (`requiresOnPremServers` is defined but used by no control). `hypervisor: "other"` yields no playbook key and falls back to the first playbook (VMware).

### PLAN-B-16 — Medium — Group-scoped baseline exceptions apply tenant-wide
- **Location:** `domain/intune-baselines/evaluate.ts:229-248`.
- **Evidence [V]:** `groupId` is persisted, but `matchActiveException` never compares it. The spec (US-5) waives "for a device group".
- **Recommendation:** Match on group (per-device results) or reject `groupId` until that is supported.

### PLAN-B-17 — Medium — Baseline evidence is unlinked or mislinked, so it is missing from auditor exports
- **Location:** `routes/intune-baselines.ts:255` (`links: []` on deploy/advance/rollback snapshots); `:758-763`, `:880-885` (`frameworkId:"cis-controls-v8", controlId: "WIN-…"`); the same pattern at `routes/fleet-devices.ts:1166`.
- **Evidence [V]:** The export filters on framework links (`export.ts:47-53`). Deploy snapshots are never exported. Drift evidence is filed under a pseudo-control `WIN-DISK-001`, so it does not appear under safeguard 3.6 and lands in `artifacts/WIN-DISK-001/`.
- **Recommendation:** Resolve links through `buildCheckControlIndex(catalogs)`, as `captureRunEvidence` already does.

### PLAN-B-18 — Medium — Client-scope (PR #115) mismatch for the Evidence Locker
- **Location:** `app.ts:1903-1910`; `routes/evidence.ts:164-167`.
- **Evidence [I]:** The worksheet links to `/evidence?tenantId=<scope>`, and the scope can be a Client id (`useCurrentClientScopeId`). `listArtifacts(scopeId)` is not resolved to member M365 tenants, but automatic capture stores artifacts under the M365 tenant id. A Client-scoped locker would therefore show none of the auto-captured evidence, and "Collect now" would re-snapshot member runs under the client id.
- **Recommendation:** Resolve scope → tenant ids in list/export, as `createClientAwareRunSource` does.

### PLAN-B-19 — Low — Phase 6 drift alerting and scheduled readback are absent
- **Evidence [V]:** No `alert` reference exists in `routes/intune-baselines.ts`, `adapters/intune-baselines.ts` or `domain/intune-baselines/evaluate.ts`, and no system timer covers drift sync. The plan's own note admits "drift evaluation + Evidence Locker archival", yet the item title says "and alerting".

### PLAN-B-20 — Low — Spec/epic hygiene and test depth
- **Evidence [V]:** All three SPECs still read `Status: Drafted`, and the epic tickets have `children: []`. Portal test depth for these features is thin: frameworks domain 7 cases, evidence routes 1, intune-baselines routes 2, `IntuneBaselines.test.tsx` 1, `EvidenceLocker.test.tsx` 1, Deploy worker Pester 3. There is no test for `withEvidenceCapture`, nor table-driven roll-up tests (EPIC-042 §5.1). The PowerShell importer and drift comparer are well tested (82 and 72 `It`s).

### PLAN-B-21 — Low — Minor accuracy issues
- `DeviceAutomatedFinding.deviceCount` for Intune baselines is a count of settings (`evaluate.ts:704`).
- The E8 group bar mixes `ML1/ML2/ML3` (registry IDs) with `PA/POS/RA/RB` (manual IDs) because `deriveGroupId` splits on "-".
- The capture header comment promises "source cmdlet/API" in snapshots, but the payload has no such field (`capture.ts:103-121`).
- The plan says "GET /evidence/exports*": there is no list endpoint (the list is embedded in `GET /evidence`), and `GET /evidence/exports` would be routed to `:artifactId`.

---

## 3. Manual-controls breadth vs plan bullets: items with no control

| Plan bullet | Missing / weak |
|---|---|
| Endpoints | **Intune enrollment & compliance**: no manual control. **macOS**: only one bundled control (`MAC-BASE-001`), with no macOS local-admin, EDR/AV, patching, screen-lock, USB or DNS-filtering controls. Browser filtering is folded into `WIN-DNS-001`. |
| Servers | **Windows Server host firewall**: no dedicated control. Distro-specific Ubuntu/RHEL/Debian playbooks are absent (generic `linux`). The **Linux STIG overlay** is a playbook key only (`linux-stig`); `SVR-STIG-001` is Windows-only and requires the `stig-servers` flag. |
| Hypervisors | Covered (vSAN not separate). |
| Network | Covered. SSL inspection is folded into `NET-IPS-001`. Config backups are folded into `NET-SYSLOG-001`. FIPS is scoped to SonicWall-FIPS only. |
| Wireless | Covered (UniFi, Aruba, Cisco and Dell playbooks are all present). |

## 4. Intune remediation scripts (unchecked item)

| CheckId | Script | Collector emitter | Notes |
|---|---|---|---|
| ENCRYPTION | yes | Get-IntuneEndpointHardeningConfig | |
| UPDATE | yes | Get-IntuneSecurityConfig | added in PR #86 |
| APPCONTROL | yes | Get-IntuneAppControlConfig | |
| REMOVABLEMEDIA | yes | Get-IntuneRemovableMediaConfig | |
| PORTSTORAGE | yes | Get-IntunePortStorageConfig | |
| WIFI | yes | Get-IntuneWifiEapConfig | |
| VPNCONFIG | yes | Get-IntuneVpnSplitTunnelConfig | |
| REMOTEVPN | yes | Get-IntuneAlwaysOnVpnConfig | |
| FIPS | yes | Get-IntuneFipsConfig | |
| MOBILECODE | yes | Get-IntuneEndpointHardeningConfig | |
| MOBILEENCRYPT | yes | Get-IntuneMobileEncryptConfig | |
| ENROLL | yes | Get-IntuneSecurityConfig | |
| ENROLLMENT | yes | Get-IntuneSecurityConfig | added in PR #86 |
| AUTODISC | yes | Get-IntuneAutoDiscConfig | |
| INVENTORY | yes | Get-IntuneInventoryConfig | |
| FIREWALL (extra) | yes | Get-IntuneEndpointHardeningConfig | added in PR #86 |
| COMPLIANCE, SECURITY (extra) | yes | Get-IntuneSecurityConfig | not in the plan's list |

No script lacks a collector check. Status: **not done**, because live test-tenant validation is outstanding (the checkbox is correctly unchecked). `remediation-matrix.csv` still lists `remediationMode=manual` for every INTUNE row; [I] the matrix should be updated once the scripts are validated.

---

## 5. Spec gap analysis

### EPIC-042 (Compliance Frameworks Console)
Not implemented or partial:
- **"Controls with no source are counted and filterable"**: no `no-source` bucket or filter; unmapped controls are absent (PLAN-B-07).
- **"A client enrolled in CMMC L2 shows every control"**: the catalog is mapping-driven, with 158 mixed-granularity IDs (CMMC dedicated view is `/ssp`).
- **"Attestations expire and revert the control"**: expiry is optional, bulk attestations never expire, and an expired one reverts to the computed outcome (`needs-decision` for manual), not to `not-assessed` (PLAN-B-05).
- **Roll-up "not-applicable only by recorded operator decision"**: the implementation also auto-N/As from the profile and from NotApplicable/Skipped findings (a deliberate divergence, undocumented in the spec). There are no table-driven roll-up tests.
- **Persisted `ControlFinding` (`source`, `assetRef`) / `ClientControl` / `FindingSource` registry (US-7)**: none. Sources are a hard-coded union in contracts (`CONTROL_FINDING_SOURCES`), so adding a source requires a code change.
- **§3.2 columns and filters**: no source filter, findings count, evidence count or last-assessed column.
- **§3.3 control detail**: no `GET .../controls/{controlId}` endpoint. The control text and 800-171A objectives are surfaced only on the CMMC/SSP page.
- **§3.4 Fleet trend**: absent.
- **§7 RBAC**: a single `Compliance.Frameworks.ReadWrite` covers enrol, applicability and attest; there is no separate attest permission.
- **§6 `GET /v1/frameworks`** (tenant-agnostic list): absent.

### EPIC-043 (Evidence Locker)
- **US-2 / §4.2 scheduled collection per framework**: absent. Only the freshness timer and a "collect now" that re-snapshots existing runs exist.
- **US-4 / §4.3 per-control staleness and missing evidence**: per-artifact only (PLAN-B-02).
- **US-7 / §8 remediation before/after**: the generic engine path is broken (PLAN-B-01).
- **§3.2 control evidence panel (timeline on control detail)**: only a link to the filtered library.
- **§9 retention cleanup timer**: absent (PLAN-B-10). Dedup is ineffective (PLAN-B-11).
- **§7 RBAC `evidence.upload` / `evidence.export`**: collapsed into `Compliance.Evidence.ReadWrite`.
- **§9 "an artifact must carry the observed configuration"**: met for runs (observed and expected values). Manual uploads are unconstrained.
- **Open Q2 (headless screenshots)**: not built.

### EPIC-044 (Intune CIS Baselines)
- **§4.2 / AC "deploys through the remediation engine (plan → apply → verify)"**: not met. Deploy is a direct synchronous BFF call to the worker, with no plan or verify job.
- **§4.3 / AC "Per-device results appear and update a mapped control"**: per-device rows are stored but not rolled up. Only policy drift feeds controls, and there is no `assetRef = deviceId` (Phase 6 readback row).
- **§4.3 scheduled readback worker**: absent (manual POST only).
- **US-6 / §4.4 drift raises EPIC-009 drift + alert**: no alert, and no EPIC-009 integration.
- **US-5 group-scoped waivers**: `groupId` is ignored (PLAN-B-16).
- **US-7 / §9 `WIN-*` in scope when an endpoint source is enabled**: not implemented, and `sync-scope.json` is unchanged.
- **`BenchmarkRecommendation` entity (recommendationId, title)**: only a `check_id_map_json` per policy plus heuristics. There is no recommendation-level model or per-recommendation device view (`GET .../devices/{deviceId}` is absent).
- **AC "Rollback unassigns every policy the deployment created"**: it also unassigns or deletes pre-existing policies it overwrote (PLAN-B-06).
- **§9 "L1 before L2"**: not enforced.
- **§3.1 file picker import**: JSON paste only.
- **§7 RBAC names** (`benchmarks.*`): implemented as `Intune.Baselines.Read/ReadWrite`, with no manage/deploy split (both map to ReadWrite).
- **Open Q4 STIG**: the "STIG importer" is a provenance label on the generic importer, and GPO-report content cannot be deployed or compared against live Intune.
