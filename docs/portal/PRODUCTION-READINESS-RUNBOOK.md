# M365-Assess Portal — Production Readiness, Security & Onboarding Runbook

_Last updated: 2026-12-14 (MASTER_PLAN Phase 11 + First-Class MSP Clients)._

This runbook covers hosting, TLS & security hardening, portal self-backup & disaster recovery, and end-to-end **Microsoft 365 Business Premium** client onboarding.

---

## 1. Hosting & Deployment Architecture

### Recommended MSP Deployment Model
- **Dedicated single-MSP host** (Windows Server 2022/2025 or hardened Linux VM — Windows Server is recommended when running PowerShell Exchange Online / Teams / SharePoint certificate-auth workers natively).
- **Loopback-only binding:** Bind the BFF (`127.0.0.1:4000`) and Web UI (`127.0.0.1:3000`) strictly to localhost. Terminate TLS 1.3 at a reverse proxy (Caddy, Nginx, or IIS ARR) with HSTS and IP allow-listing / VPN / Entra Application Proxy in front.
- **Separate data volumes:** Store the SQLite database (`PORTAL_DB_PATH`) and immutable Evidence Locker + artifact directory (`PORTAL_ARTIFACT_PATH`) on a dedicated encrypted volume (BitLocker / LUKS) with regular off-host snapshot replication.
- **Process supervision:** Run BFF + Web as managed services (Windows Service via NSSM/WinSW or Linux `systemd`) with automatic restart on failure and structured JSON log shipping to your SIEM.

### Required Environment & Secrets Isolation
- Never commit `.env`, `portal.db`, client PFX certificates, or client secrets to version control.
- Tenant reader & operator credentials are stored exclusively in the host OS keystore (`portal/bff` passes only a `credentialRef` + non-secret metadata into worker job files; secret material is resolved inside the child PowerShell worker process and scrubbed from diagnostics).
- Set `PORTAL_APP_PACKAGE_SECRET` (32+ random bytes) if hosting Intune Win32/LOB app packages.
- Enforce `NODE_ENV=production` and Entra ID OIDC SSO for operator sign-in before exposing the portal to technicians.

---

## 2. Security Audit Checklist (Pre-Client Go-Live)

Before onboarding production client tenants, verify every control below:

| Domain | Control / Invariant | Verification |
|---|---|---|
| **RMM Script Dispatch** | Off by default per RMM connection (`dispatchEnabled = false`); requires the admin-only `Endpoint.RmmScriptDispatch.Execute` permission (not held by the built-in editor role); allow-listed script IDs only (zero arbitrary script text); prototype-pollution params rejected; tenant-to-connection binding fails closed (the connection must be mapped to the tenant or explicitly assigned); all output archived to Evidence Locker. | `portal/bff/src/security-audit.test.ts` |
| **RMM Connection Credentials** | Each connection reads only its own server-minted keystore entry `rmm/<connectionId>`; client-supplied references are rejected; credentials are write-only (`PUT /v1/integrations/rmm/connections/{id}/secret`) and must be vendor-shaped JSON, never forwarded as a raw bearer token; base URLs must be `https://` on the vendor's domain unless an admin holds `CIPP.Admin.RmmCustomHost`; creating or changing connections requires global tenant scope. Connections created before T-0996 must have their credential re-entered. | `portal/bff/src/security-audit.test.ts`, `portal/bff/src/routes/fleet-devices.test.ts` |
| **Credential Isolation** | Reader app (`purpose: "reader"`) used for all assessments and read-only workers; Operator app (`purpose: "operator"`) opt-in only for writes/remediations; backups refuse secret-bearing columns and never pack OS keystore / `.pfx` / `.key` files. | `portal/bff/src/security-audit.test.ts`, `portal/bff/src/backup/portal-snapshot.test.ts` |
| **Tenant Isolation** | Every tenant route enforces `requireTenantInScope(caller, tenantId)`; full-portal snapshots (`/v1/admin/portal-snapshots`) require `caller.tenantScope.all === true`; agent check-ins and uploads bind strictly to `agent.tenantId` derived from the constant-time-verified `X-Agent-Token`. | `portal/bff/src/security-audit.test.ts`, `portal/bff/src/routes/agent-e2e.test.ts` |
| **Evidence Locker & 6-Year Retention** | Write-once SHA-256 content-addressed blobs; zero `DELETE` API routes; read-time SHA-256 tamper verification (`EvidenceIntegrityError`); default **6-year (2,190-day)** retention hold on `evidence_policies` (configurable 365–3,650 days); daily `evidence-freshness` & `policy-review-overdue` alert scans. | `portal/bff/src/security-audit.test.ts`, `portal/bff/src/scheduler/compliance-alerts.test.ts` |
| **First-Party Agent & Remote Control** | Posture agent (`agent/`) is strictly read-only (`ADR-0020`); signed releases promote `pilot → all` with mandatory HTTPS URL, SHA-256 digest, and detached signature, and publishing needs the admin-only `Endpoint.AgentReleases.Publish`; agent `observedAt` is clamped to server time and enrolment never rebinds a device by hostname or while another agent is active on it; remote screen control is isolated via embedded MeshCentral (or separate RustDesk fallback) per `ADR-0021`, with a mandatory per-tenant device group, one device per MeshCentral node, and per-tenant broker accounts (`meshcentralUser` containing `{tenantId}`) required once more than one client has remote control enabled. | `docs/adr/ADR-0020-portal-agent.md`, `docs/adr/0021-remote-control-via-embedded-meshcentral.md` |

