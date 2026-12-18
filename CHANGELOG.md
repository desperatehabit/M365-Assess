# Changelog

All notable changes to M365 Assess are documented here. This project uses [Conventional Commits](https://www.conventionalcommits.org/).

## [Unreleased]

### Added
- **Policy template library** (`controls/policy-templates/`, EPIC-046). Twenty policy starter documents that an organization can adopt and adapt: an umbrella information security policy, one policy for each control family (access control, identification and authentication, acceptable use, awareness and training, audit logging, configuration and change management, maintenance, media, personnel, physical protection, risk, security assessment, communications protection, system integrity, contingency and backup, vendor management, data classification), an incident response plan, and a HIPAA privacy, breach notification and sanctions policy. The text is original and ships under the module's MIT license; it is a starting point, not legal advice. `index.json` lists each template's `{{variable}}` placeholders, the `DOC-*` checks it answers, and the CIS Controls v8, CMMC, HIPAA, PCI DSS, NIST SP 800-53, SOC 2 and ISO 27001 controls it documents. The portal's policy pages read this library.
- **Three Intune checks that were in the registry but never emitted**. `Get-IntuneSecurityConfig` now grades `INTUNE-ENROLLMENT-001` (default device limit of 5 or fewer), `INTUNE-SECURITY-001` (an assigned Windows compliance policy that requires BitLocker and Secure Boot) and `INTUNE-UPDATE-001` (an assigned Windows Update ring that defers quality updates 7 days or fewer). The Intune section emits three more rows per run.
- **Remediation script for `INTUNE-FIREWALL-001`**: an Endpoint security firewall policy that turns the firewall on and blocks inbound connections by default for the domain, private and public profiles. Not yet validated against a live tenant.
- **Intune baseline package importer and drift comparer** (`Intune/Import-IntuneBaselinePackage.ps1`, `Intune/Compare-IntuneBaselineDrift.ps1`, EPIC-044). The importer reads a baseline package you supply as a folder, a `.zip`, or a single file: Settings Catalog policy JSON (Microsoft Security Baseline exports, a CIS Intune Build Kit), endpoint security intents, compliance and device configuration policies, and Group Policy report XML. It validates each policy, removes tenant-specific data (ids, timestamps, assignments, scope tags, secrets, references that only resolve in the source tenant), and returns portable policy objects stamped with `sourceKind`, `benchmarkVersion`, `sha256` and `importedAt`. The comparer takes that package and the tenant's live policies as objects and reports each setting as `Aligned`, `Drifted`, `Missing` or `Extra`, in the shape the portal's Intune compare and control findings use. Neither script calls Graph or changes anything, and a zip is read in memory without being extracted. Benchmark content is licensed and is not part of this repository: the scripts ship parsers only, and the test fixtures are synthetic. Both are standalone scripts; no assessment section runs them yet.
- **Read-only network and hypervisor posture collectors** (`Network/Get-HyperVPosture.ps1`, `Network/Get-UniFiPosture.ps1`, `Network/Get-FirewallPosture.ps1`, shared `Network/NetworkPostureHelper.ps1`, EPIC-047). Each returns one report, `{ schemaVersion, collectorKind, collectedAt, devices[], facts[], findings[], warnings[] }`, whose rows match the portal's fleet device, device fact and control finding shapes, so the portal can ingest it without translation.
  - **Hyper-V** (`HYP-PATCH-001`, `HYP-HARDEN-001`, `HYP-VMSEC-001`): host OS support status and newest installed update, BitLocker, Windows Firewall, TPM and workload roles on the host, and Secure Boot and virtual TPM on each virtual machine. Reads the local host, remote hosts over PowerShell remoting, or a saved snapshot.
  - **UniFi** (`NET-FW-PATCH-001`, `WIFI-CORP-001`, `WIFI-GUEST-001`): device firmware and end-of-life status, corporate SSID encryption, and guest SSID VLAN and isolation. Reads a controller with an API key or a local read-only account, or saved site data.
  - **FortiGate and SonicWall** (`NET-WANMGMT-001`, `NET-MFA-001`, `NET-FIPS-001`, `NET-FW-PATCH-001`): management services on WAN interfaces, administrator second factor, FIPS mode and firmware currency. Reads the firewall's REST API, or a FortiGate configuration backup or SonicWall settings export offline.
  - The collectors change nothing on a device. They send GET requests, plus one sign-in and one sign-out request where a device issues a session instead of accepting a key. API keys, passwords, Wi-Fi passphrases and the secrets inside a configuration export are never written to a report, a warning or an error. Administrator accounts are counted, not named. Anything a collector cannot read is reported as `review`, never `pass`.
  - Not yet validated against real devices: the vendor request and response shapes come from vendor documentation, and the tests use synthetic fixtures. The SonicWall API reader carries session caveats described in its help; read them before running it against a production firewall. These are standalone scripts and not an assessment section: they need a target and a credential for each device, so `Invoke-M365Assessment` does not run them.
  - **`Network/Send-NetworkPostureReport.ps1`** sends a saved report to a portal: one request for each device, then one for each fact, to the tenant's fleet device routes. It is the only script in the folder that reaches the portal, and it can only POST to those two routes. It needs a bearer token with the portal's fleet write permission, refuses plain HTTP except to the local machine, supports `-WhatIf`, and reports each row the portal refused without stopping the rest. Findings are not sent; the portal derives them from the facts.
  - The repo's read-only scan (`scripts/Test-CollectorReadOnly.ps1`) now covers `Network/` by default, and CI counts the folder in code coverage.

### Changed
- **Licensed framework text replaced with the project's own titles** (T-1004). The registry synced from CheckID shipped CIS Microsoft 365 Benchmark recommendation titles, check names copied from them, AICPA Trust Services Criteria and COSO headings, and CIS Controls and PCI DSS requirement titles verbatim. They are now short titles written for this project, keyed by the same control IDs: 166 CIS titles, 149 check names, 258 SOC 2 titles, 18 CIS Controls group names and 12 PCI DSS requirement names. The CIS `defaultValue` field, which no code read, is removed. Control IDs, mappings, check logic and the number of checks are unchanged. Reports, the XLSX and the portal show the new names. Remediation script headers, `Remediate/Scripts/INDEX.md` and the remediation triage docs use the new names too.
  - `controls/licensed-text-overlay.json` holds the titles (CIS M365 v6, and v7 ready for the CheckID release that adds it). `scripts/Apply-LicensedTextOverlay.py` applies them; the CheckID sync workflow now runs it before committing, so a sync cannot bring the text back. A new control ID without a title gets a placeholder, and `tests/controls/licensed-text.Tests.ps1` fails until someone adds one.
  - SCF text (the `scf` block and CMMC hand-off questions) is licensed CC BY-ND 4.0, which does not allow modified copies, so it is kept unmodified with attribution.
  - `THIRD-PARTY-LICENSES.md` now covers framework content: CIS, SCF, AICPA, MITRE ATT&CK (license and copyright notice reproduced), PCI DSS, ISO/IEC, ASD Essential Eight and US Government sources. `registry.json` carries a `thirdPartyNotices` block and the affected framework files carry an `attribution` field.
- **`INTUNE-ENCRYPTION-001` and `INTUNE-MOBILECODE-001` remediation scripts write where the assessment reads**. They created a legacy device configuration profile and a custom OMA-URI profile, so the check stayed failing after a successful run. They now create an Endpoint security BitLocker policy and a Settings catalog policy. Parameters are unchanged.
- **`INTUNE-PORTSTORAGE-001` no longer fails every device restriction profile that lacks the block**. When another profile blocks removable storage, a profile without the setting is reported as Info.
- **`INTUNE-AUTODISC-001` reads the MDM user scope**. A scope of All or Some passes. Microsoft Graph serves that policy to delegated sign-ins only, so a certificate (app-only) run still grades from Autopilot profiles, and the remediation script reports Failed there instead of calling Graph.

### Fixed
- **Intune remediation scripts** (the 15 not yet validated, and `INTUNE-SECURITY-001`):
  - A profile name with `&` or `'` produced a broken name filter, so the script could not find its own profile.
  - A response without an `assignments` property was read as assigned.
  - `INTUNE-ENROLLMENT-001` changed a custom device limit restriction instead of the default one.
  - `INTUNE-REMOTEVPN-001` and `INTUNE-VPNCONFIG-001` offered an `azureAD` authentication method that Graph rejects. They gain `-IdentityCertificateProfileId` for certificate authentication.
  - `INTUNE-AUTODISC-001` re-posted groups that were already included.
  - `INTUNE-MOBILEENCRYPT-001` reported compliant without saying that a platform had no policy to change.
- **Cross-platform smoke test teardown error on Windows** when no command stubs had been created.

## [2.14.0] - 2026-11-30

Adds a per-check remediation script library, a gated remediation engine, and check coverage for every CIS Microsoft 365 v6.0.1 recommendation and 86 of 110 CMMC Level 2 practices. Also fixes a set of collector results found wrong while validating a run against a live tenant. Exchange Online and Purview certificate app-only auth now works on Linux and macOS. No breaking changes: the new parameters and parameter sets are additive, and the exported functions are unchanged. The Security and Identity sections request new Graph permissions (see below), so re-run `Grant-M365AssessConsent` after upgrading.

### Added
- **Portal: end-user friendliness overhaul, warm PowerShell worker pool, and directory cache**. Added a pooled persistent PowerShell worker host (`worker-host.ps1` + `worker-pool.ts`, ~898ms cold → ~14ms warm), 2-minute in-memory `DirectoryCache`, shared Entra ID-to-name resolution (`Resolve-DirectoryObject` worker + `POST /v1/tenants/:tenantId/directory/resolve` + `useResolvedDirectoryIds` / `ResolvedEntity*`), 610-entry Microsoft 365 friendly license SKU resolution (`skuNames.ts`), reusable directory pickers (`UserPicker`, `GroupPicker`, `RolePicker`, `DevicePicker`) and `TenantHeaderControl` across portal surfaces, sidebar navigation hierarchy + sticky tooltip fix, and a dark-mode/theme-token sweep across portal components.
- **Portal: remediation control context and Entra group/user pickers** (T-0992). The Remediation page now explains what each automated fix changes, why it should be set, and its security/business impact (from `controls/registry.json` and the remediation scripts' help headers) across "Inputs this plan needs", "Fixes allowed for this tenant", and the action detail drawer. Each required input lists the exact checks that need it with CIS control badges, and inputs expecting Entra group or user object IDs (`AssignToGroupId`, `SecurityGroupId`, `BreakGlassAccountId`, etc.) provide a searchable live directory picker with manual ID fallback. Also fixed `Get-Groups.ps1` to fall back to directory-only properties when app-only Microsoft Graph denies `hideFromAddressLists`.
- **Portal: CIS benchmark worksheet and report** (`/cis-benchmark`, T-0990, see `docs/user/CIS-BENCHMARK.md`). All 139 recommendations of the CIS Microsoft 365 Foundations Benchmark v6.0.1 for a tenant:
  - Each gets one status from the tenant's runs: Pass, Fail, Partial, Not licensed, Not applicable, or Needs an answer where the assessment cannot decide. A Warning counts as not in place.
  - A person can record a decision where the assessment cannot settle it: implemented (checked by hand), not implemented, accepted risk, or not applicable, with the reason, evidence, an owner and a review date. Accepted risk and not applicable need the reason. Controls already settled automatically (Pass, Not licensed, Not applicable) hide the manual form behind a "Record an override" button so operators only fill out what actually needs an answer. When a decision and the latest assessment disagree, the worksheet says so.
  - Before and after: the tenant at a baseline run (the oldest by default) beside the newest result each check has since. Re-running one section updates those recommendations without blanking the rest.
  - The report downloads as Word or CSV, or opens as HTML: summary, results by benchmark section (automatically populated with observed assessment evidence for automated checks), what is still open, accepted risks with reasons, checks made by hand with evidence, not applicable and not licensed.
  - New routes under `/v1/tenants/{id}/cis`; permissions `Compliance.Cis.Read` and `Compliance.Cis.ReadWrite`; migration `0138_cis_worksheet.sql`. Every change to a decision is audited.
- **Eight SharePoint CIS controls are assessed under certificate sign-in** (T-0988). CIS 7.2.2, 7.2.4, 7.2.7, 7.2.8, 7.2.9, 7.2.10, 7.2.11 and 7.3.1 are settings Microsoft Graph does not return, so a certificate run reported them as Review. `Invoke-M365Assessment -SharePointAdminClientId <app>` (with `-SharePointAdminCertificateThumbprint`, or the run's own certificate) reads them from the SharePoint admin site and evaluates them. The app needs the SharePoint application permission `Sites.FullControl.All`, because SharePoint has no read-only permission for these settings; it can be a separate app, and the assessment only reads with it. In the portal every run, scheduled run and verify names the tenant's operator app for this read, and the run still signs in with the reader app. See `docs/user/AUTHENTICATION.md`.
- **Portal: choose which fixes may be applied to each tenant** (T-0987). Which remediations may run was one file on the portal host, covering every tenant. Each tenant now has its own list, chosen on the Remediation page, and it starts empty: nothing is applied to a tenant unless it was ticked for that tenant. Changing the list needs `Remediation.Apply` and is audited. New routes `GET` and `PUT /v1/tenants/{id}/remediation-allowlist`; migration `0137_tenant_remediation_allowlist.sql`. **A tenant that relied on the host file has nothing allowed until its list is set.**
- **Portal: inputs for remediations that need a value from the tenant** (T-0983). About 50 fixes need a value only the tenant can supply, such as the break-glass accounts a Conditional Access policy must leave out. The Remediation page now lists the inputs a plan needs, with how many actions are waiting on each; a value is entered once, stored for the tenant, and sent with every apply. A single check can have its own value. New routes `GET` and `PUT /v1/tenants/{id}/remediation-inputs` and `GET /v1/remediation/plans/{planId}/inputs`; migration `0136_tenant_remediation_inputs.sql`.
- **Remediation script library** (`Remediate/Scripts/<Collector>/<CheckId>.ps1`, #13): one standalone script per scriptable registry check, covering Entra ID, Conditional Access, enterprise applications, Exchange Online, Defender, Compliance, Purview retention, SharePoint/OneDrive, Teams, Forms, Intune, DNS, Power BI, and incident readiness. Every script reads the current state, compares it, and applies the change through `ShouldProcess` (so `-WhatIf` and `-Confirm` work), then verifies the result. Checks with no write API, or that need a decision a script cannot make, are listed in `Remediate/Scripts/coverage.json` with the reason.
- **Gated remediation engine** (`Remediate/`): remediation classification with sub-number stripping (`Resolve-Remediation`), gate evaluation against an audited allowlist (`Test-RemediationGate`, `Get-RemediationAllowlist`), a 62-command validation harness that must pass before apply (`Test-RemediationCommand`), and a typed executor with `-WhatIf` and dry-run (`Invoke-RemediationAction`). A read-only guard in CI keeps collectors from calling mutating cmdlets.
- **Portable Exchange Online and Purview certificate auth (#1009)**: `Invoke-M365Assessment` accepts `-Certificate` (an `X509Certificate2`) or `-CertificatePath` with `-CertificatePassword` (new `AppOnlyCertObject` and `AppOnlyCertFile` parameter sets), so app-only runs work on Linux and macOS, where the Windows certificate store is not available.
- **Microsoft first-party apps are classified separately (#1001)**: the foreign-app checks (`ENTRA-ENTAPP-003/004/005/011`) no longer raise Critical findings for Microsoft first-party service principals, such as Windows Autopatch, that hold privileged Graph permissions by design.
- **`CA-MFA-ADMIN-001` accepts an All Users MFA policy as admin coverage (#1000)**. If that policy excludes users or groups, the check returns Review, because group membership is not resolved and the exclusions could include admins.
- **Portal: CMMC Level 2 questionnaire and System Security Plan** (`/ssp`, see `docs/user/CMMC-SSP.md`):
  - All 110 NIST SP 800-171 Rev. 2 practices. Each gets its status from the tenant's latest run (through the registry's CMMC mappings), from the consultant's recorded answer, or from Microsoft inheritance hints for practices Microsoft covers.
  - The 24 practices no check covers (physical, personnel, training, maintenance, paperwork) carry a specific question and an evidence hint.
  - Answers record status, responsibility (customer / shared / inherited), narrative, evidence references, owner, and planned completion. They are stored per tenant (migration `0135_ssp.sql`) and audited.
  - The SSP downloads as an editable Word document or opens as printable HTML: system description and boundary, every practice with its evidence, a plan of action and milestones, and an approval block. The Word file is generated without new dependencies.
  - New permissions `Compliance.Ssp.Read` and `Compliance.Ssp.ReadWrite`.
  - SPRS score (NIST SP 800-171 DoD Assessment Methodology), shown in the questionnaire header and the SSP: 110 minus the 1/3/5 value of each unmet practice, with partial credit for 3.5.3 and 3.13.11. The SSP flags points from unassessed practices, a missing 3.12.4, and the CMMC Conditional rules (score of 88 or more; only 1-point non-Level 1 practices on the POA&M). The POA&M table shows each gap's points and eligibility.
- **Every CIS Microsoft 365 v6.0.1 recommendation now has a check** (six had a registry mapping but no collector emitting it):
  - `ENTRA-ADMIN-003` (1.1.2, two emergency access accounts) is reported from the `ENTRA-BREAKGLASS-001` detection; CIS requires two, so one account fails.
  - `ENTRA-BREAKGLASS-002` (2.2.1, emergency account sign-ins monitored) passes when an enabled Defender XDR custom detection names a detected break-glass account; otherwise it is Review, because Azure Monitor and Sentinel alerts are not readable. Needs the new `CustomDetection.Read.All` Graph permission.
  - `DEFENDER-CLOUDAPPS-001` (2.4.3) reads the Defender for Cloud Apps service plan; licensed and enabled is Review (the app connector is not readable through Graph), Office 365 Cloud App Security only is Warning, and no or disabled plan is Fail.
  - `ENTRA-SESSION-001` (5.1.2.5) reads `loginPageTextVisibilitySettings.hideKeepMeSignedIn` from company branding; a tenant with no branding shows the prompt and fails.
  - `POWERBI-SERVICEPRINCIPAL-001` (9.1.12) reads the `ServicePrincipalAccessGlobalAPIs` tenant setting; a tenant that does not return it is Review.
  - `SPO-SWAY-001` (1.3.8) is a Review row with the admin center steps: Sway sharing has no API.
- **CMMC L2 automated coverage rises from 77 to 86 of 110 practices.** Six registry checks mapped to CMMC had no collector, and a new local extension covers the host firewall:
  - `ENTRA-SESSIONAUTH-001` (3.13.15) and `ENTRA-CA-SESSIONFREQ-001` (3.13.9) require Conditional Access policies that target All users.
  - New `Intune/Get-IntuneEndpointHardeningConfig.ps1`: `INTUNE-ENCRYPTION-001` (3.8.6, 3.13.16; BitLocker through compliance or Endpoint security disk encryption), `INTUNE-MOBILECODE-001` (3.13.13; PowerShell execution policy AllSigned or RemoteSigned), and the new local extension `INTUNE-FIREWALL-001` (SC.L1-B.1.XI, 3.13.1, 3.13.5, 3.13.6; Windows Firewall on with inbound blocked by default on every profile).
  - `DEFENDER-SECURESCORE-001` (3.11.1, 3.12.1): Secure Score posture, Pass at 70% or more of the achievable score and Warning from 40%.
  - New `Backup/Get-M365BackupConfig.ps1`: `BACKUP-ENABLED-001` (3.8.9), Microsoft 365 Backup enabled with active protection policies.
- The Security section now requests `Organization.Read.All`, `CustomDetection.Read.All`, and `BackupRestore-Configuration.Read.All`, and Identity requests `Organization.Read.All`. Re-run `Grant-M365AssessConsent` to add them.
- **`-BaselineRoot` parameter (#39)**: `Invoke-M365Assessment` and `Export-AssessmentReport` accept the folder that holds `Baselines`, for `-SaveBaseline`, `-CompareBaseline`, `-AutoBaseline`, `-ListBaselines`, and the report trend view. It defaults to `-OutputFolder`, so existing runs are unchanged.
- **Portal: AutoBaseline from the New run dialog (#39)**: a new option runs with `-AutoBaseline` and a per-tenant baseline folder under the portal storage root, so each run compares against the tenant's previous run even though every run has its own output folder.
- **Portal: Open report and nested artifacts (T-0946, #38)**: the run's artifacts list now includes files in the assessment subfolder, shown with their folder. The run page has an Open report button, and HTML artifacts open in the browser under a sandboxing Content-Security-Policy instead of downloading.
- **Bridge JSON findings carry their descriptive fields**: each finding in `_Assessment*.json` now also has `category`, `setting`, `recommendedValue`, `section`, and `collector`. The fields are additive; existing readers ignore them.

### Changed
- **Remediation: the gated executor can run the per-check scripts** (T-0973). A check with no typed binding now resolves to a script binding: its reviewed script under `Remediate/Scripts/`, run by path with bound parameters and `-WhatIf` for a dry run. Nothing is evaluated as a string. A script still runs only when its check is `approved` in the validation matrix and allowlisted.
  - `Get-RemediationCommand` returns `Kind = 'script'` with the script's services, Graph scopes and parameters; `Resolve-Remediation` classifies any check with a binding as `automated` and returns `BindingKind`, `Services` and `ParameterInfo`.
  - `Invoke-RemediationAction -ActionParameters` passes per-tenant inputs (for example a break-glass account id). Undeclared names, missing mandatory values, and values outside a script's allowed set refuse the action before the script starts.
  - A script with nothing to change returns `skipped` with reason `already-compliant`.
  - `Test-RemediationCommand` validates script bindings: the first run must apply and verify, the second must report already-compliant.
  - Remediation scripts return `Evidence`: the before and after values of only the properties they compared.
- **Portal: Check Power BI access** (T-0978). The tenant's Access tab has a button that signs in to Power BI as the reader app and the operator app, reads the Fabric tenant settings, and reports whether the assessment can read them and whether remediation may change them. Change access is worked out from the tenant's settings and the app's group membership; nothing is changed to test it. New route `POST /v1/tenants/{id}/power-bi-access-check`. A tenant that is not set up keeps its connection status.
- **Power BI and Fabric setup instructions** (T-0977). An app registration cannot read or change Power BI tenant settings until a Fabric administrator allows it in each tenant; no consent grants it. New `docs/user/POWER-BI-SETUP.md` has the steps. The portal shows them when onboarding completes and on each tenant's Access tab. The Power BI collector's 403 message and a refused Power BI remediation now name the missing Fabric setting and point to the document.
- **`scripts/Invoke-RemediationValidation.ps1`** (T-0976) validates remediation bindings against a live tenant, signed in as the portal's apply worker, and with `-Record` marks validated checks `approved`. 27 CIS checks are approved from the first run on the test tenant.
- `Invoke-RemediationAction` no longer looks up a tenant credential. The caller connects the services; the executor never signs in.

- **Operator app permissions for the remediation scripts** (T-0975). The `identity` write group now grants the tenant policy and organization settings the per-check scripts change (`Policy.ReadWrite.Authorization`, `Policy.ReadWrite.DeviceConfiguration`, `Policy.ReadWrite.ConsentRequest`, `Policy.ReadWrite.ApplicationConfiguration`, `OrganizationalBranding.ReadWrite.All`, `OrgSettings-Forms.ReadWrite.All`, `AccessReview.ReadWrite.All`), the read permissions those writes depend on, and, behind `-ConfirmDangerous`, `Directory.ReadWrite.All` and `RoleManagement.ReadWrite.Directory`. The `sharepoint` group also grants the SharePoint API's `Sites.FullControl.All`, which SharePoint tenant settings need for app-only access. Re-run `Grant-M365AssessConsent -IncludeWritePermissions` to add them. The operator app is never given `Application.ReadWrite.All`, `AppRoleAssignment.ReadWrite.All` or `DelegatedPermissionGrant.ReadWrite.All`.
- **Every collector uses one shared `Add-Setting` (#990)**, defined in `SecurityConfigHelper.ps1`. About 34 collectors had their own copy.
- **The orchestrator builds a `RunContext`** and passes it to `Connect-RequiredService`, which replaces script-scoped connection state. A compatibility shim keeps the old call shape working.
- **Report: the Critical exposure section moved below Secure Score and no longer has a frameworks column (#991, #992).**
- **Babel 8**, with the classic JSX runtime pinned, so the inlined report script still renders without a bundler (#1007).

### Fixed
- **Teams Access app-only read, cloud-only NotApplicable status, and Accept Risk undo** (T-0994). `Get-TeamsAccessReport.ps1` (`21-Teams-Access`) now declares `AppOnlyServices = @('Teams')` and reads guest access, third-party app policy, and sideloading settings via Teams PowerShell (`Get-Cs*`) and `/v1.0/groupSettings` under certificate auth instead of skipping. On cloud-only tenants, `ENTRA-PASSWORD-005` (Password Protection On-Premises, CIS 5.2.3.3) and `ENTRA-HYBRID-001` (Password Hash Sync, CIS 5.1.8.1) now emit `NotApplicable` instead of `Info` so they do not count against CIS or run compliance scores. In the Run Detail findings view (`RunDetailTabs`), `Info`, `NotApplicable`, `NotLicensed`, `Skipped`, and `Unknown` findings display a neutral `No action` badge without Remediate/Accept risk actions, non-evaluated statuses are excluded from framework rollups, and operators can now click **Undo accept risk** / **Reopen** in the finding drawer to clear a manual mark.
- **Four CIS controls are assessed instead of always reporting Review** (T-0991). `ENTRA-DEVICE-006` (CIS 5.1.4.6, BitLocker key recovery), `ENTRA-PERUSER-001` (5.1.2.1, per-user MFA), `ENTRA-ORGSETTING-002` (1.3.5, Forms internal phishing protection) and `ENTRA-ORGSETTING-003` (1.3.7, third-party storage in Microsoft 365 on the web) emitted a fixed Review without reading anything. Each now reads the setting from Microsoft Graph and reports Pass or Fail; a read that fails keeps Review. Per-user MFA is read one user at a time, up to 1,000 users. A tenant that never changed the third-party storage setting now fails 1.3.7, because the default allows it.
- **Verification-code reauthentication is assessed and fixed at 15 days** (T-0988). `SPO-SHARING-006` (CIS 7.2.10) passed at 30 days and its remediation script set 30. CIS asks for 15 days or less; the check and the script now use 15. A tenant set to between 16 and 30 days changes from Pass to Warning.
- **A run without the Tenant section writes its findings export** (T-0989). `_Assessment*.json` took the tenant id from the Tenant section's output. A run of other sections had none, the export failed with only a console warning, and the portal then marked the run failed with "the assessment wrote no findings export". The export now uses the tenant the run was given.
- **User consent no longer fails on a tenant that has it turned off** (T-0986). `ENTRA-CONSENT-001` (CIS 5.1.5.1) passed only when the tenant's permission-grant list was empty. The list also holds the Teams resource-specific consent entries most tenants have, so a correctly configured tenant failed. Only the "for self" grants count now.
- **Password protection checks read the tenant's real settings** (T-0984). The checks read directory settings from `/v1.0/settings`, which does not exist, and took the resulting error to mean "using Entra defaults", so the custom banned password check (CIS 5.2.3.2) was Info on every tenant. They now read `/v1.0/groupSettings`, and a failed read is Review with the error. The two banned-password remediation scripts write the value names the template defines.
- **Fabric Administrator is covered under its real role id** (T-0985). The administrator-role list used an id no role has, so admin-role Conditional Access policies were refused on creation and a policy covering Fabric Administrator was not recognised.
- **Remediation script and typed-binding fixes from live validation** (T-0976). `SPO-SHARING-008` now sets `-WhoCanShareAuthenticatedGuestAllowList` on `Set-SPOTenant` instead of the nonexistent `-GuestSharingGroupAllowListInTenantByPrincipalIdentity`; `ENTRA-GROUP-002` guards against `$null` before counting dynamic guest groups so an empty tenant is no longer reported as already compliant; 12 Intune/Defender policy scripts wrap single-group `assignments` as an array before JSON serialization; `ENTRA-GUEST-001` and `ENTRA-GUEST-002` typed bindings call Graph via `Invoke-MgGraphRequest` and wait for directory propagation. 126 of 149 CIS remediation bindings are now approved.
- **Remediation steps wait for a change to show** (T-0976). A step re-read at once and reported failure when the service still returned the old value, and several changes to the same policy in a row could lose one. Steps now re-read after 3, 7, 15 and 30 seconds before reporting a failed verify, and a change has to hold on two more reads before the step is done (`M365ASSESS_REMEDIATION_VERIFY_WAITS` changes the waits). Conditional Access and idle-timeout lookups check again before treating an object as absent, so a second run does not create a duplicate. A refused change now includes the service's error code and message.
- **Remediation scripts that wrote properties the API does not have** (T-0976): Forms phishing scan and Bing image search, and the Entra "registering user is local administrator" setting.
- **Remediations that offer a choice can run** (T-0983). A script with alternative inputs (an allow list or a block list; one group or all users) had every alternative treated as required, so it was refused whichever one was supplied. Exactly one is now required. 14 scripts are affected.
- **Applying or verifying a remediation keeps the plan's details** (T-0983). The apply result replaced what the plan recorded about an action, and the verify result replaced the apply result. They are now merged.
- **Teams checks run under certificate sign-in** (T-0982). The Teams Graph endpoints reject app-only tokens, so a certificate run reported all Teams checks as Skipped. Those runs now read Teams through Teams PowerShell: install the optional `MicrosoftTeams` module where the assessment runs and give the app the Global Reader or Teams Administrator role. 17 CIS section 8 recommendations are evaluated, including two Graph could never read (third-party app permission policy, 8.4.1, and "report a security concern", 8.6.1). Without the module the checks stay Skipped and the reason says what to install. Delegated runs are unchanged. `Connect-Service` accepts `-Service Teams`.
- **CIS 8.2.4 is assessed as the trial-tenant setting** (T-0981). `TEAMS-EXTACCESS-004` evaluated the retired Skype consumer setting and passed on every tenant. It now evaluates `ExternalAccessWithTrialTenants` and reports Review when the source does not return it.
- **Teams remediation for CIS 8.2.4 sets the trial-tenant setting** (T-0976). `TEAMS-EXTACCESS-004` set `AllowPublicUsers`, the Skype consumer setting, which is no longer a property of the tenant federation configuration. It now sets `ExternalAccessWithTrialTenants = 'Blocked'`, the v6.0.1 recommendation. The assessment check still evaluates the old setting (T-0981).
- **Power BI checks read the right Fabric settings** (T-0979). Six of the twelve CIS section 9 checks looked up setting names the Fabric admin API does not return, so they could only report Review; they now use the real names (`PublishToWeb`, `RScriptVisual`, `EimInformationProtectionEdit`, `EnableDatasetInPlaceSharing`, `ServicePrincipalAccessPermissionAPIs`, `AllowServicePrincipalsCreateAndUseProfiles`). 9.1.1, 9.1.2 and 9.1.3 read the setting CIS names instead of a neighbouring one. A setting enabled only for specific security groups now passes where CIS accepts it, and the current value says which groups. The 26 Power BI remediation scripts use the same names, read the Fabric endpoint instead of the retired Power BI path, leave a group-scoped setting alone, run under strict mode, and wait and retry when Fabric throttles.
- **Priority account protection is gated on Defender for Office 365 Plan 2** (T-0980). `DEFENDER-PRIORITY-001` and `DEFENDER-PRIORITY-002` were gated on Plan 1, so a Business Premium tenant was told to fix a control it cannot license.
- **Remediation licence gate** (T-0976). A plan marked every licence-gated check `license-missing` on every tenant, and an apply checked no licence at all. The gate now reads the plans a check needs from `licensing-overlay.json`, does not gate a check the overlay does not list, and does not block when the tenant's plans are unknown. The apply worker reads the tenant's active service plans and supplies them.
- **Remediation scripts: Exchange Online organization customization** (T-0976). A tenant that has never been customized refuses changes to default Exchange policies. A script step now runs `Enable-OrganizationCustomization` when a change is refused for that reason, retries once, and reports it. Not run on a dry run.
- **Portal: the Teams worker sign-in returned an array instead of the session** (T-0976), which failed any worker running in strict mode.
- **Portal: verifying a remediation marked a correct change as failed** (T-0974). The verify worker never ran the section assessment and never read its findings, so every verify ended as "finding not re-collected", set the action to failed, and raised an alert. It now re-runs the section the way an assessment run does and reads the finding. A verify that cannot look reports `verify-unavailable` and leaves the action's state alone.
- **Portal: a gated remediation apply could not change a tenant** (T-0973). The worker ignored the allowlist file, a real apply threw in the non-interactive worker host, the executor failed resolving a credential, and the apply job carried no caller for the RBAC gate. The apply worker also connected Microsoft Graph only; it now connects the services the approved actions need (Exchange Online, Security & Compliance, SharePoint Online, Teams, Power BI).
- **Portal errors say why a worker failed** (T-0961): a failed PowerShell worker used to surface only where the error was thrown ("Invoke-MgGraphRequest: …\Get-SharePointSites.ps1:237:21"). The portal now shows the reason: for a Graph failure, the status, Graph's message and the request, for example "400 Bad Request: Parsing OData Select and Expand failed: Could not find a property named 'sharingCapability' … [GET …] (at Get-SharePointSites.ps1:237)".
- **Portal baseline catalog and Secure Score no longer return 500** (T-0962): the BFF build compiled TypeScript but never copied its JSON data files into `dist`, which is what the portal runs. `npm run build` now copies them, and a missing catalog file is reported as missing instead of "not valid JSON".
- **Portal SharePoint site list loads** (T-0963): the site list asked Graph for `sharingCapability` and `sensitivityLabel`, which a site does not have, and checked each site for a team with a `/sites/{id}/team` call Graph does not support. All three gave 400, so the SharePoint sites, sharing report, permissions report and external users pages failed. Team sites and their sensitivity labels now come from the site's Microsoft 365 group. Per-site sharing is shown as unknown, because Graph does not expose it, and the last-activity date is ISO 8601 instead of a local-format string.
- **Portal run progress moves during a run** (T-0943): the assessment now reports each section's start and outcome to an optional host hook (`Invoke-M365AssessProgressHook`), and the portal worker turns these into live progress events. The Runs list shows `n / N sections` as the run advances and refreshes while a run is active, and the run detail Progress tab names the running section. After the run, each section keeps its live timing and takes its final status (including partial) from the summary. A standalone run with no hook is unchanged.
- **DLP checks no longer count simulation-mode policies as enforced** (T-0954): `COMPLIANCE-DLP-001` counts a policy only when its `Mode` is `Enable` and lists simulation-mode policies separately ("2 enforced, 1 in simulation (of 3 total)"). It reports `Warning` when policies exist only in simulation. `COMPLIANCE-DLP-002` (Teams) and `COMPLIANCE-DLP-003` (workload coverage) count enforced policies only.
- **Clearer status and wording for four checks** (T-0956):
  - `DNS-SPF-001`, `DNS-DKIM-001` and `DNS-DMARC-001` report `Info` (not applicable) for a tenant with only `*.onmicrosoft.com` domains, instead of `Review`. They stay `Review`, worded "Accepted domains could not be read", when the domain list could not be read.
  - `CA-EXCLUSION-001` reports `Info` when no Conditional Access policy is enabled but security defaults are on.
  - `ENTRA-SOD-001` states why it failed ("No Privileged Role Administrator assigned"), not only the counts.
  - `ENTRA-PASSWORD-005` reports `Info`, "using Entra defaults", when no directory settings exist, matching `ENTRA-PASSWORD-002`. Its cloud-only "not applicable" result now works. Before, it depended on data that a later collector file loads, so it never fired.
- **Portal onboarding names the tenant after the organization, not the app registration** (T-0947): `Grant-M365AssessConsent` now also returns `OrganizationDisplayName`, `DefaultDomain` and `InitialDomain`, read from `/v1.0/organization` during consent. When the operator leaves the name blank, the portal uses the organization's name (falling back to the tenant ID) and fills both domains. Re-onboarding repairs a tenant previously named `M365-Assess-Reader`.
- **SOC 2 Graph failures say what went wrong** (T-0948): a failed Graph request in the SOC 2 collectors used to report only the request URL. It now reports the HTTP status, Graph's error message and the request, all on one line, for example "403 Forbidden: Unauthorized request - Account is not provisioned. [GET …]". When Graph says a role is missing, the message also names the permission to grant: `SecurityAlert.Read.All` for the alert checks, `IdentityRiskEvent.Read.All` for risk detections. The new `Common/Format-GraphError.ps1` helper does the formatting.
- **A missing ActiveDirectory module is reported once** (T-0949): the assessment checks for the module once, before the ActiveDirectory section runs. Without it, the section's collectors are recorded as skipped with a single issue, instead of four identical ones. The portal's New Run dialog marks ActiveDirectory as not available in the portal (the worker host has no RSAT), and "Select All" leaves it out.
- **Bridge JSON `frameworks` is always an array**: a finding mapped to exactly one framework was written as a bare string. Framework ids are now sorted and the domain summary counts keep a fixed key order, so the file no longer changes between identical runs.
- **Collector checks that could not pass after a correct remediation**:
  - `EXO-ADDINS-001` no longer treats the baseline `MyBaseOptions` role as an add-in role. It now flags only the Marketplace, Custom, and ReadWriteMailbox add-in roles.
  - `ENTRA-CONSENT-003` matches the prefixed policy ids Graph returns (`ManagePermissionGrantsForSelf.microsoft-user-default-low`), so the verified-publisher setting can pass.
  - `CA-INTUNE-001` reads `signInFrequency.frequencyInterval = 'everyTime'` (Graph leaves `type` null). It also no longer throws, and drops the row, when an enabled policy has no applications condition.
  - `INTUNE-REMOTEVPN-001` reads `enableAlwaysOn` on `windows10VpnConfiguration` and keeps `alwaysOn` as a fallback.
  - `INTUNE-MOBILEENCRYPT-001` evaluates iOS policies on `passcodeRequired`. iOS compliance policies have no `storageRequireEncryption`, because iOS encrypts storage whenever a passcode is set.
  - `INTUNE-COMPLIANCE-001` now evaluates `secureByDefault` ("mark devices with no compliance policy as not compliant"). Before, it passed on the check-in threshold alone. A threshold over 30 days still lowers the result to Warning.
  - `SPO-SYNC-001` and `SPO-ACCESS-002` read the Graph v1.0 property `isUnmanagedSyncAppForTenantRestricted` and keep the old key as a fallback.
- **Single-item Graph results were counted as hashtables (#30)**. `$x = if (...) { @($r['value']) } else { @() }` unrolled a one-item array to the item itself, so `.Count` returned the number of keys and `[0]` did a key lookup. With one Global Admin, `ENTRA-CLOUDADMIN-001` reported "All 4 GA accounts are cloud-only", and `ENTRA-HYBRID-001` reported "Organization data not available". 22 sites are fixed, and a Pester guard now fails on the pattern.
- **App registration secrets and certificates were never evaluated (#34)**: `ENTRA-ENTAPP-001/012/013/014/018` read credentials from service principals only. Secrets and certificates are normally added to the app registration, so an expired or secret-only app registration was never flagged. The checks now evaluate both object types and name the object that holds each credential. `ENTRA-ENTAPP-018` reads that object's owners and skips Microsoft first-party service principals, which cannot be given owners.
- **`DEFENDER-ZAP-001` always reported NotLicensed (#35)**: it read `ZapEnabled` from `Get-AtpPolicyForO365`, which has no such property. Teams ZAP is now read from `Get-TeamsProtectionPolicy`. The portal Defender status worker had the same read and reported ZAP as off on every tenant. The ZAP remediation script called a parameter that does not exist and now uses `Set-TeamsProtectionPolicy`.
- **`COMPLIANCE-COMMS-001` could never run (#35)**: it looked for `Get-CommunicationCompliancePolicy`, which Security & Compliance PowerShell does not have, so every tenant got Review. It now reads `Get-SupervisoryReviewPolicyV2`.
- **The Exchange & Purview write group assigned Security Operator (#36)**: the operator role map labelled the Security Operator template id as "eDiscovery Manager", which is a Purview role group, not an Entra directory role. The operator app got Security Operator and no Purview role, so Purview remediation could not run. The group now assigns Compliance Administrator. A `-ReplaceWriteGroups` run removes the stray Security Operator assignment from existing operator apps.
- **Portal: artifact downloads and the run progress stream returned 500 (#38)**: both wrote an audit event with `source: "bff"`, which the `audit_events` table does not allow. They now record `source: "request"`.
- **Report: a blocked `localStorage` no longer breaks the theme toggle (#38)**: the theme save is wrapped so the report renders when browser storage throws, such as in the portal's sandboxed viewer.
- **`ENTRA-DEVICE-004` always passed (#31)**: it read a property that `deviceRegistrationPolicy` does not return. It now evaluates `azureADJoin.localAdmins.registeringUsers`: None is Pass, Selected is Review, and All is Fail.
- **Partial, skipped, or failed collectors no longer throw (#26)**: `Write-CollectorOutcome` was called with `-Issues` instead of `-IssueList`, so a non-Complete outcome threw instead of being logged. Skipped findings now also appear in the HTML report and the XLSX.
- **SOC 2 alert and risk-detection checks request their permissions (#26)**: the SOC 2 section now requests `SecurityAlert.Read.All` and `IdentityRiskEvent.Read.All`.
- **Exchange Online and Purview connect to the right organization**: `-Organization` was given the tenant GUID, so 10 collectors never ran. It is now resolved to the tenant's initial `*.onmicrosoft.com` domain.
- **Unverifiable settings return Review, not a guessed Pass or Fail**: the Forms and SharePoint collectors read both the documented and the legacy property names, and return Review when neither is present. Power BI uses the Fabric admin tenant-settings API and reports a collector-health row (`POWERBI-COLLECTOR-000`) when that read fails. Unlicensed checks are gated as NotLicensed.
- **Authenticator fatigue and system-preferred MFA no longer fail on enforced defaults (#998, #999)**: Graph omits `numberMatchingRequiredState` once number matching is enforced tenant-wide, and omits `systemCredentialPreferences` at the default-on state. Missing values are now read as compliant.
- **Null `grantControls` no longer stops the Conditional Access checks (#1010).**
- **Power BI no longer writes the credential to a temporary script file.**
- **`Grant-M365AssessConsent` works on Windows with Graph SDK 2.34+**: it signs in through WAM in a visible window. It also resumes an existing app registration from the certificate store, not only from a PFX file. Exchange role groups that are partner-managed, or still replicating to domain controllers, are now a warning instead of a failure.

## [2.13.0] - 2026-06-13

Completes the **Sovereign Cloud** milestone. Running M365 Assess against GCC High was verified end-to-end against a real tenant, and the collectors that failed there were corrected at the source: where a working v1.0 API existed it is now used, and where an endpoint genuinely does not exist in the sovereign cloud the dependent checks emit `Skipped` instead of vanishing. A few report bugs surfaced alongside the sovereign work are fixed, and the docs (README, GCC High setup, architecture diagrams) are refreshed. No breaking API changes.

### Fixed
- **PIM role-policy checks now use the v1.0 API in GCC High (#978)**: the previous `/beta/policies/roleManagementPolicies` call returned `400 MissingProvider` in GCC High. The collector now queries `/v1.0/policies/roleManagementPolicyAssignments` filtered by `roleDefinitionId` with `$expand=policy($expand=rules)`, returning real Pass/Fail. Verified live on GCC High.
- **Power BI connects in GCC High (#943)**: `Connect-PowerBIServiceAccount` is now called with `-Environment USGovHigh` (mapped from `-M365Environment`), and `M365Environment` is threaded into the isolated Power BI child process so the routing actually takes effect across the process boundary. This clears the WAM `IncorrectConfiguration` / redirect-URI error with no Azure portal change. Verified live (12 items collected).
- **Forms and Teams sovereign-cloud gaps emit `Skipped` instead of disappearing (#941, #940)**: the Forms settings endpoint and the two beta Teams endpoints (`teamsClientConfiguration`, `teamsMeetingPolicy`) have no v1.0 equivalent and return `400` in GCC High. Their dependent checks (1 Forms + 6 Teams external/client + 9 Teams meeting-policy) now emit `Skipped` with a clear "not available in this cloud" message and appear in the report's not-assessed group.
- **Teams license gate recognizes sovereign service plans (#940)**: the gate previously checked the commercial `TEAMS1` plan plus a GUID that is actually `WHITEBOARD_PLAN3`, so Teams checks were silently skipped on every government tenant. It now matches `TEAMS_GOV`, `TEAMS_AR_GCCHIGH`, and `TEAMS_AR_DOD` (verified against Microsoft's licensing reference).
- **Compliance licensing overlay uses real service-plan names (#980)**: `COMPLIANCE-DLP-002`, `COMPLIANCE-LABELS-002`, and `COMPLIANCE-COMMS-001` were gated on a SKU id, a nonexistent plan name, and a retired plan name, so they false-skipped (DLP-002 on every cloud). The overlay now also accepts `COMMUNICATIONS_DLP`, `RMS_S_PREMIUM2`/`MIP_S_CLP2`, and `MICROSOFT_COMMUNICATION_COMPLIANCE`.
- **Hardcoded `graph.microsoft.com` URIs replaced with relative paths (#945)** so requests route to `graph.microsoft.us` in sovereign clouds.
- **Secure Score confirmed working in GCC High (#939)** on v2.12.0+; no graceful-degradation change was needed.
- **Posture score card no longer renders `NaN` (#967)**: `Posture()` guards `score` and the peer-average with `Number.isFinite` and shows an "unavailable" message when Secure Score data is absent.
- **Removed the no-op License-Adjusted scoring tab (#966)**: it was dead code (its `NotLicensed` filter never differed from Security Risk) and always showed an identical number. Redesign tracked in #976.
- **"Critical exposure" report section revived (#968)**: the curated critical-exposure analysis (privileged account exposure, Conditional Access exclusions, dangerous Graph permissions, audit-trail gaps) had been silently dead since the registry was re-prefixed - its React component was never mounted and its filter matched a `'Stryker Readiness'` domain the pipeline never produces. It now renders from a `criticalExposure` flag on each finding, mounts after the Overview, and gains a Sidebar nav entry. The "Stryker" codename is dropped in favor of plain "Critical exposure"; the flag accepts both the legacy and renamed collector ids so the upstream CheckID rename syncs with no report change.
- **HIPAA framework coverage matched nothing (#918 review)**: `hipaa.json` criteria keys carried a section sign (`§164.306`) that never matched the registry's bare controlIds (`164.306`), so every HIPAA finding fell through as uncovered. Keys are now bare CFR numbers and the file is fully ASCII.

### Documentation
- **GCC High setup guide (#944)**: new `docs/user/GCC-HIGH-SETUP.md` covering app registration at `portal.azure.us`, consent, Power BI routing, and the known sovereign gaps; the sovereign-cloud support matrix is refreshed to the verified state.
- **README trimmed to a landing page (#923)**: 479 to 126 lines; the section catalogue, full parameter reference, connection profiles, module management, and standalone-script usage moved to `docs/user/RUN.md`, and the stale "What's New" block is replaced with a CHANGELOG link.
- **Architecture diagrams refreshed (#918)**: the four Mermaid diagrams in `docs/diagrams/` are corrected to the current code (check count 292, 15 frameworks, `SPO-*` prefix, dead ScubaGear references pruned) with the baseline/drift and local-extension-preservation flows added.

## [2.12.0] - 2026-06-12

Completes the **Report Clarity & Executive Briefing** milestone and advances **Trust at Scale**. The report now opens with a decision-maker Executive Briefing, summary visuals speak plain English, the shipped registry is partitioned to what the tool actually assesses (with CI-enforced generated statistics), every check carries an explicit severity rating, large tenants get complete Graph collections via pagination/throttling retry, and EXO 3.8+ installs no longer have to be uninstalled to run an assessment. No breaking API changes.

### Added
- **`Invoke-SafeGraphRequest` — Graph pagination + throttling retry (#952)** — new shared helper in `Common/` that follows `@odata.nextLink` until collections are exhausted (bounded by a page cap that warns instead of truncating silently) and retries 429/503/504 responses with Retry-After-aware exponential backoff. First migrations: `Get-EntAppSecurityConfig` (replaces five hand-rolled pagination loops), the Stryker risky-apps query, and the Conditional Access policy fetch — tenants beyond one Graph page of apps/service principals/grants/policies now get complete results. Remaining call sites migrate incrementally under #952.
- **Executive Briefing first screen (#963)**: the report now opens with a compliance-led briefing built for decision-makers. A verdict card answers "are we compliant?" for the headline framework (readiness label, donut, plain-English coverage sentence with a quick-win projection, framework switcher chips), three stat tiles cover actionable criticals / quick wins / Microsoft Secure Score (demoted from hero), and a "What to do first" list deep-links the top Now-lane actions into the findings table. No CheckIDs, status vocabulary, or unexpanded acronyms appear on this screen. The old critical banner is superseded by the "Needs attention now" tile.
- **`-HeadlineFramework` parameter (#963)**: sets which framework(s) headline the Executive Briefing (tab-completes from `controls/frameworks/*.json`; unknown ids fail fast with the valid list). Defaults to CIS Microsoft 365. The FrameworkQuilt opens on the same headline framework so both sections tell one story. `REPORT_DATA` gains `headlineFrameworks` and `assessedAt`.
- **Generated registry statistics with CI drift gate** — public check counts and framework coverage numbers are now generated from `controls/registry.json` by `scripts/Build-RegistryStats.ps1` into marker blocks in README.md, `controls/README.md`, and `docs/user/COMPLIANCE.md`, plus a new fully-generated `docs/reference/COVERAGE.md` (per-framework mapping coverage, CISA SCuBA product-pillar coverage, per-collector counts, severity-rating and learn-more completeness). A new "Registry stats in sync" CI quality gate runs the script with `-Check` and fails any PR that changes registry data without regenerating the docs — hand-typed check counts can no longer drift from the shipped registry.

### Changed
- **EXO 3.8.0+ no longer needs to be uninstalled — side-by-side version pinning (#231)** — the module helper previously force-uninstalled ALL ExchangeOnlineManagement versions before installing 3.7.1, breaking other tooling that needs newer EXO. Now: if any compatible (< 3.8.0) version is installed alongside a newer one, the gate passes and `Connect-Service` pins the session import to it (`Import-Module -RequiredVersion`); when no compatible version exists, the repair installs 3.7.1 **side-by-side** without touching newer versions. The upstream MSAL conflict (msgraph-sdk-powershell#3576) remains unfixed as of EXO 3.10.0, so the < 3.8.0 session requirement itself is unchanged.
- **All 292 checks now carry explicit severity ratings (#956)** — the 86 checks that silently displayed the `Medium` fallback are now rated in `risk-severity.json`, seeded from the upstream CheckID `impactRating.severity` (38 High, 42 Medium, 2 Critical, 2 Low, 2 Info) and marked as seeded for future M365-context curation; the curated-vs-seeded rubric is documented in `controls/README.md`. **`-QuickScan` selects ~40 more checks** than before (the seeded Critical/High additions) — runtime grows accordingly. COVERAGE.md now reports severity completeness at 292 of 292.
- **Report clarity pass (#962)**: summary visuals now group Skipped/Unknown/NotApplicable/NotLicensed as one muted "Not assessed" bucket (donut, framework bars, domain cards, conditional KPI tile); the findings table, filter chips, and appendix keep the full nine-status vocabulary. CheckID column ships hidden by default (re-enable via Columns). New "How to read this table" legend with one-sentence tooltips on every status badge. Number formats standardized to "N of M". Jargon sweep: PIM/SPF/DKIM/DMARC expanded on first use, plain-language scoring blurbs, "Targeted" eyebrow renamed "Critical exposure".
- **Registry partitioned to M365 collector scope** — `controls/registry.json` previously carried the entire upstream CheckID registry, including 814 Windows-endpoint (`WIN-*`) and Azure-subscription (`AZ-*`) checks that no collector in this module can emit. The registry is now filtered to the 15 M365 collector families declared in the new `controls/sync-scope.json` (292 checks, including the 5 local extensions), shrinking the shipped registry from ~7.0 MB to ~3.0 MB and making every check count and framework statistic reflect what the tool actually assesses. The `sync-checkid` workflow applies the same partition on every upstream sync; out-of-scope content remains available in the upstream CheckID release. `Import-ControlRegistry` enforces the scope at load time as defense-in-depth and warns if an unpartitioned registry is detected.
- **Registry entries now expose `severityRated`** — `Import-ControlRegistry` marks whether a check's `riskSeverity` came from an explicit rating in `risk-severity.json` (`$true`) or is the `Medium` fallback (`$false`), so downstream consumers can distinguish rated findings from defaulted ones. Display behavior is unchanged; 206 of 292 checks currently carry explicit ratings.

### Fixed
- **NaN counts for not-assessed statuses in framework math (#962)**: `buildFrameworkData` incremented count keys it never initialised for the four exotic statuses, producing `NaN` and a silent donut gap. Counting now routes through one `summaryBucket()` helper.
- **Mismatched denominators in two KPI hints (#962)**: the Fails KPI hint said "of all checks" and the SharePoint pass-rate hint counted unscored checks, while their bars used the scored-check denominator. Both now say "of N scored checks".
- **Framework group keys rendered as raw codes in the framework breakdown (#948)** — several framework group maps were missing labels for groups the registry maps checks into, so those groups displayed the bare section number/prefix as the group name: `cis-m365-v6.json` sections `4` (Intune) and `9` (Fabric / Power BI), `cisa-scuba.json` service `MS.INTUNE`, `hipaa.json` the ten Breach Notification + Privacy Rule sections added by the CheckID v3.4.0 sync (#912), and `iso-27002.json` groups `9`/`10` (ISO 27001 management-clause ids that leak in via the upstream 27001/27002 mapping conflation, #871 — labels mirror `iso-27001.json` and can be dropped when upstream diverges the mappings). A new regression test cross-checks every group key derivable from registry controlIds against each framework's group map so a registry sync can no longer reintroduce unlabeled groups silently.
- **Stale check counts in docs** — `docs/user/COMPLIANCE.md` cited three conflicting registry sizes (294, 1106, and 270); all now state the real M365-scoped count (292). The Metadata-Consistency test that guards the COMPLIANCE.md count pointed at a file location retired in the #906 docs consolidation and silently skipped; it now checks `docs/user/COMPLIANCE.md` and actually enforces the count. The registry-integrity suite gained a test that fails if an unpartitioned registry is ever committed, and the valid-collector test now derives its allowlist from `controls/sync-scope.json` instead of a hardcoded copy.

## [2.11.0] - 2026-05-01

The **Data Quality & Accuracy** milestone — 29 of 30 issues closed (#871 stays blocked on upstream CheckID/SCF). No breaking API changes. Ships several new findings-table capabilities, three research/spec decision artifacts, a misleading-check fix (SSPR semantic mismatch), and the CheckID v3.4.0 registry refresh.

### Added
- **Sequence column + filter chips on findings table (#898)** — the Now/Next/Later/Done lane is now visible as a colour-coded pill column in the findings table, with filter chips above the table that slice to a single lane. Makes the table self-sufficient for "show me my Now lane" workflows that previously required the Roadmap section.
- **Copy-finding-as-markdown button (#901)** — per-row Copy button serializes the finding (title, status, recommendation, remediation) to a markdown summary on the clipboard. Designed for fast handoff into tickets or email.
- **Truncated check-id with hover-tooltip in finding-detail (#900)** — long `controlId` values now ellipsis-truncate with the full value available on hover via `title` attribute, tightening the layout without losing information.
- **REPORT-USER-GUIDE.md (#897, #904)** — comprehensive walkthrough of the HTML report's interactive features: edit mode, finalize, hide blocks, framework quilt, roadmap lanes, and theme switcher. The missing user-facing companion to `REPORT-INTERNALS.md`.
- **Roadmap-vs-findings-table hybrid decision (#899)** — `docs/research/roadmap-vs-findings-table.md` sets the v3.0 trajectory: Roadmap stays as a presentation-mode view, interactive capabilities migrate into the findings table, Roadmap goes view-only at v3.0.
- **Owner / Ticket Phase 5 spec (#903)** — `docs/specs/2026-04-30-owner-ticket-interaction.md` locks down v1/v2 split for the 7 open design questions blocking #863 Phase 5 (free-form owner, single-owner-per-finding, ticket status as free-form dropdown, inline overlay edit, hide on Pass, persistence-on-hide, schemaVersion: 2).
- **Remediation-path rot decision (#879)** — `docs/research/remediation-path-rot-decision.md` chooses Option A: prefer Microsoft Learn URLs over hardcoded admin-center breadcrumb paths as the primary remediation surface. Implementation phases tracked separately.

### Changed
- **CheckID v3.4.0 registry sync (#912)** — 200+ control updates, expanded HIPAA coverage to all three Subparts (C Security, D Breach Notification, E Privacy Rule). Local framework taxonomy declarations restored after the sync stripped them; #914 tracks making the sync script preserve them going forward.
- **Aggressive docs consolidation (#905, #906, #907, #910)** — folder restructure + 19 stub redirects from the v2.10.x docs cleanup, plus a full module install matrix added to QUICKSTART covering all required Microsoft Graph submodules + EXO + SPO + Teams + PnP per OS.
- **Microsoft Secure Score panel disclaimer** — small italic note at the foot of the score card explaining that Microsoft refreshes the score on a delay (up to 24 hours) and that the value shown reflects Microsoft's last published value at assessment time, not the live tenant state. Surfaced during v2.11.0 live-test as a credibility / expectation-setting gap.

### Fixed
- **ENTRA-SSPR-001 collector measured the wrong setting (#878)** — was reading `/policies/authenticationMethodsPolicy.registrationEnforcement.authenticationMethodsRegistrationCampaign` (the MFA Registration Campaign) and labeling it as SSPR enablement. The legacy "Self service password reset enabled" (None / Selected / All) toggle is not exposed by Microsoft Graph as of the 2026-04 audit. Collector now emits `Status=Review` with a manual-verify instruction pointing at the current Entra admin center path and the canonical MS Learn enablement walkthrough. Setting name realigned to the upstream registry entry. Filed CheckID upstream issue (Galvnyz/CheckID#399) for the registry's stale `remediation.portal.path` and missing manual-only signal.
- **Quality Gates "Permissions matrix in sync" gate (#911)** — `docs/PERMISSIONS.md` was moved to `docs/reference/PERMISSIONS.md` in #906 but `scripts/Build-PermissionsMatrix.ps1`'s default `-OutputPath` was not updated; CI's `-Check` step started failing on every PR. Updated default + regenerated the doc.

## [2.10.1] - 2026-04-30

Patch release. Four collector data-quality bugs surfaced during v2.10.0 live-test, plus the #845 taxonomy closeout. No breaking API changes. Sets the stage for v2.11.0 — Data Quality & Accuracy milestone, which covers the broader collector audit work surfaced this sprint (#878 SSPR semantic mismatch, #879 remediation-path rot, #886 PIM logic bug, #888 break-glass duplication, #884 Review/Unknown/Skipped audit).

### Fixed
- **ENTRA-ENTAPP-020 false-positives Microsoft Graph PowerShell SDK (#880)** — the Microsoft first-party allowlist filtered SPs by a single owner-tenant GUID; Microsoft actually publishes first-party apps from at least 4 tenants. Empirical observation surfaced both Microsoft Corp (`72f988bf...`) and the dedicated Graph Command Line Tools tenant (`cdc5aeea-15c5-4db6-b079-fcadd2505dc2`) as sources missing from the allowlist. Now covers all 4 known owner tenants. Long-term hardening (AppId-based allowlist) tracked in #887
- **ENTRA-PIM-* false-negatives on E5 Developer + other E5 variants (#881)** — license detection matched against a hardcoded list of 4 SkuIds, missing Developer Pack, education tiers, government tiers, and partner SKUs. Switched to detection by `AAD_PREMIUM_P2` service plan ID (`eec0eb4f-6444-4f95-aba0-50c24d67f998`), which all P2-bundling SKUs resolve to. Same pattern `Get-TeamsSecurityConfig.ps1` already uses for Teams licensing
- **ENTRA-ADMIN-003 break-glass detail hides matched UPNs in Review state (#882)** — listed account names in the Pass branch but dropped them in the Review branch, the more important branch for the user. Both branches now list matched UPNs + `[DISABLED]` tag, with displayName fallback when UPN is null
- **SPO-AUTH-001 always returned "Not available via API" Review (#883)** — `Get-SharePointSecurityConfig.ps1` read `$spoSettings['legacyAuthProtocolsEnabled']` but Graph v1.0 `sharepointSettings` exposes the property as `isLegacyAuthProtocolsEnabled` (boolean properties on this resource use the `is-` prefix). Wrong key returned `$null` in every tenant; the check now correctly reports Pass/Fail
- **MITRE / STIG taxonomy decision documented + regression-guarded (#845, shipped via #877)** — every framework JSON in `controls/frameworks/` now declares either native taxonomy (`groupBy` + groups map) OR an explicit fallback decision (`taxonomyDecision: "domain-fallback"` + `taxonomyReason`). New Pester regression in `tests/Behavior/Framework-Taxonomy.Tests.ps1` enforces it. 13 frameworks have native taxonomy; MITRE ATT&CK + STIG declared deliberate domain-fallback (technique IDs / opaque rule IDs don't carry tactic / category metadata)

## [2.10.0] - 2026-04-29

The **Polish & Audits** milestone — 10 of 10 issues closed. Three audit-flavored research artifacts (ISO 27001/27002, CIS M365 v6.0.1, per-control narrative content) plus the long-standing SharePoint prefix-bug in the report's "Why It Matters" renderer. No breaking API changes.

### Added
- **Per-prefix narrative content for the finding-detail "Why It Matters" callout (#854)** — expanded coverage from ~22 to ~70 prefix families across SPO / EXO / DNS / DEFENDER / ENTRA / CA / INTUNE / COMPLIANCE / TEAMS / POWERBI / PBI / FORMS. Order preserves more-specific-first (e.g., `EXO-FORWARD` before generic `EXO-`). New `docs/research/narrative-content-sources.md` captures source-authority by family (Microsoft Learn, CIS M365 v6.0.1, NIST 800-63B / 800-53 r5, CISA, M3AAWG, FBI IC3, MITRE ATT&CK). Per-checkId refinement + architectural move to `controls/narrative-overlay.json` deferred to follow-up
- **ISO 27001 vs 27002 mapping audit (#858)** — new `docs/research/iso-27001-vs-27002-audit.md` documents the upstream SCF conflation (1020 / 1020 identical mappings) and recommends the upstream-fix path. New `iso-27002.json` framework definition (was missing — registry tagged checks with `iso-27002` but no framework JSON existed). New `tests/Behavior/Iso-27001-27002-Mapping-Audit.Tests.ps1` with skip-until-upstream divergence assertion + always-runs informational stats. Follow-up tracker #871 monitors when upstream lands
- **CIS M365 v6.0.1 mapping audit (#848)** — new `docs/research/cis-m365-v6-audit.md` catalogs section-9 POWERBI-/PBI- merge-artifact duplicates (11/11 clusters all parallel pairs — every Power BI / Fabric check ships twice and inflates coverage counts) + section-4 EXO-* labeling anomaly (4/6 checks are EXO despite section being named "Microsoft Intune"). New `tests/Behavior/Cis-M365-v6-Mapping-Audit.Tests.ps1` with skip-until-upstream regressions on both anomalies + informational stats

### Fixed
- **SPO- / SHAREPOINT- prefix matching bug in `whyItMatters()` (#854)** — the chain checked `startsWith('SHAREPOINT-')` but the registry uses `SPO-`. **Every SharePoint finding was hitting the generic fallback** since SPO content was added. Now matches correctly with sub-prefix specificity (SHARING/B2B, SITE/ACCESS, SCRIPT/SWAY, SYNC/OD, MALWARE/VERSIONING/LOOP/AUTH/SESSION) plus legacy SHAREPOINT-/20B- catches retained for compatibility

## [2.9.3] - 2026-04-28

Big patch release covering the v2.7.0 — Deep UX milestone closeout plus the v2.10.0 — Polish & Audits UX work to date. Despite "patch" in the version label, this release ships a substantial new framework-coverage UX (per a Claude Design handoff) and several new capabilities — but no breaking API changes. The 3 remaining audit-flavored items (CIS mapping integrity, ISO 27001/27002, per-control narrative content) ship in v2.10.0 proper.

### Added
- **Artifact provenance + chain-of-custody (#867)** — every audience-facing output now carries the M365-Assess version + generated-at timestamp. New `_Assessment-Provenance.json` at the assessment root captures toolName / toolVersion / registryDataVersion / tenant info / sectionsRun + a `outputArtifacts` array with **SHA-256 hashes** of every other file in the folder. The XLSX Compliance Matrix sheet's Title row, the `_Assessment-Summary_*.csv` comment header, and the `_PermissionDeficits.json` payload all gained a version field too. Per-section CSVs intentionally unchanged
- **FrameworkQuilt redesign — adaptive single/multi layout (#751, #855)** — One unified component branches on framework count: 0 → empty state, 1 → single-framework focus surface (donut score + family chart + primary CTA), 2+ → sortable comparison table + coverage chart + drill-down. Implements the Direction-Merged design from `docs/design/framework-redesign/`. New components: `ScoreDonut` (animated SVG ring), `FwManageButton` (real form-control dropdown replacing the chip-shaped picker), `CompareTableM` (sortable), `CoverageChart` (sorted bar with position markers), `FamilyChartM` (clickable family rows), `FilterBanner` (action feedback with single Clear-all), `ProfileChipsM` (level chips promoted out of the buried expanded panel), `GapsCTA` (real primary action button)
- **HideableBlock for any card or section (#712)** — extends edit-mode finding-row hide to ANY card/section. New generic `<HideableBlock hideKey>` wrapper with hover ✕ overlay and ↩ Restore. Persists into REPORT_OVERRIDES on Finalize. v1 wraps 15 elements (Score card, 4 KPIs, 3 roadmap lanes, 7 appendix sub-cards)
- **Native taxonomy for 4 more frameworks (#845 partial)** — HIPAA (6 safeguards via 164.X), SOC 2 TSC (5 criteria), Essential Eight (8 strategies), CISA SCUBA (6 services). Brings native-taxonomy coverage to 12 of 14 supported frameworks. MITRE ATT&CK + STIG documented as deliberate domain fallback
- **Findings table columns resizable + sortable (#846)** — drag handle on the right edge of every header (8px hot zone, 60px min-width, fr columns snap to px on first drag). Click sortable headers (Status / Finding / Domain / CheckID / Severity) to cycle none → asc → desc → none. Status sorts by enum order so Fail comes first. Both persist per-tenant in localStorage
- **`-BaselineLabel` parameter** — already present from v2.9.2, no change here
- **Design handoff package (#856)** — `docs/design/framework-redesign/` committed as the source of truth for the redesign spec
- **`docs/LEVELS.md` (#844)** — semantic reference for level/profile chips. Locks down the per-check trust-the-registry model and rejects synthetic inheritance in code

### Changed
- **FilterBar consolidation (#847)** — collapsed from 5 stacked rows to a single flowing row with vertical dividers between groups (STATUS / SEVERITY / FRAMEWORK / DOMAIN / LEVEL). Groups break as units when the viewport is narrower; chips inside a group never break across a separator. Density-aware compact mode (existing `[data-density="compact"]` selector) halves vertical padding. FilterBar height drops from ~250px to ≤120px on a 1440px viewport
- **CIS M365 v6 sections complete** — added the missing `4: Microsoft Intune` and `9: Microsoft Fabric` to the framework JSON so the family breakdown no longer shows `(unmapped)` rows for those sections
- **Topbar text-size control split into A− / A+ (#852)** — replaced the single A/A+/A++ cycling button with two adjacent buttons that step one position each direction and disable at the boundaries. Tooltips show direction + current size. Persistence (`m365-text-scale` localStorage key) unchanged

### Fixed
- **Appendix Email-authentication card SPF/DKIM predicates (#860)** — the appendix used `r.SPF === 'Pass'` and `r.DKIMStatus === 'Pass'` to count passing domains, but the data fields contain raw SPF records and `OK`/`Not configured` for DKIMStatus. The card always reported `0/N passing` even when the top-of-report DNS panel showed correct counts. Aligned predicates with `DnsAuthPanel`
- **Finding-detail Current value outline now reflects status (refs #674)** — was always red regardless of status, so a Pass finding's Current value visually read as failing. Now color-coded per tier: Pass green / Fail red / Warning amber / Review accent / Info muted. Recommended outline unchanged (always green — it's the target state)
- **Level chip text "L2 ⊇ L3" was backwards (#844)** — already removed in #855's framework redesign; audit confirms no remaining text states it. `docs/LEVELS.md` enshrines the corrected semantic

## [2.9.2] - 2026-04-27

Polish release: HTML report layout cleanup, XLSX matrix readability, and a `-SaveBaseline` UX papercut. One **breaking change** to a parameter type (see Changed).

### Added
- **ScoringViews section header (#835)** — the scoring-tabs panel now has a proper `01c · Scoring` eyebrow + `Posture views by audience` h2 above it (was a "naked" tab strip with no section context). Big % number is color-coded by tier: ≥80 green, 60–79 amber, <60 red, using the theme-safe `--success-text` / `--warn-text` / `--danger-text` palette across all 4 themes. New `<section id="scoring">` anchor enables sidebar deep-linking
- **`-BaselineLabel` parameter on `Invoke-M365Assessment` (#809)** — optional custom label paired with the new switch-form `-SaveBaseline`. Pre-existing `auto-<timestamp>` naming via `-AutoBaseline` is unchanged

### Changed
- **`-SaveBaseline` is now a `[switch]` (BREAKING, #809)** — `-SaveBaseline 'mylabel'` no longer works; migrate to `-SaveBaseline -BaselineLabel 'mylabel'`. The bare `-SaveBaseline` form now auto-labels as `manual-<timestamp>`. Why the breaking shape: PowerShell parameter binding does not allow a single non-switch parameter to accept BOTH the bare flag form AND a string-value form; the two-parameter shape is the only PowerShell-legal way to honor the bare-`-SaveBaseline` request
- **Compliance Matrix XLSX `Horizon` column renamed to `Sequence` (#840)** — Pass-status rows now show `Done` (was empty) with green color-coding matching the Pass status cell. Source data unchanged so the Remediation Roadmap sheet still excludes Pass rows correctly
- **Permissions panel moved from top-of-report to Appendix (#834)** — was wedged between the Domain rollup and findings table; now renders as a card alongside Tenant / MFA / CA in `Appendix · tenant`. The `id="permissions"` deep-link anchor is preserved
- **Sidebar Domains demoted from top-level group to collapsible sub-tree under Findings & Action (#836)** — the per-domain entries are filter shortcuts into the findings table, not separate destinations, so they read more truthfully nested under FINDINGS & ACTION. `Domain posture` link under EXECUTIVE (separate destination) is preserved

### Fixed
- **FilterBar sticky pin no longer follows the user past the findings section (#838)** — `.filter-bar-active`'s `position: sticky` was scoped to the App's main scroll container and stayed pinned through Roadmap, the Permissions card, and Tenant Appendix. Now gates the sticky class on the App's existing scrollspy signal (`active === 'findings'`) so the bar releases when the user scrolls past the table. Reuses the IntersectionObserver already driving sidebar highlighting; no new event listeners

## [2.9.1] - 2026-04-26

Hotfix to v2.9.0. Caught by live-tenant validation post-tag — the underlying lesson is also addressed by a new `.claude/rules/releases.md` rule requiring live verification before any future tag/publish.

### Fixed
- **HTML report rendered as a blank black screen** when `window.REPORT_DATA.permissions.sections.<X>.required` came back empty. `ConvertTo-Json` round-trips empty arrays as `null` and single-element arrays as bare scalars; the new `PermissionsPanel` React component (#812 / v2.9.0) called `.join()` on the field directly. Empty `required: []` for sections like `Email` (which uses EXO, not Graph) became `null`, the call threw, and React unmounted the entire app tree. Fixed by routing all three array fields (`required`, `missing`, top-level `missing`) through an `asArray` coercion helper inside the component
- **HTML report generation silently failed when `-AutoBaseline` was supplied.** PowerShell's parser interpreted `New-Object -TypeName System.Collections.Generic.Dictionary[string, System.IO.DirectoryInfo]` (introduced in C1 #780 / v2.9.0) as an array literal — the comma between the two type parameters became the array operator, producing `Cannot convert 'System.Object[]' to the type 'System.String' required by parameter 'TypeName'` at runtime. Switched to `::new()` which parses the type literal unambiguously. Added the previously-missing `tests/Common/Get-BaselineTrend.Tests.ps1` regression suite — the bug slipped through because the function had zero Pester coverage and the runtime parse only fails inside the `Build-ReportData` -> `Build-SectionHtml` -> `Get-BaselineTrend` call stack
- **Report-generation failures no longer get swallowed silently.** The `catch` block in `Invoke-M365Assessment.ps1` now also calls `Write-Warning` and points at the log file path, instead of writing only to the assessment log. A consultant running a 5-minute assessment shouldn't have to grep the log to discover the report didn't generate

## [2.9.0] - 2026-04-26

The **Trust Hardening** release. Surfaced by an external review on 2026-04-25; closed all 30+ child issues + the parent epic (#766) over Sprints 1-9.

### Added
- **Standardized evidence schema (D1 #785)** -- 8 optional fields on `Add-SecuritySetting` (`ObservedValue`, `ExpectedValue`, `EvidenceSource`, `EvidenceTimestamp`, `CollectionMethod`, `PermissionRequired`, `Confidence`, `Limitations`). Promotes the report appendix from a raw-JSON blob to a structured `EvidenceTable` React component. New "Evidence Details" sheet in the XLSX matrix. 5-collector proof-of-pattern migration. New `docs/EVIDENCE-MODEL.md` field reference + migration cookbook
- **Sanitized evidence package (D4 #788)** -- new `-EvidencePackage` and `-Redact` switches on `Invoke-M365Assessment`. Bundles HTML + XLSX + structured findings + permissions summary + run metadata + SHA-256 manifest as a ZIP suitable for auditor handoff. Deterministic SHA-256-truncated hash tokens replace UPNs (`<user-a3f81b29>`), IPs, GUIDs, tenant display name -- same input always produces the same token across the package, preserving join keys for cross-finding correlation. New `docs/EVIDENCE-PACKAGE.md`
- **License-adjusted scoring views (D2 #786)** -- 6-tab toggle on the executive-summary panel. Headline strict-rule Pass% in the score card stays invariant; tabs are exploration tools for different audiences (CISO / audit lead / account exec / MSP technician / sales engineer / auditor). New `docs/SCORING.md` documents per-view denominators
- **Remediation export formats (D3 #787)** -- new public `Export-M365Remediation` cmdlet writes GitHub Issues markdown (one .md per finding + bulk `create-issues.sh` helper), executive-summary markdown, Jira CSV, and a technical-backlog markdown table. Reads existing assessment artifacts; does NOT re-run the assessment. Sample outputs in `docs/samples/remediation-exports/`
- **Behavioral test suite (C5 #784)** -- 29 Pester tests in `tests/Behavior/` covering permission-map consistency, status normalization, check-ID uniqueness, report-math denominator, baseline drift, QuickScan filter, cloud env mapping, module compatibility downgrade, evidence schema regression guard, wrapper-deprecation guard
- **Linux/macOS cross-platform smoke lane (B6 #777)** -- new advisory CI job. Catches platform-shaped bugs (path separators, Linux case-sensitivity, line endings) without paying the heavy install cost of the full Microsoft.Graph SDK on each runner
- **Mocked Graph/EXO fixture infrastructure (D5 partial #789, #822)** -- `tests/Fixtures/{Graph,Exchange,Intune,Reports}/` with JSON snapshots; per-collector fixture-driven test pattern. Infrastructure-only ship; per-collector migration deferred to future minor releases
- **HTML Permissions panel (#812 B2 followup)** -- `Test-GraphPermissions` writes `_PermissionDeficits.json`; `Build-ReportData` surfaces it; new React `PermissionsPanel` component renders a per-section deficit table. Also populates the previously-stub `permissions-summary.json` in evidence packages
- **Release-candidate workflow (#722)** -- pushes to a `release-candidate` branch auto-tag `vX.Y.Z-rc.N` (auto-incrementing). Existing `release.yml` machinery handles them as GH pre-releases (PSGallery publish skipped for `-` tags)
- **Sovereign cloud support matrix (C2 #781)** -- new `docs/SOVEREIGN-CLOUDS.md`
- **React provenance + license attribution (C4 #783)** -- new `docs/REPORT-FRONTEND.md`; `npm audit --audit-level=high` advisory CI step; committed `THIRD-PARTY-LICENSES.md`
- **Data Handling deep dive (A4 #770, F2 #792)** -- new `docs/DATA-HANDLING.md`; pointers from README and `SECURITY.md`
- **REPORT_DATA schema reference (F5 #794)** -- new `docs/REPORT-SCHEMA.md`
- **Contributor guides (F6 #795, F7 #796)** -- new `docs/TESTING.md` + new `docs/RELEASE-PROCESS.md`
- **Baseline storage normalized to tenant GUID (C1 #780)** -- baseline folders keyed by tenant GUID rather than mixed display name / domain prefix. Read-fallback preserves legacy folders during migration
- **Trust-hardening label set** in the GH issue vocabulary

### Changed
- **Wrapper API surface (C3 #782)** -- 13 legacy `Get-M365*SecurityConfig` / `*RetentionConfig` wrappers now emit a once-per-session `Write-Warning` deprecation notice naming v3.0.0 as the removal target and pointing to the `Invoke-M365Assessment -Section <name>` replacement. Wrappers stay exported in v2.9.x; full removal ships in v3.0.0
- **CI quality gates (B5 #776)** trigger on doc edits that gate version consistency (`README.md`, `CHANGELOG.md`, `docs/**`, etc.) via a lighter docs-gates job
- **Connection profile path (B1 #772)** -- moved out of module root to a per-user app-data path with read-fallback for legacy locations
- **First-class data-state rendering (B8 #779)** -- `NotApplicable`, `NotLicensed`, `Skipped`, `Unknown` get explicit treatment + counts in HTML report, XLSX matrix, executive summary, framework totals, remediation roadmap, drift comparison
- **App-only Graph permission validation (B2 #773)** -- queries the running SP's app-role assignments against required roles per selected `-Section`; emits per-section deficits in console + structured `_PermissionDeficits.json`
- **Status taxonomy (B3 #774)** -- `Add-SecuritySetting` ValidateSet now includes `NotApplicable` and `NotLicensed`
- **Generated permissions matrix (B7 #778)** -- `docs/PERMISSIONS.md` is now generated from `AssessmentMaps.ps1` + `PermissionDefinitions.ps1`. CI step fails any PR that modifies the source maps without regenerating the doc

### Fixed
- README "What's New" header was stale (A1 #767)
- Stale `.m365assess.json` validation note: confirmed already in `.gitignore` (A3 #769; closed-on-arrival)

### Notes
- **PowerShell `[ValidateRange]` rejects `$null` even on `[Nullable[double]]` params**, so the `Confidence` field's range check is implemented inside the helper body rather than via decorator
- **Redaction-order subtlety**: email/UPN redaction runs before tenant-name redaction. Reversing the order would partially-redact `admin@contoso.com` to `admin@<tenant>.com` and leave the address undetectable by later regexes
- **Pester 5 substitutes `<token>` in `It` titles**, so test names use plain ASCII to avoid the implicit data-placeholder syntax
- **Two-stage wrapper deprecation** (v2.9 warns + still exports, v3.0 removes) chosen over the locked plan's single-stage approach because removing a function and adding a warning to it are mutually exclusive

## [2.6.0] - 2026-04-25

Combined release covering the v2.5.0 (closed 2026-04-24) and v2.6.0 -- Finding Interaction (closed 2026-04-25) milestones.

### Added
- Smart search in the findings table: pressing Enter cycles through matches (Shift+Enter reverses), an inline `N/M` counter shows position, Esc clears. Active match auto-expands and scrolls into view; previously cycled-to row auto-collapses to keep the table tidy. Reuses the existing `focusFinding` + `highlight-focus` infrastructure (#697)
- Every top-level section header in the report is now collapsible. New `useCollapsibleSection` hook applied to Posture trend, Framework coverage, Findings table, Roadmap, Stryker, and Appendix. `beforeprint` listener auto-expands so PDF/print exports never lose collapsed content. Plain `useState` per the existing no-localStorage policy (#737)
- New `Get-RemediationLane` PowerShell helper in `Common/` is the single source of truth for Now/Next/Later lane bucketing. Build-ReportData precomputes `lane` onto each finding; HTML report and XLSX export both read it instead of duplicating bucketing rules (#715)
- XLSX export gains a **Horizon** column on the Compliance Matrix sheet (color-coded Now=red, Next=amber, Later=blue; empty for Pass) and a new dedicated **Remediation Roadmap** sheet -- one row per actionable finding, grouped by Now/Next/Later, sorted within each group by severity then CheckId. Closes the parity gap with the HTML report's roadmap (#715)
- New `Effort` column on the Compliance Matrix sheet surfacing the registry-derived effort estimate (#715)
- Framework coverage panel CTA shows the filtered count when one or more level chips are active: `View N of TOTAL findings matching L1 + E3 ->`. Reuses the existing `matchProfileToken` helper (#748)
- Inline `L2 contains L3` indicator chip on the CMMC chip row with hover tooltip clarifying that every L3 control is also assessed at L2 by design (verified by probe: zero L3-only-by-controlId checks exist in v2.22.1+ registry) (#744)
- Framework cards in the Framework Quilt carry a rotating chevron affordance in their top-right corner plus keyboard accessibility (`role="button"`, `aria-expanded`, Enter/Space to toggle, `:focus-visible` outline) and a more visible hover state (#743)
- FilterBar Level row appears for CIS M365 as well as CMMC, with L1 / L2 / E3 / E5 only chips. Chips write to the same `filters.profile` field used by the Framework Quilt panel chips, so selecting a level in either place lights up the other (#740)
- CMMC complete posture view in the Framework Quilt -- the CMMC detail panel surfaces EZ-CMMC handoff gaps (out-of-scope / partial / coverable / inherent) alongside the existing L1/L2/L3 coverage stats. `REPORT_DATA.cmmcHandoff` and `REPORT_DATA.cmmcCoverage` are part of the report data contract. `sync-checkid.yml` pulls the handoff artifact on every scheduled sync (#594)
- Clickable CMMC and CIS profile chips in the Framework Quilt expanded panel toggle each level's membership in `filters.profile` (multi-select). The findings table filters to checks whose `fwMeta[fw].profiles` matches at least one active token; the panel's Coverage by Domain bars re-compute against the same filter so the chart and findings stay consistent (#730, #731, #736)

### Changed
- Posture trend section is now opt-in via `-IncludeTrend` on `Invoke-M365Assessment` (threaded through Export-AssessmentReport -> Build-ReportData -> `window.REPORT_DATA.trendOptIn`). Baselines still auto-save for drift comparison; only the trend section visibility is gated. Default behaviour: no trend section unless explicitly requested (#750)
- Remediation block in the findings detail panel splits PowerShell commands from portal navigation steps. New `.remediation-ps` (code-style with violet "PowerShell" label) and `.remediation-portal` (prose with accent "Portal" label) blocks; segments preserve original order but never share a line (#687)
- Roadmap card visual polish: lane-level color tint via `:has()` selector (Now=danger, Next=warn, Later=accent), stronger solid divider between guidance and metadata blocks, severity tag adopts chip palette colors, Learn more block gets accent border (#686)
- Remediation roadmap default lane distribution rebalanced: Warnings and Reviews land in Later by default unless their severity is critical; only Fail-status findings earn a spot in Now / Next. Observed effect on reference tenant (147 tasks): Now 18 / Next 52 (was 126) / Later 77 (was 3) (#709)
- Framework coverage panel is expanded by default on report load; first visible framework opens automatically so L1/L2 chips and Coverage by Domain bars are immediately visible (#735)
- FilterBar FRAMEWORK and DOMAIN dropdowns cluster at the left of their row instead of being pushed apart by a flex-grow rule (#741)
- 12px vertical spacing added between the Executive Summary tile row and the critical-findings banner below it (#742)
- `sync-checkid.yml` declares its CheckID release channel explicitly. Subscribes to the **stable** channel only; defense-in-depth verify-channel step fails the workflow if a preview-channel payload is received. Aligns with the cross-repo channel model from CheckID v0.1
- Removed the local `Get-CmmcLevelsFromControlId` override in `Build-ReportData.ps1` now that CheckID v2.22.1 publishes identity-semantic `frameworks.cmmc.profiles` upstream. Downstream code consumes registry values directly with zero behavioural change
- Dropped "EZ-CMMC" project name from the Handoff gaps panel heading and footnote text in the report. Heading reads `Handoff gaps`; footnote ends `tracked separately.` Counts and chip behaviour unchanged (#732)
- CheckID registry synced to v3.0.0 (additive `frameworks.X.source` field on per-framework mappings; no breaking changes for M365-Assess; all 1106 checks preserved including local extensions)

### Fixed
- Posture trend was silently filtering baselines by tenant GUID while `Invoke-M365Assessment` saves baselines with the tenant domain as the folder-name suffix. `Build-SectionHtml.ps1` now prefers the tenant's `DefaultDomain` from the tenant CSV over the log-derived short-form prefix or the GUID (#733)
- CMMC Level 1 and Level 2 coverage counts were identical on every tenant because CheckID's `registry.json` uniformly tagged every CMMC-mapped check with `profiles=[L1,L2]`. Build-ReportData now derives profiles from the `controlId` string. Observed effect on reference tenant: L1 drops from 233 to 118; L2 and L3 unchanged (now also resolved upstream in CheckID v2.22.1)

## [2.4.0] - 2026-04-22

### Added
- User-controlled text scale cycle in the topbar (A / A+ / A++) — scales finding-title and detail body text without touching chrome; preference persisted in localStorage (#689, #704)
- Expand-all / collapse-all button on the findings table header (#688)
- Explicit "skipped" grey segment on domain-card and framework-quilt bars, with matching muted label and hover tooltip explaining the color legend (#703)
- Print preview auto-expands the first visible framework in the Framework Coverage section via `beforeprint` listener, ensuring framework details always render in the PDF output (#694)

### Changed
- EDIT MODE banner now renders above the topbar (was below) by reordering the Topbar fragment — the existing `position: sticky; top: 0` CSS then pins it to the top of the main column (#693)
- Left sidebar: `DOMAINS` section collapsed by default with a `+` toggle; `DETAILS` renamed to `Findings & action` with an accent top-border for visual emphasis; all `+` expand indicators right-aligned consistently (#695, #702)
- Filter bar restructured into three rows (search / status+severity / framework+domain) and adds `.filter-bar-active` sticky treatment when search or any filter is active (#696)
- Topbar icon-btn-group now right-aligns even when wrapping to a second row in narrow viewports (#700)
- Email authentication posture bars now render as discrete per-domain segments (green for pass, red for fail) instead of a single partial bar — 3 green + 1 red is more legible than a 75% filled bar (#699)
- Domain-card meta counts colored to match their bar segments (pass = success, warn = amber, fail = danger, review = accent, skipped = muted) — the row now doubles as a legend (#703)

### Fixed
- Duplicate subsection headings removed from Domain Posture (Intune / SharePoint / AD-Hybrid / Email Auth panels each render their title exactly once; outer wrapper divs were repeating the internal panel label) (#701)
- Microsoft-managed / Customer-earned Secure Score split tiles hidden when `microsoftScore === 0` — the computation uses an invalid `actionType = 'ProviderGenerated'` discriminator so the split was always broken; tiles will return once the classification logic is corrected (#698)

### Documentation / Branding
- Remaining "Azure AD" literals in PS remediation strings and Setting labels replaced with "Microsoft Entra" across SharePoint B2B, CA device compliance, Entra join/joined devices, PIM role paths, and P1/P2 premium warnings (#667)

## [2.3.1] - 2026-04-21

### Fixed
- Power BI collector now skips gracefully on non-Windows platforms (Linux/macOS) when no service principal is configured; emits an actionable warning instead of hanging on device-code auth (#664)
- Password Hash Sync status corrected to amber "Verify" (instead of red "Disabled") when `OnPremisesLastPasswordSyncDateTime` is absent on an active hybrid tenant — this is normal for Entra Cloud Sync or PHS enabled before any password changes (#665)
- Secure Score panel no longer shows 0 earned points when the tenant has a non-zero score; mapping from `currentScore` now applied correctly (#663)
- Assessment CSV output files now use the correct base filename (was incorrectly including the full script path in some environments) (#666)

### Changed
- "Microsoft Entra Connect" replaces "Azure AD Connect" in all remediation strings and collector output; "Microsoft Entra Cloud Sync" replaces "Azure AD Connect Cloud Sync" (#667, #662)

## [2.3.0] - 2026-04-21

### Added
- Filter state persistence — active section/severity/status/framework filters saved to `localStorage` (scoped per tenant) and restored on report reload (#634)
- `-ReportDensity` parameter (`Compact` | `Comfort`) added to `Export-AssessmentReport` and threaded through to `Get-ReportTemplate`; default `Compact` (no behaviour change) (#646)
- Vibe theme (`-ReportTheme Light`) — repurposed from the prior flat-light palette to a warm rose-gold dark aesthetic; Neon theme hue and contrast boosted (#649, #650)
- Anti-FOUC theme allowlist now derived from the PowerShell `ValidateSet` via reflection — a single source of truth; adding a new theme to the `ValidateSet` automatically protects it from flash (#645)
- N-of-M findings counter displayed in the All Findings table header (#638)
- Search match text highlighted in yellow in the findings results list (#636)
- `learnMore` URLs surfaced in the finding detail panel with a direct link (#637)
- Evidence block (collapsible `<details>`) added to finding detail panel for findings that carry structured evidence data (#640)
- CMMC L1 / L2 / L3 compliance scoring filters added to the compliance overview (#641)

### Fixed
- Print / PDF output quality improvements — dedicated print CSS media query, page-break rules, and hidden interactive controls (#635)

## [2.2.0] - 2026-04-20

### Added
- Roadmap CSV export — "Download CSV" button in the Remediation Roadmap exports the current roadmap table (reflecting any localStorage lane overrides) with columns: Lane, Setting, CheckID, Severity, Effort, Domain, Section, CurrentValue, RecommendedValue, Remediation, LearnMore, ControlRef (#549)
- Evidence field Phase 1 — 5 collectors (CA-MFA-ADMIN-001, ENTRA-SECDEFAULT-001, DEFENDER-ANTIPHISH-001, EXO-AUTH-001, SPO-SHARING-001) emit structured evidence data wired through `REPORT_DATA.findings[].evidence`; React finding detail panel shows a collapsible `<details>` Evidence block (#546)
- AD/Hybrid dashboard panel — `AdHybridPanel` React component in the report home view surfaces hybrid sync status, last sync time, sync type, password hash sync, and AD security finding counts when ActiveDirectory section is in scope (#562)

### Changed
- ISO/IEC 27001 framework label updated to "ISO/IEC 27001 + 27002:2022"; description clarifies that Pass/Fail reflects ISO 27002 implementation guidance mapped to ISO 27001 Annex A control IDs — not the risk-based certification requirement (#618)
- README footer now discloses Claude Code (Anthropic) co-development

### Changed (infrastructure)
- CheckID registry synced to v2.17.0 — 1096 total control entries; BACKUP-ENABLED-001 marked hasAutomatedCheck=false (no collector implemented) (#619)

## [2.1.0] - 2026-04-20

### Added
- Dashboard panels: DNS authentication summary, Intune device categories, mailbox summary, and SharePoint config panels in the report home view (#601)
- Sidebar sub-navigation for long section lists — collapses into a scrollable sub-menu (#599)
- Roadmap deep-link: clicking a finding in the Findings panel now deep-links to its entry in the Remediation Roadmap (#599)
- `intentDesign` flag on findings — collector sets this to suppress false-positive guidance for intentional configurations (#597)
- User staleness metrics (`NeverSignedIn`, `StaleMember` columns) added to user summary data (#597)
- DMARC staged-rollout detection — policy `none` with active reporting now emits a `Review` instead of `Fail` (#597)
- `tenantAgeYears` computed field added to tenant data (derived from `CreatedDateTime`) (#597)
- Framework description and official homepage URL now sourced from registry JSON and surfaced in the framework detail panel; `FW_BLURB` constants serve as fallback (#606, closes #592)

### Changed
- Secure Score card splits `CurrentScore / MaxScore` into two separate stat values — easier to read at a glance (#599)

### Fixed
- Report theme and mode were not applied on initial load — `data-theme="dark"` and `data-mode="comfort"` were invalid CSS selector values; replaced with correct defaults (`neon`/`dark`) and added anti-flash inline script in `<head>` (#604)
- `localStorage` access wrapped in `try/catch` to prevent `SecurityError` when report is opened from `file://` URLs in strict browser environments (#604)

### Changed (infrastructure)
- CheckID registry synced to v2.14.0 — 14 new upstream checks across EXO, Entra, Intune, and Teams domains (#603)

## [2.0.0] - 2026-04-18

### Added
- React 18 UMD report engine — single self-contained HTML file; all CSS/JS inlined via `Get-ReportTemplate.ps1` StringBuilder pipeline (#538–#541)
- `Build-ReportData.ps1` data bridge — PowerShell → `window.REPORT_DATA` JSON; powers the React app with live tenant data (#539)
- Real Secure Score sparkline — collector now fetches 180-day history; label adapts dynamically (2 WK / 2 MO / 6 MO TREND) (#556)
- Framework blurbs and official site links in the framework detail panel (JSX `FW_BLURB` lookup)
- Tenant · Live and MFA · Coverage status cards pinned to sidebar bottom
- Doom-font neon gradient ASCII banner in `Show-AssessmentHeader` — magenta-to-teal 24-bit ANSI gradient across 18 art rows (#569)
- `OnPremisesSyncEnabled` column added to admin role report (`Get-AdminRoleReport.ps1`) — fetched per-user via targeted Graph call; blank for service principals and groups (#573)
- `effort` field wired from control registry into `REPORT_DATA.findings[].effort` — defaults to `'medium'` until upstream registry populates the field (#573)
- Dark high-contrast mode brand-mark legibility fix (theme-scoped CSS override)

### Changed
- Remediation roadmap changed from 3-column grid to single full-width column list for easier reading
- Findings expand panel no longer shows duplicate Remediation block — remediation guidance lives exclusively in the Actions tab
- `-WhiteLabel` switch hides GitHub/Galvnyz attribution in the React report footer
- `-CompactReport` is the v2 replacement for the removed Skip* flags
- Remediation roadmap "How we prioritized" copy updated to accurately reflect severity-based bucketing; effort-weighted quick-win lane noted as pending upstream registry data (#547)
- Progress display reverted to `Write-Progress` — ANSI gradient bar (#570) removed before release due to fragility across console environments (#579)

### Fixed
- `Test-ModuleCompatibility`: `-SkipPurview` now correctly suppresses false EXO downgrade warning when no ExchangeOnline-dependent sections are selected (#580)
- `Show-AssessmentHeader`: output folder and log file paths now displayed in startup banner (#580)

### Removed
- `-CustomBranding`, `-FindingsNarrative`, `-CustomerProfile` parameters removed (#541)
- `New-M365BrandingConfig` removed from `FunctionsToExport` and module loader (#541)

## [1.16.0] - 2026-04-18

### Added
- `-CompactReport` switch replaces `-SkipCoverPage`, `-SkipComplianceOverview`, and `-SkipExecutiveSummary`; QuickScan auto-sets it unless explicitly overridden (#526)
- Auth parameter sets enforced: `AppOnlyCert`, `AppOnlySecret`, `DeviceCode`, `ManagedIdentity`, `ConnectionProfile`, `SkipConnection`, `Interactive` (#526)
- `-Section All` shorthand expands to all 13 sections (#526)
- `-AutoBaseline` switch auto-saves a dated snapshot after each run and compares to the most recent previous snapshot (#526)
- `-ListBaselines` switch displays saved baselines for a tenant and exits without running an assessment (#526)
- `Compare-M365Baseline` public cmdlet generates a drift HTML report from two saved baselines without re-running an assessment (#526)
- Baseline manifests now store `RegistryVersion` and `CheckCount`; cross-version comparisons restrict to shared CheckIDs and surface schema additions/removals separately (#526)
- PDF export via browser `window.print()` button in report nav — replaces unreliable headless-browser generation (#526)
- XLSX output includes a `Drift` sheet when a drift report is present (#526)
- `WhiteLabel` auto-enabled when `-CustomBranding` is supplied without explicitly passing `-WhiteLabel` (#526)
- `Get-RegistryVersion` helper in `AssessmentHelpers.ps1` reads `dataVersion` from `controls/registry.json` (#526)

### Changed
- Wizard Step 5 simplified from 6 options to 2: `CompactReport` and `QuickScan` (#526)
- `-SkipDLP` renamed to `-SkipPurview` to accurately reflect that it skips all three Purview collectors (#526)

### Removed
- `-NoBranding` — superseded by `-WhiteLabel` (#526)
- `-SkipCoverPage`, `-SkipComplianceOverview`, `-SkipExecutiveSummary` — replaced by `-CompactReport` (#526)
- `-Package` — PDF generation moved to browser print button (#526)
- `-FrameworkFilter`, `-FrameworkFilters`, `-FrameworkExport` — framework filtering is HTML-UI-only; all frameworks always rendered (#526)
- `-CisBenchmarkVersion` — dead parameter; CIS version is determined by `controls/frameworks/cis-m365-v6.json` (#526)

### Fixed
- Admin role separation: per-role 404 (role definition absent from tenant) now silently skipped instead of aborting the entire collector (#527)
- Admin role separation: per-principal 404 on `/licenseDetails` for service principals and deleted users now silently skipped (#527)
- EXO Security Config: `Asc-2X1-*` auto-expanding archive auxiliary segment quota warnings suppressed via `-WarningAction SilentlyContinue` on `Get-OwaMailboxPolicy`, `Get-MailboxAuditBypassAssociation`, and `Get-EXOMailbox` (#526)
- Error catch guards switched from `$_.Exception.Message` to `"$_"` for Graph SDK errors where HTTP body only appears in the full ErrorRecord string (#527)

## [1.15.0] - 2026-04-18

### Added
- XLSX Summary sheet: Combined sub-rows per license tier for CIS M365 (e.g. E3 Combined (L1+L2), E5 Combined (L1+L2)) — counts unique findings across both levels, avoiding double-counting (#508)
- XLSX Grouped by Profile sheet: same Combined rows added for each CIS license tier (#508)

### Fixed
- XLSX Grouped by Profile sheet: all data was zero due to `PSObject.Properties.Name` used on a hashtable — replaced with `ContainsKey()` check (#507)
- XLSX Grouped by Profile sheet: individual CIS control IDs (1.1.1, 1.1.2...) were appearing as profile rows — gap rows now filtered via `IsGap` flag (#507)
- Framework Catalog gap rows were always visible instead of appearing only when Detailed Checks is expanded (#505)
- Appendix chip filters were not highlighted on initial page load — `appendixFilterAll(true)` was defined but never called (#505)
- Framework Catalog group table was missing Total Controls and Not Automated columns (#505)
- Admin role separation: `Ensure the required PowerShell module is installed` error message did not match the catch pattern — broadened pattern to cover Graph SDK auth errors (#505, #506)
- Admin role separation: console permission warning added to match `Test-GraphPermissions` output style (#506)

### Changed
- CheckID registry synced to v2.8.0 (#497)

## [1.14.0] - 2026-04-18

### Added
- CMMC L2 collector: `Get-IntuneRemovableMediaConfig` (MP.L2-3.8.7) — enumerates all `storageBlockRemovableStorage` device restriction profiles, one row per profile with assignment status (#467)
- CMMC L2 collector: `Get-EntraAdminRoleSeparationConfig` (SC.L2-3.13.3) — detects privileged roles used for day-to-day access (permanent Global Admin, dual admin+user accounts) (#468)
- 4 new Intune CMMC L2 collectors wired into assessment: `Get-IntuneVpnSplitTunnelConfig`, `Get-IntuneWifiEapConfig`, `Get-IntuneCaRemoteDeviceConfig`, `Get-IntuneAlwaysOnVpnConfig` (#449)
- Framework Catalog full control list with gap rows (controls not yet in assessment), column picker, and per-catalog CSV export (#454, #455)
- CMMC L2 level sub-filter (L1 / L2 pill buttons) in Compliance Overview, mirroring the existing CIS profile sub-filter (#501)

### Changed
- 6 Intune collectors rewritten to emit one row per profile instead of a single aggregate row: `Get-IntuneMobileEncryptConfig`, `Get-IntunePortStorageConfig`, `Get-IntuneAppControlConfig`, `Get-IntuneFipsConfig`, `Get-IntuneAutoDiscConfig`, `Get-IntuneRemovableMediaConfig` — each collector now emits a Fail/Warning sentinel row when no qualifying profiles exist (#503)
- Registry remediation fallback: `Export-AssessmentReport` now falls back to collector-supplied remediation text when `registry.json` has no entry, eliminating blank remediation cells in the Appendix (#491)
- Dark mode contrast fixed for active filter buttons (`--m365a-dark` replaced with `--m365a-primary` for `.fw-checkbox.active` and `.co-profile-btn.active`) (#501)

### Fixed
- `Get-EntraAdminRoleSeparationConfig` returned 404 when querying role assignments with `$expand=principal` — orphaned (deleted) principals cause Graph to reject the expand; removed expand and use `principalId` directly (#502)

## [1.13.0] - 2026-04-17

### Added
- Compliance Overview filter panel revamped: collapsible `<details>` panel with severity chips (Critical/High/Medium/Low/Info), all filter groups unified, localStorage persistence across page reloads (#465)
- CIS profile/level sub-filters in Compliance Overview framework selector: E3 L1 / E3 L2 / E5 L1 / E5 L2 pill buttons, visible only when CIS M365 v6 filter is active (#452)
- Appendix enriched with impact/risk metadata columns (ImpactRationale, SCFWeighting, SCFDomain, SCFControl, Collector, LicensingMin), column picker to toggle visibility, status/severity/collector chip filters, and per-table CSV export (#456)
- Intune Overview dashboard page with metric cards, category coverage grid, and filterable findings table; auto-skips when Intune not in assessment scope (#470)
- DNS SERVFAIL detection: `Test-DnsZoneAvailable` emits DNS-ZONE-001 (High) and suppresses all downstream DNS checks to prevent false positives on broken zones (#460)
- RFC 7505 null MX and defensive lockdown pattern recognized: null SPF + null MX + DMARC reject/quarantine emits DNS-LOCKDOWN-001 (Pass) instead of cascading failures (#461)

### Changed
- Framework Catalog scoring method labels now display human-readable names (e.g. "Profile Compliance" instead of "profile-compliance") (#457)
- Framework Catalog summary stats enriched with descriptive `title` tooltips and plain-language labels ("Checks Assessed", "Pass Rate", "Coverage") (#458)
- Sections with a single table automatically expand to fill available viewport height; expand button hidden (#459)
- Collaboration Settings dashboard tiles updated with status badges, group headers (SharePoint & OneDrive / Microsoft Teams), and descriptive tooltips (#464)
- CheckID registry synced to v2.6.1 (4 new CMMC L2 Phase 4 checks: INTUNE-VPNCONFIG-001, INTUNE-WIFI-001, CA-REMOTEDEVICE-001, INTUNE-REMOTEVPN-001) (#482)
- Sync workflow now normalizes Windows-1252 bytes to UTF-8 after each CheckID download, preventing recurrence of encoding corruption

### Fixed
- CIS assessed check count now consistent between Compliance Overview card and Framework Catalog — both deduplicate by parent CheckId (strips sub-number suffix) (#453)
- Compliance Overview no longer shows unmapped rows (—) when a framework filter chip is active (#451)
- `cmmc.json`, `hipaa.json`, and `stig.json` corrected from Windows-1252 encoding (0x97 em dash, 0xa7 section sign) to proper UTF-8 (#485)
- Identity collectors 02-07d missing `RequiredServices` annotation — Graph connected too late, causing up to 6 collectors to be silently skipped (#473)

## [1.12.0] - 2026-04-16

### Added
- Policy drift detection: `-SaveBaseline <label>` saves the current assessment as a named JSON snapshot; `-CompareBaseline <label>` compares the next run against it and adds a "Drift Analysis" page to the HTML report with Regressed/Improved/Modified/New/Removed classification (#370)
- `impactRationale` surfaced in Remediation Action Plan — "Why it matters:" sub-line rendered below each remediation cell, drawn from `registry.json` for all 254 checks (#424)

## [1.11.0] - 2026-04-16

### Added
- DNS-MX-001: MX record verification check — Pass when MX resolves to `*.mail.protection.outlook.com`, Warning for third-party relays (Proofpoint, Mimecast, etc.), Fail when no MX record exists (#423)
- Column picker extended to all section tables (previously only security-config tables had it) (#412)
- Per-table CSV export button in control bar — client-side JS, respects active status filters and hidden columns; filename `<Section>_<Tenant>_<Date>.csv` (#418)
- Graphical emphasis on Expand Table button: accent-colored border, icon, and distinct hover state (#417)

### Changed
- Column picker merged into the status filter bar (no longer a separate element above it) (#413)
- Status chips consistently color-coded across all tables: Fail=red, Warning=amber, Review=purple, Pass=green, Info=grey (#414)
- Hybrid section demoted to bottom of left nav when `onPremisesSyncEnabled` is false/null; muted badge indicates cloud-only (#415)
- EXO-AUDIT-001 setting name updated to `Exchange Org Audit Config`; COMPLIANCE-AUDIT-001 updated to `Unified Audit Log (UAL) Ingestion` (#420)
- SPO-SYNC-001 and SPO-ACCESS-002 empty `CurrentValue` now emits `'Not configured'` or `'Could not retrieve via Graph API'` instead of blank (#421)

### Fixed
- ENTRA-ENTAPP-020 excluded Microsoft first-party service principals (`appOwnerOrganizationId == f8cdef31...`) from credential hygiene check, eliminating 47+ false positives on E5 tenants (#419)
- Status filter chips and All/None buttons now apply correctly across all section tables (#416)
- Non-security-config table rows (MFA Report, Admin Roles, Conditional Access list, App Registrations, etc.) were hidden on load because the JS status filter defaulted to `display:none` when no status checkboxes existed (#440)

## [1.10.1] - 2026-04-15

### Fixed
- Entra Security Config and EXO Security Config collectors returned 0 items due to
  `Add-Setting @{ }` hashtable literal in catch blocks binding entire object to `$Category` (#431)
- Authenticator fatigue protection check threw 'Cannot index into a null array' when
  `featureSettings` sub-properties are absent on fresh tenants (#431)
- Password hash sync check swallowed result via throw-to-catch anti-pattern;
  null org data now emits a Review row instead of a silent Write-Warning (#431)

## [1.10.0] - 2026-04-15

### Added
- Remediation Action Plan page in HTML report with severity/section chip filters (#401)
- Per-table column visibility picker (CheckId, Category, RecommendedValue hidden by default)
- Universal compact/expand toggle for all section tables
- Bar chart in Remediation Action Plan header showing checks by section
- Numbered index column in Appendix: Checks Run table
- Purview compliance checks: DLP workload coverage, alert policies, auto-labeling, comms compliance (#409)
- XLSX compliance matrix: 5 new SCF columns (ImpactSeverity, SCFDomain, CSFFunction, etc.) and Verification sheet (#408)
- CheckID v2.0.0 schema compatibility (scf/impactRating objects, E3/E5 licensing minimum) (#405)
- 8 missing registry entries restored: CA-NAMEDLOC-001, CA-REPORTONLY-001, CA-SESSION-001, SPO-ACCESS-001/002, SPO-SITE-001/002, SPO-VERSIONING-001 (#411)
- Project CLAUDE.md with architecture overview and key workflows (#411)

### Changed
- QuickScan auto-applies compact report format (SkipCoverPage, SkipExecutiveSummary, SkipComplianceOverview)
- PSGallery package optimized (~8MB to ~4MB via PNG compression and JSON minification)

### Fixed
- Bar chart section counts were all zero due to ForEach-Object `$_` variable shadowing in nested Where-Object
- Remediation Action Plan chart card visual cohesion (removed double-card background, added left border divider)
- Severity row hover now shows white text on all section, data, and remediation tables (removed opacity fade)
- Null-array exceptions in Entra password checks when directory settings or authenticator feature settings are absent (#426)
- Null-array exceptions in CA sign-in frequency checks when sessionControls is absent from a policy (#426)
- EXO hidden mailboxes OPATH filter boolean type mismatch causing 400 Bad Request errors (#425)
- EXO transient server-side errors now caught and reported as Review status instead of surfacing as warnings (#425)
- Get-Mailbox ResultSize warnings suppressed with -WarningAction SilentlyContinue (#425)
- Issues log now captures technical collector failures, not only permission errors (#425)
- DNS false positives for .onmicrosoft.com domains filtered at source (carried from #397)

## [1.9.0] - 2026-04-07

### Added
- **QuickScan triage report format** -- `-QuickScan` now automatically omits the cover page, executive summary, and compliance overview to produce a compact, action-focused report. Each section can be individually re-enabled with `-SkipCoverPage:$false`, `-SkipExecutiveSummary:$false`, or `-SkipComplianceOverview:$false`. (#372)

### Fixed
- **DNS false-positive failures for .onmicrosoft.com domains** -- SPF, DKIM, and DMARC checks were evaluating Microsoft-managed `.onmicrosoft.com` accepted domains and marking tenants as Fail when those domains had no DNS records (they cannot, by design). These domains are now filtered at the source before any DNS check runs. (#394)

## [1.8.1] - 2026-04-07

### Fixed
- **Connection profile + app reg regression** -- `Test-GraphTokenValid` was running before the first Graph connection, causing all Graph-dependent sections to be skipped with "Graph token expired" on every run. The check now only fires when Graph was already connected in a prior section. (#395)

## [1.8.0] - 2026-04-07

### Added
- **6 new SharePoint security checks** -- site sharing vs tenant policy (SPO-SITE-001), sensitive site external sharing (SPO-SITE-002), site admin visibility (SPO-SITE-003), CA coverage for SharePoint (SPO-ACCESS-001), unmanaged device sync restriction (SPO-ACCESS-002), version history configuration (SPO-VERSIONING-001). Registry: 304 entries (219 automated). (#382)
- **Device code token expiry detection** -- `Test-GraphTokenValid` added to AssessmentHelpers; pre-section token check skips Graph-dependent collectors with a Warning if the token has expired mid-run; startup warning advises using Interactive or Certificate auth for long assessments. (#380)

### Changed
- **SharePoint Review statuses replaced with Warning** -- SPO-SESSION-001, SPO-MALWARE-002, SPO-B2B-001, SPO-SHARING-008 now emit Warning with "Could not verify" when the Graph/beta API is unavailable, instead of silently returning Review. (#383)
- **SharePoint sharing thresholds hardened** -- SPO-SHARING-001 `externalUserAndGuestSharing` escalated to Fail; SPO-SHARING-004 anonymous links escalated to Fail; SPO-SHARING-003/005/006 null/missing values escalated to Warning; SPO-SYNC-002 and SPO-LOOP-001/002 evaluate to Pass/Warning/Review instead of always Info. (#381)
- **Power BI API failures now surface as Warning** -- connection errors no longer silently set `$allSettings = @()` causing all CIS 9.x checks to return Review; a sentinel Warning entry is emitted with "Could not verify -- API unavailable". (#357)
- **CI line coverage gate raised from 50% to 65%** -- reflects improved test baseline after 495-test coverage sweep (PRs #386-#388). (#389)

## [1.7.0] - 2026-04-06

### Added
- **`-DryRun` switch** -- preview sections, services, Graph scopes, and check counts without connecting or collecting data. Useful for first-time setup validation and CI/CD dry runs. (#363)
- **5 new Conditional Access security checks** -- report-only policy detection (CA-REPORTONLY-001), trusted IP named location risk (CA-NAMEDLOC-001), persistent browser without device compliance (CA-SESSION-001), combined risk policy anti-pattern (CA-RISKPOLICY-001), Tier-0 role coverage gaps (CA-ROLECOVERAGE-001). Registry: 298 entries (214 automated). (#368)
- **Enriched sidebar nav badges** -- sections without security findings now show contextual badges: gray "skip" for skipped sections, neutral item count for inventory/data sections. (#374)
- **License-skipped check details in compliance overview** -- callout now lists each skipped check by ID, name, and required service plan instead of just a count. (#360)

### Changed
- **Framework catalog "Findings" renamed to "Automated Checks"** -- clarifies the distinction between our security checks and the framework's control definitions. Coverage column now shows percentages with hover tooltip for fractions. (#369, #374)
- **Framework scoring aligned** -- Info-status findings excluded from pass rate denominators in both ComplianceOverview and FrameworkCatalog. Warning and Review shown as separate columns in catalog group tables instead of lumped "Other". (#369, #373)
- **Section header layout** -- collector chips moved directly under heading for visibility, callouts wrapped in flex container for side-by-side display, duplicate Expand/Collapse buttons removed. (#351, #356)
- **Persistent banners** -- hero banner and QuickScan banner now visible on every page in paginated mode, not just the overview. (#356, #359)
- **All 15 framework tags colored** -- fixed CSS class mismatches for Essential Eight, CIS Controls v8, and Entra STIG. Each framework now has a unique color in both light and dark mode. (#374)
- **Chip error text widened** -- max-width increased from 140px to 280px, expanded state unlimited. Collector chip max-width increased from 340px to 480px. (#356)

### Fixed
- **License gating ran before Graph connection** -- `Resolve-TenantLicenses` called `Get-MgSubscribedSku` before Graph connected, causing a warning on every run and silently disabling license gating. Moved to post-Graph-connect block with isolated error handling. (#353, #355)
- **Services not disconnected after assessment** -- Graph, EXO, and Purview sessions now cleanly disconnect after assessment completes. (#354, #355)
- **Progress summary printed twice** -- silent initialization before connection, authoritative summary with license data printed once after Graph connects. (#355)

## [1.6.0] - 2026-04-03

### Added
- Value Opportunity integration tests validating full collector pipeline (#348)
- Unit tests for Build-ValueOpportunityHtml report rendering (#348)
- MailboxSettings.Read Graph permission in app registration setup
- Purview.ApplicationAccess and EXO API permissions in consent function
- CheckId cross-reference validation in sku-feature-map tests

### Changed
- Replaced STANDARD sentinel in sku-feature-map.json with real Microsoft service plan IDs for accurate license detection (#346)
- Value Opportunity bar chart colors now use CSS variables for dark mode support
- Improved table header hover transitions across report

### Fixed
- Value Opportunity showing 0% adoption due to STANDARD sentinel auto-licensing all features (#346)
- Secure Score M365 Average showing N/A due to Graph SDK AdditionalProperties deserialization (#350)
- Broken CSS variable reference (--m365a-bg) in Value Opportunity stat cards
- Duplicate .section-description CSS rule in report template
- PSScriptAnalyzer failure from unapproved verb Analyze-ValueOpportunity (#350)

## [1.5.0] - 2026-04-03

### Added
- **License-aware check gating** -- automatically skips checks requiring service plans the tenant does not have (e.g., PIM checks skipped on E3-only tenants). Uses `Get-MgSubscribedSku` service plan detection instead of tier-based mapping to handle bundles, add-ons, and standalone licenses correctly. 25 checks mapped to specific plans (AAD_PREMIUM_P2, ATP_ENTERPRISE, LOCKBOX_ENTERPRISE, INTUNE_A, INFORMATION_PROTECTION_COMPLIANCE). Compliance overview shows info callout with skip count. (#268, #333)
- **`-QuickScan` switch** -- runs only Critical and High severity checks for faster CI/CD pipelines and daily monitoring. Collectors with no qualifying checks are skipped entirely. Report shows amber "Quick Scan Mode" banner. Available in wizard as option 6. Composes with license gating for smallest possible check set. (#273, #335)
- **Security Defaults gap analysis** -- new check ENTRA-SECDEFAULT-002 evaluates CA policy coverage across 4 areas (MFA-all, legacy auth block, admin MFA, Azure Management MFA) when Security Defaults is OFF. Pass/Review/Fail based on coverage. Self-contained Graph call, no cross-collector dependency. (#270, #332)
- **App security cluster** -- 21 new enterprise application security checks (ENTRA-ENTAPP-001 through 021) covering Tier 0 permission classification, credential hygiene, attack path analysis, reply URI/consent validation, and verified publisher enforcement. Expanded dangerous permissions from 10 to 49 (41 Tier 0 + 8 Tier 1). (#324, #325, #326, #328)
- **Entra ID STIG V1R1** -- 15th compliance framework with 10 Entra-specific DISA STIG controls and severity-coverage scoring. (#327, #328)
- **Microsoft Fluent UI sidebar icons** -- replaced 16 custom SVGs with official Fluent UI System Icons (Regular 20px, MIT licensed) for consistent Microsoft product aesthetic. (#305, #330)
- **Email tabbed protocol cards** -- replaced accordion with tabbed interface for SPF/DKIM/DMARC/MTA-STS explainers. ARIA accessible, responsive, print-friendly. (#307, #331)

### Changed
- **Registry licensing schema** -- migrated from tier-based `licensing.minimum` (E3/E5) to service plan detection `licensing.requiredServicePlans` (array of ServicePlanName values). OR logic: check runs if tenant has any listed plan. 294 entries migrated. (#268, #333)
- **Initialize-CheckProgress** -- now accepts composable `TenantLicenses` and `SeverityFilter` parameters for license gating and QuickScan respectively. (#268, #273)
- **Registry expanded** -- 295 entries (211 automated), up from 294.

### Fixed
- **Entra STIG scoring** -- corrected scoring method from invalid `pass-rate` to `severity-coverage`. (#329)

## [1.2.0] - 2026-04-02

### Added
- **Admin MFA strength classification** -- MFA Report now includes `MfaStrength` column (Phishing-Resistant/Standard/Weak/None) and new ENTRA-ADMIN-004 security check flags Global Administrators lacking phishing-resistant MFA methods. (#318)
- **Paginated report navigation** -- sidebar nav with section list, status badges, hash routing, browser back/forward, keyboard arrows, "Show All" toggle, and mobile hamburger menu. Report sections are now focused pages instead of one long scroll. (#288, #303)
- **Compact hero banner** -- dark branded banner with cropped logo replaces full-screen cover page on screen. Full cover preserved for print/PDF only. (#306)
- **Service-area breakdown chart** -- SVG stacked bar chart in executive summary showing pass/fail/warning/review per service area. Uses CSS variables for dark mode. (#276, #293)
- **Inline explanation callouts** -- per-section "Read More..." toggle consolidating section descriptions, protocol explainers, and contextual tips under one collapsed control. (#275, #292, #306)
- **Checks-run appendix** -- audit trail at end of report listing every security check executed with CheckId, Setting, Category, Status, and Section. (#278, #294)
- **RiskSeverity column in XLSX** -- compliance matrix now includes color-coded risk severity (Critical/High/Medium/Low) from risk-severity.json. (#278, #294)
- **`-OpenReport` switch** -- auto-opens the HTML report in the default browser after generation. Wired through both Export-AssessmentReport.ps1 and Invoke-M365Assessment.ps1. (#278, #294)
- **Footer repo link** -- "Generated by M365 Assess" is now a clickable link to the GitHub repo. (#306)

### Changed
- **Get-EntraSecurityConfig.ps1 decomposed** -- 1,753-line monolith split into ~110-line orchestrator + 5 focused helpers (PasswordAuth, AdminRole, ConditionalAccess, UserGroup, Helpers). Migrated to SecurityConfigHelper contract. (#256, #290)
- **Get-DefenderSecurityConfig.ps1 decomposed** -- 1,040-line monolith split into ~90-line orchestrator + 6 focused helpers (AntiPhishing, AntiSpam, AntiMalware, SafeAttLinks, PresetZap, Helpers). Migrated to SecurityConfigHelper contract. (#257, #291)
- **All 13 collectors now on SecurityConfigHelper contract** -- `$deferredCollectors` exclusion list eliminated. (#290, #291)
- **Collector tables expanded by default** -- pagination removes the need to collapse content for scroll management. (#306)
- **Combined Overview page** -- Executive Summary and Organization Profile merged into single sidebar entry. (#306)
- **Asset discovery priority** -- cropped logo variants preferred over full-size originals. (#306)

## [1.1.0] - 2026-04-01

### Added
- **SecurityConfigHelper contract** -- shared `Initialize-SecurityConfig`, `Add-SecuritySetting`, and `Export-SecurityConfigReport` functions eliminate duplicated `Add-Setting` boilerplate across collectors. ValidateSet enforcement on Status field rejects invalid values at the source. (#236, #282)
- **74 contract tests** -- unit tests for all 3 SecurityConfigHelper functions plus structural compliance tests verifying all 11 migrated collectors follow the contract pattern. Full suite: 811 passing. (#238, #285)
- **13 public module cmdlets** -- individual security collectors exported as `Get-M365*SecurityConfig` functions. Users can now run `Get-M365ExoSecurityConfig`, `Get-M365EntraSecurityConfig`, etc. standalone after `Import-Module M365-Assess`. (#241, #287)
- **Graph API scope validation** -- pre-flight permission check runs after first Graph connection, warning about missing scopes grouped by affected section. Detects app-only auth and skips gracefully. (#272, #281)
- **Mailbox delegation audit** -- `Get-MailboxPermissionReport.ps1` wired into Email section orchestrator for FullAccess/SendAs/SendOnBehalf reporting. (#269, #280)
- **Hidden mailbox detection** -- `EXO-HIDDEN-001` check flags user mailboxes hidden from GAL as potential compromise indicators, mapped to MITRE T1564. (#277, #280)

### Changed
- **Export-AssessmentReport.ps1 decomposed** -- 4,278-line monolith split into 4 focused files: `ReportHelpers.ps1` (225 lines), `Build-SectionHtml.ps1` (1,355 lines), `Get-ReportTemplate.ps1` (2,411 lines), and a 341-line orchestrator. Zero behavior change. (#235, #286)
- **8 collectors migrated to SecurityConfigHelper** -- replaced ~240 lines of duplicated boilerplate across Forms, Intune, Compliance, PowerBI, Purview Retention, DNS, EntApp, and CA collectors. (#283, #284)
- **Module install prompts improved** -- ImportExcel and MicrosoftPowerBIMgmt promoted from Optional to Recommended tier with `[Y/n]` default-yes prompts and NonInteractive auto-install. (#254, #280)

## [1.0.1] - 2026-03-30

### Fixed
- **Defender preset security policies** -- tenants with Standard or Strict preset security policies enabled no longer show false failures for anti-phishing, anti-spam, anti-malware, Safe Links, and Safe Attachments checks. Preset-managed policies are detected via `Get-EOPProtectionPolicyRule` and `Get-ATPProtectionPolicyRule` and reported as "Managed by [Standard/Strict] preset security policy" with Pass status. (#245)

## [1.0.0] - 2026-03-30

### Added
- **First public release** -- M365 Assess is now a proper PowerShell module ready for PSGallery publishing
- 8 Graph sub-modules declared in manifest RequiredModules (was 3) -- `Install-Module M365-Assess` now pulls in all dependencies
- 37 new Pester tests across 6 files: Connect-Service, Resolve-DnsRecord, Test-BlockedScripts, SecureScoreReport, StrykerIncidentReadiness, HybridSyncReport
- Interactive optional module install prompt -- users are offered to install ImportExcel and MicrosoftPowerBIMgmt when missing (default N)
- ImportExcel pre-flight detection with XLSX export skip warning
- Module version table displayed after successful repair
- Coverage summary in CI workflow job summary
- Skip-nav link, `.sr-only` utility, ARIA attributes, and table captions for HTML report accessibility
- `docs/QUICKSTART.md` for first-run setup on fresh Windows machines

### Changed
- **Dark mode CSS variables** -- cloud badges, DKIM badges, and status badges now use CSS variables instead of hardcoded hex; 11 redundant `body.dark-theme` overrides removed
- **Error handling standardized** -- `Assert-GraphConnection` helper replaces 56 duplicated connection checks across 28 collectors (-252 lines)
- All `ErrorActionPreference = 'Continue'` files now have explanatory comments
- README updated for `src/M365-Assess/` module structure -- all examples use `Import-Module` pattern
- "Azure AD Connect" renamed to "Microsoft Entra Connect" throughout
- Null comparisons updated to PowerShell best-practice `$null -ne $_` form
- Magic `Start-Sleep` values replaced with named `$errorDisplayDelay` constant
- Empty check progress now shows feedback message instead of silent return

### Fixed
- DKIM badges had no dark mode support -- appeared as light-theme colors on dark backgrounds
- Hardcoded badge text colors broke dark mode contrast in some themes

## [0.9.9] - 2026-03-29

### Changed
- **Repo restructure** — all module files moved to `src/M365-Assess/` for clean PSGallery publishing (`Publish-Module -Path ./src/M365-Assess`)
- **Orchestrator decomposition** — `Invoke-M365Assessment.ps1` reduced from 2,761 to 971 lines; 8 focused modules extracted to `Orchestrator/` directory
- **`.psm1` module structure** — proper `M365-Assess.psm1` wrapper with `FunctionsToExport`, `Import-Module` and `Get-Command` now work correctly
- **Assets consolidated** — two `assets/` folders merged into single `src/M365-Assess/assets/` (branding + SKU data)

### Removed
- **ScubaGear integration** — removed wrapper, permissions script, docs, and all tool-specific code paths. CISA SCuBA compliance framework data retained

### Added
- **PSGallery publish workflow** — `release.yml` validates, creates GitHub Release, and publishes to PSGallery on version tags
- **21 PSGallery readiness tests** — manifest validation, FileList integrity, module loading, package hygiene
- **Expanded PSGallery tags** — Compliance, Audit, NIST, SOC2, HIPAA, ZeroTrust, SecurityBaseline
- PSGallery install instructions in README and release process in CONTRIBUTING.md
- Interactive Module Repair with `-NonInteractive` support
- Blocked script detection (NTFS Zone.Identifier)
- Section-aware module detection
- EXO version pinning to 3.7.1
- msalruntime.dll auto-fix
- 24 Pester tests for module repair, headless mode, and blocked script detection

## [0.9.8] - 2026-03-20

### Added
- **Stryker Incident Readiness** — 9 new security checks ported from StrykerScan, covering attack vectors from the Stryker Corporation cyberattack (March 2026):
  - ENTRA-STALEADMIN-001: Admin accounts inactive >90 days
  - ENTRA-SYNCADMIN-001: On-prem synced admin accounts (compromise path)
  - CA-EXCLUSION-001: Privileged admins excluded from CA policies
  - ENTRA-ROLEGROUP-001: Unprotected groups in privileged role assignments
  - ENTRA-APPS-002: App registrations with dangerous Intune write permissions
  - INTUNE-MAA-001: Multi-Admin Approval not enabled
  - INTUNE-RBAC-001: RBAC role assignments without scope tags
  - ENTRA-BREAKGLASS-001: Break-glass emergency access account detection
  - INTUNE-WIPEAUDIT-001: Mass device wipe activity (attack indicator)
- New collector: `Security/Get-StrykerIncidentReadiness.ps1` with full control registry mappings (NIST 800-53, CISA SCuBA, CIS M365 v6, ISO 27001, MITRE ATT&CK)
- Automated security check count increased from 160 to 169

## [0.9.7] - 2026-03-19

### Added
- XLSX export auto-discovers framework columns from JSON definitions (#138)
- `-CisBenchmarkVersion` parameter for future CIS v7.0 upgrade path (#156)
- CheckID PSGallery module as primary registry source with local fallback (#139)
- Profile-based frameworks render as inline tags in XLSX (e.g., `1.1.1 [E3-L1] [E5-L1]`)
- 3 new Pester tests for Import-ControlRegistry (severity overlay, CisFrameworkId, fallback)

### Changed
- DLP collector removes redundant session checks, saving ~15-30s per run (#164)
- XLSX export uses 14 dynamic framework columns (was 13 hardcoded)
- Import-ControlRegistry accepts `-CisFrameworkId` parameter for reverse lookup
- CI sync-checkid job renamed to reflect fallback cache role

### Removed
- 17 legacy flat framework properties from finding object (CisE3L1, Nist80053Low, etc.)
- Redundant `Get-Command` and `Get-Label` session checks from DLP collector

## [0.9.6] - 2026-03-19

### Added
- JSON-driven framework rendering: auto-discover frameworks from `controls/frameworks/*.json` via `Import-FrameworkDefinitions.ps1` (#67)
- `Export-ComplianceOverview.ps1`: extracted compliance overview into standalone function (~230 lines)
- `Frameworks` hashtable on each finding object for dynamic framework access
- Wizard Report Options step: toggle Compliance Overview, Cover Page, Executive Summary, Remove Branding, and Limit Frameworks interactively
- Numbered framework sub-selector with all 13 families and Select All/None shortcuts
- `-AcceptedDomains` parameter on `Get-DnsSecurityConfig.ps1` for cached domain passthrough
- CSS classes for new framework tags: `.fw-fedramp`, `.fw-essential8`, `.fw-mitre`, `.fw-cisv8`, `.fw-default`, `.fw-profile-tag` (light + dark theme)
- 13 Pester tests for `Import-FrameworkDefinitions`
- `FedRAMP`, `Essential8`, `MITRE`, `CISv8` added to `-FrameworkFilter` ValidateSet

### Changed
- Compliance overview now renders 14 framework-level columns (down from 16 profile-level columns) with inline profile tags
- CI consolidated from 5 jobs to 3: single "Quality Gates" job (lint + smoke + version), full Pester, and push-only CheckID sync
- Branch protection enabled on `main` requiring Quality Gates to pass before merge
- Public group owner check uses client-side visibility filter (avoids `Directory.Read.All` requirement)
- Orchestrator passes cached accepted domains to deferred DNS collector (avoids EXO session timeout)
- Framework JSON fixes: `displayOrder`/`description` added to cis-m365-v6 and nist-800-53, `soc2-tsc` frameworkId corrected to `soc2`, Unicode corruption fixed in hipaa/stig/cmmc

### Removed
- 12 catalog CSV files in `assets/frameworks/` (replaced by `totalControls` in framework JSONs, -2,833 lines)
- Hardcoded `$frameworkLookup`, `$allFrameworkKeys`, `$cisProfileKeys`, `$nistProfileKeys` from report script

## [0.9.5] - 2026-03-17

### Changed
- Remove all backtick line continuations from 10 security collectors (1,216 total), replacing with splatting (@params) pattern (#130, #131, #132)
- Document ErrorActionPreference strategy with inline comments across all 12 collectors (#135)

### Added
- Write-Warning when progress display helpers (Show-CheckProgress.ps1, Import-ControlRegistry.ps1) are missing (#133)
- `-CheckOnly` staleness detection switch for Build-Registry.ps1 (#134)
- Pester regression test scanning collectors for backtick line continuations (#136)
- CONTRIBUTING.md with error handling convention documentation (#135)

## [0.9.4] - 2026-03-15

### Added
- Cross-platform CI: lint + smoke tests on ubuntu-latest and macos-latest (#103)
- PSGallery feasibility report (`docs/superpowers/specs/2026-03-15-psgallery-feasibility.md`)

### Changed
- CI lint job now runs on all 3 platforms (Windows, Linux, macOS)
- New `smoke-tests` job runs platform-agnostic Pester tests cross-platform
- Full Pester suite and version check remain Windows-only
- PSGallery packaging (#120) deferred to v1.0.0 (requires .psm1 wrapper restructuring)

## [0.9.3] - 2026-03-15

### Added
- Copy-to-clipboard button for PowerShell remediation commands in HTML report (#121)
- Pester consistency tests for metadata drift prevention (#104)
  - Manifest FileList coverage, framework count, section names, registry integrity, version consistency

### Fixed
- Dynamic zebra striping now applies to td cells for dark mode visibility (#125)

## [0.9.1] - 2026-03-15

### Changed
- **Breaking:** `-ClientSecret` parameter now requires `[SecureString]` instead of plain text (#111)
- EXO/Purview explicitly reject ClientSecret auth instead of silent fallthrough (#112)
- Framework count in exec summary uses dynamic `$allFrameworkKeys.Count` instead of hardcoded 12 (#100)

### Fixed
- PowerBI 404/403 error parsing with actionable messages (#106)
- SharePoint 401/403 guides users to consent `SharePointTenantSettings.Read.All` (#116)
- Teams beta endpoint errors use try/catch + Write-Warning instead of SilentlyContinue (#115)
- Null-safe `['value']` array access across 5 collector files (47 insertions) (#114)
- PIM license vs config detection distinguishes "not configured" from "missing P2 license" (#117)
- SOC2 SharePoint dependency probe with module-missing vs not-connected messaging (#110)
- DeviceCodeCredential stray errors no longer crash Entra and Teams collectors
- PowerBI child process no longer prompts for Service parameter

### Added
- 5 new Pester tests for PowerBI disconnected, 403, and 404 scenarios (#113)
- COMPLIANCE.md updated to 149 automated checks, 233 registry entries (#99)
- CONTRIBUTING.md with Pester testing guidance and PR template checklist (#101)
- Registry README documenting CSV-to-JSON build pipeline (#102)

## [0.9.0] - 2026-03-14

### Added
- Power BI security config collector with 11 CIS 9.1.x checks (`PowerBI/Get-PowerBISecurityConfig.ps1`)
- 14 Pester tests for Power BI collector (pass/fail/review scenarios)
- `-ManagedIdentity` switch for Azure managed identity authentication (Graph + EXO)
- `-ClientSecret` parameter exposed on orchestrator for app-only Graph auth
- Power BI section wired into orchestrator (opt-in), Connect-Service, wizard, and collector maps
- PowerBI and ActiveDirectory added to report `sectionDisplayOrder`
- SECURITY.md and COMPATIBILITY.md added to README documentation index

### Changed
- Registry updated: 11 Power BI checks now automated (149 total automated, 233 entries)
- Section execution reordered to minimize EXO/Purview reconnection thrashing
- ScubaProductNames help text corrected to "seven products" (includes `powerbi`)
- `.PARAMETER Section` help now lists all 13 valid values
- Manifest FileList updated with 7 previously missing scripts (Common helpers + SOC2)

### Fixed
- 6 validated issues from external code review addressed on this branch

## [0.8.5] - 2026-03-14

### Changed
- Version management centralized to `M365-Assess.psd1` module manifest (single source of truth)
- Runtime scripts (`Invoke-M365Assessment.ps1`, `Export-AssessmentReport.ps1`) now read version from manifest via `Import-PowerShellDataFile`
- Removed `.NOTES Version:` lines from 23 scripts (no longer needed)
- CI version consistency check simplified from 25-file scan to 3-location verification

## [0.8.4] - 2026-03-14

### Added
- Pester unit tests for all 9 security config collectors (CA, EXO, DNS, Defender, Compliance, Intune, SharePoint, Teams + existing Entra), bringing total test count from 137 to 236
- Edge case test for missing Global Administrator directory role

### Changed
- Org attribution updated to Galvnyz across repository
- CLAUDE.md testing policy updated: Pester tests are now part of standard workflow (previously "on demand only")

### Fixed
- Unsafe array access in Get-EntraSecurityConfig.ps1 when Global Admin role is not activated (#88)
- Unsafe array access in Export-AssessmentReport.ps1 when tenantData is empty (#89)

## [0.8.3] - 2026-03-14

### Added
- Dark mode toggle with CSS variable theming and accessibility improvements
- Email report section redesigned with improved flow and categorization

### Fixed
- Print/PDF layout broken for client delivery (#78)
- MFA adoption metric using proxy data instead of registration status (#76)

## [0.8.2] - 2026-03-14

### Added
- GitHub Actions CI pipeline: PSScriptAnalyzer, Pester tests, version consistency checks
- 137 Pester tests across smoke, Entra, registry, and control integrity suites
- Dependency pinning with compatibility matrix

### Fixed
- Global admin count now excludes breakglass accounts (#72)

## [0.8.1] - 2026-03-14

### Added
- 6 CIS quick-win checks: admin center restriction (5.1.2.4), emergency access accounts (1.1.2), password hash sync (5.1.8.1), external sharing by security group (7.2.8), custom script on personal sites (7.3.3), custom script on site collections (7.3.4)
- Authentication capability matrix with auth method support, license requirements, and platform requirements

### Changed
- Registry expanded to 233 entries with 138 automated checks
- Synced version numbers across all 23 scripts to 0.8.1
- CheckId Guide rewritten with current counts, sub-numbering docs, supersededBy pattern, and new-check checklist
- Added Show-CheckProgress and Export-ComplianceMatrix to version tracking list

### Fixed
- Dashboard card coloring inconsistency in Collaboration section (switch statement semicolons)
- Added ActiveDirectory and SOC2 sections to README Available Sections table

## [0.8.0] - 2026-03-14

### Added
- Conditional Access policy evaluator collector with 12 CIS 5.2.2.x checks
- 14 Entra/PIM automated CIS checks (identity settings + PIM license-gated)
- DNS security collector with SPF/DKIM/DMARC validation
- Intune security collector (compliance policy + enrollment restrictions)
- 6 Defender and EXO email security checks
- 8 org settings checks (user consent, Forms phishing, third-party storage, Bookings)
- 3 SharePoint/OneDrive checks (B2B integration, external sharing, malware blocking)
- 2 Teams review checks (third-party apps, reporting)
- Report screenshots in README (cover page, executive summary, security dashboard, compliance overview)
- Updated sample report to v0.8.0 with PII-scrubbed Contoso data

### Changed
- Registry expanded to 227 entries with 132 automated checks across 13 frameworks
- Progress display updated to include Intune collector
- 11 manual checks superseded by new automated equivalents

## [0.7.0] - 2026-03-12

### Added
- 8 automated Teams CIS checks (zero new API calls)
- 8 automated Entra/SharePoint CIS checks (2 new API calls)
- Compliance collector with 4 automated Purview CIS checks
- 5 automated EXO/Defender CIS checks
- Expanded automated CIS controls to 82 (55% coverage)

### Fixed
- Handle null `Get-AdminAuditLogConfig` response in Compliance collector

## [0.6.0] - 2026-03-11

### Added
- Multi-framework security scanner with SOC 2 support (13 frameworks total)
- XLSX compliance matrix export (requires ImportExcel module)
- Standardized collector output with CheckId sub-numbering and Info status
- `-SkipDLP` parameter to skip Purview connection

### Changed
- Report UX overhaul: NoBranding switch, donut chart fixes, Teams license skip
- App Registration provisioning scripts moved to `Setup/`
- README restructured into focused documentation files

### Fixed
- Detect missing modules based on selected sections
- Validate wizard output folder to reject UPN and invalid paths

## [0.5.0] - 2026-03-10

### Added
- Security dashboard with Secure Score visualization and Defender controls
- SVG donut charts, horizontal bar charts, and toggle visibility
- Compact chip grid replacing collector status tables

### Changed
- Report UI overhaul with dashboards, hero summary, Inter font
- Restyled Security dashboard to match report layout pattern

### Fixed
- Hybrid sync health shows OFF when sync is disabled
- Dark mode link color readability
- Null-safe compliance policy lookup and ScubaGear error hints

## [0.4.0] - 2026-03-09

### Added
- Light/dark mode with floating toggle, auto-detection, and localStorage persistence
- Connection transparency showing service connection status
- Cloud environment auto-detection (commercial, GCC, GCC High, DoD)
- Device code authentication flow for headless environments
- Tenant-aware output folder naming

### Fixed
- ScubaGear wrong-tenant auth
- Logo visibility in dark mode

## [0.3.0] - 2026-03-08

### Added
- Initial release of M365 Assess
- 8 assessment sections: Tenant, Identity, Licensing, Email, Intune, Security, Collaboration, Hybrid
- Self-contained HTML report with cover page and branding
- CSV export for all collectors
- Interactive wizard for section selection and authentication
- ScubaGear integration for CISA baseline scanning
- Inventory section (opt-in) for M&A due diligence