---

## 3. Portal Self-Backup & Disaster Recovery

The portal ships a consistent, WAL-safe **Portal Self-Backup & Verified Restore** workflow covering both the full SQLite database (`VACUUM INTO`) and all content-addressed Evidence Locker blobs while strictly excluding OS keystore secrets.

### Option A — Via Admin API (While Portal Is Running)
Requires global scope (`tenantScope.all === true`) and `Tenant.Backup.ReadWrite`:
1. **Create snapshot:** `POST /v1/admin/portal-snapshots` → creates `portal-snapshots/psnap_<uuid>.zip` + `.meta.json`.
2. **Verify integrity:** `POST /v1/admin/portal-snapshots/:snapshotId/verify` → checks manifest checksum, SQLite 3 header + SHA-256, and every Evidence Locker blob SHA-256.
3. **Download off-host:** `GET /v1/admin/portal-snapshots/:snapshotId/download` → copy the archive to immutable off-host storage (Azure Blob immutability / S3 Object Lock / encrypted NAS).

### Option B — Scheduled / Offline CLI (`portal/scripts/portal-backup.mjs`)
Ensure `@m365-assess/bff` is built (`npm run build --workspace @m365-assess/bff`), then:

```powershell
# 1. Create a consistent WAL-safe backup (safe while portal is running)
node portal/scripts/portal-backup.mjs backup `
  --db "C:\M365AssessData\portal.db" `
  --artifacts "C:\M365AssessData\artifacts" `
  --out "D:\OffsiteBackups\m365-assess"

# 2. Verify an archive offline (exit code 0 = valid, 2 = tampered/corrupt)
node portal/scripts/portal-backup.mjs verify `
  --archive "D:\OffsiteBackups\m365-assess\psnap_xxxx.zip"

# 3. Disaster recovery dry-run (verifies everything without modifying disk)
node portal/scripts/portal-backup.mjs restore `
  --archive "D:\OffsiteBackups\m365-assess\psnap_xxxx.zip" `
  --db "C:\M365AssessData\portal.db" `
  --artifacts "C:\M365AssessData\artifacts"

# 4. Stop portal services, then apply atomic restore (creates automatic .pre-restore-*.bak safety copy)
node portal/scripts/portal-backup.mjs restore `
  --archive "D:\OffsiteBackups\m365-assess\psnap_xxxx.zip" `
  --db "C:\M365AssessData\portal.db" `
  --artifacts "C:\M365AssessData\artifacts" `
  --apply
```

> **Important:** Because host OS keystore secrets are intentionally excluded from snapshot archives, restore or re-import the reader/operator app certificates into the replacement host's certificate store before restarting workers.

---

## 4. M365 Business Premium Client Onboarding & Dry-Run Walkthrough

Follow this end-to-end procedure for each standard MSP client on **Microsoft 365 Business Premium** (127 applicable CIS M365 v6.0.1 controls; 12 E5/P2-only controls automatically flagged as `Not Licensed`):

1. **Create Client Profile (`/clients` → Add Client):**
   - Create the MSP Client record with legal entity name (auto-populates Policies & SSP), primary & security contacts, default policy approver, and physical office sites. Works even before any M365 tenant is attached.
   - Select the Client in the top bar; all compliance, policy, evidence, agent, and network pages automatically scope to the active Client.
2. **Onboard & Link M365 Tenant(s) (`/clients/:id` → M365 Tenants & Enclaves tab):**
   - Click **+ Onboard New M365 Tenant** (or attach an existing unlinked tenant). Register the certificate-based **Reader** app (assessment & read-only workers) and opt-in **Operator** app (remediation & Intune baseline deployment).
   - For multi-tenant / CMMC clients (e.g., Commercial Corporate + GCC High CUI enclave), link each tenant with its role (`Commercial Corporate`, `GCC High`, `CUI Enclave`, `Subsidiary`), toggle **CUI Assessment Boundary** on enclave tenants, and optionally override **Per-Framework M365 Tenant Scope** (by default, CMMC / NIST 800-171 narrows to CUI-boundary tenants while CIS Controls v8 rolls up all in-scope tenants using strictest-fails).
   - Complete the one-time Fabric / Power BI tenant admin step documented in `docs/user/POWER-BI-SETUP.md`, and click **Test Connection** on `/tenants/:id` to confirm Graph, Exchange Online, Teams, SharePoint, and Power BI access.
3. **Configure Client Environment Profile (`/clients/:id` → Environment Profile tab):**
   - Select active surfaces (`m365`, `endpoint-windows`, `network`, `wireless`, `documentation`, plus `server-windows` / `server-linux` / `hypervisor` if present) and vendor stack (e.g., SonicWall FIPS, UniFi, Hyper-V, Intune-only).
   - Irrelevant controls automatically scope to `not-applicable` with explainable reasons, and manual checks select the client's exact vendor remediation playbooks.
4. **Enrol Frameworks (`/frameworks`):**
   - Enrol **CIS Controls v8 (IG1/IG2)** as the standard MSP baseline (plus **CIS M365 v6.0.1**, **HIPAA**, or **CMMC 2.0** if regulated).
   - Verify tenant Evidence Locker retention policy (`GET/PUT /v1/tenants/:id/evidence/policy`, default **6 years / 2,190 days**).
5. **Run Baseline M365 Assessment (`/runs`):**
   - Launch a full assessment run (for multi-tenant clients, switch enclaves with the top-bar Tenant/Enclave sub-selector to run each tenant). Findings automatically roll up into `/cis-benchmark`, `/frameworks/*`, and the immutable **Evidence Locker** (`/evidence`) with zero manual operator action.
6. **Connect Endpoint, Server & Network Telemetry (`/clients/:id` → Agents, RMM & Network tab):**
   - **Workstations (Intune-first):** Import your licensed CIS Windows 11 Build Kit via `Import-IntuneBaselinePackage.ps1` into `/intune/cis-baselines`, run **Preview Live Conflicts**, deploy to the **Pilot Ring** first, then run **Live Intune Readback** (`Compare-IntuneBaselineDrift.ps1`) to automate `WIN-*` controls.
   - **Windows / Linux / macOS Servers & Workstations:** Generate a Client-scoped enrolment token right in `/clients/:id` (with optional **Enclave/Tenant** and **Physical Site** tags) to enrol the read-only Go posture agent, or map the client's NinjaOne / ConnectWise Automate org on `/devices/all`.
   - **Network & Wireless:** Connect Auvik or NinjaOne NMS, import collector JSON / offline firewall config backups, or record manual devices + network boundary diagram on `/devices/network`.
7. **Remediate & Attest (`/cis-benchmark` & `/frameworks/cis-controls-v8`):**
   - Configure per-tenant remediation inputs and allow-list on `/remediation`.
   - Apply approved M365 remediations (before/after evidence captured automatically) and trigger batched section re-assessment.
   - Record manual decisions (with justification, owner, and review date) for remaining manual checks; open/track POA&M items on `/poam`.
8. **Publish Client Policies (`/policies`):**
   - Instantiate the client's policy set from the 20 built-in templates (variables auto-filled from Client legal name + primary domain + Environment Profile), record approval, and publish immutable SHA-256 versions into Evidence Locker to satisfy documentation controls.
9. **Review Coverage Gaps & Produce Assessor Deliverables:**
   - Check `/frameworks/coverage-gaps` to verify manual vs. automated coverage across surfaces/OSes.
   - Export the **CIS Deliverable** (Word/HTML/CSV/JSON), **SSP & POA&M** (`/ssp`, `/poam`), and offline-verifiable **Auditor Evidence ZIP** (`/evidence`) containing `README.txt`, `manifest.json`, `index.csv`, and SHA-256-verified artifacts.
