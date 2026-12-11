# Private `portal/` Repository Split & Standalone Deployment Guide

_Decision recorded 2026-12-11 (`MASTER_PLAN.md` Phase 11): Split `portal/` into a private repository before production MSP use, keeping the core PowerShell `M365-Assess` assessment module public (MIT)._

## 1. Architecture After the Split

| Repository | Visibility | Owns |
| --- | --- | --- |
| `desperatehabit/M365-Assess` | Public (MIT) | Core PowerShell assessment engine (`src/M365-Assess/**`), control catalogs (`controls/**`), remediation scripts (`Remediate/**`), read-only Go posture agent (`agent/**`), ADRs (`docs/adr/**`). |
| `<org>/m365-assess-portal` | **Private** | Multi-tenant MSP web portal (`contracts/`, `db/`, `bff/`, `web/`, `workers/`, `scripts/`), portal runbooks (`docs/portal/**`), private CI workflow, and MSP deployment overlays. |

### How the Private Portal Consumes `M365-Assess`

All BFF, DB, and PowerShell worker catalog/script lookups route through the centralized module-root resolver:

- **Node (`@m365-assess/db` → `resolveM365AssessModuleRoot` / `resolveM365AssessModulePath`)**
- **PowerShell (`portal/workers/M365Portal.Workers/Resolve-ModuleRoot.ps1` → `Resolve-M365AssessModuleRoot`)**

Resolution priority (identical in both Node and PowerShell):

1. `M365_ASSESS_MODULE_ROOT` environment variable (direct module directory containing `controls/registry.json`, or a checkout root containing `src/M365-Assess`).
2. `<portalRoot>/vendor/M365-Assess/src/M365-Assess` (git submodule of the public repository).
3. `<portalRoot>/vendor/M365-Assess` (vendored module release directory).
4. `<portalRoot>/../src/M365-Assess` (legacy monorepo layout — stays working until the split is finalized).

---

## 2. Pre-Split Boundary Audit

Run the automated boundary audit from the monorepo root before extracting:

```powershell
node portal/scripts/prepare-private-split.mjs --audit
```

Confirm `"readyForSplit": true` and `"unexpectedCodeLeaks": []`.

---

## 3. Executing the Split (Two Options)

### Option A — Clean Standalone Staging (Recommended for clean private repo start)

Stages a standalone, immediately buildable private portal repository with synced upstream CSS (`report-themes.css`, `report-shell.css`), standalone `.github/workflows/portal-ci.yml`, `.gitignore`, and `README.md`:

```powershell
# Stage to a fresh directory (pass --with-vendor to bundle src/M365-Assess locally for immediate testing)
node portal/scripts/prepare-private-split.mjs --stage C:\Projects\m365-assess-portal

cd C:\Projects\m365-assess-portal
git init -b main
git submodule add https://github.com/desperatehabit/M365-Assess.git vendor/M365-Assess
git add .
git commit -m "chore: initial private split of M365-Assess portal"
git remote add origin https://github.com/<your-org>/m365-assess-portal.git
git push -u origin main
```

### Option B — Full Git History Preservation (`git subtree split`)

If you want to preserve commit history for `portal/`:

```powershell
git subtree split --prefix=portal -b private-portal-split
# Push to the new empty private repository
git push https://github.com/<your-org>/m365-assess-portal.git private-portal-split:main
```

Then clone the private repo, add the public repo as a submodule at `vendor/M365-Assess`, copy `report-themes.css` and `report-shell.css` into `web/src/styles/upstream/`, update `web/src/app/layout.tsx` imports, and add `.github/workflows/portal-ci.yml`.

---

## 4. Pulling Upstream `M365-Assess` Updates in the Private Repo

Whenever a new public release of `M365-Assess` ships (new CIS/CMMC checks, updated `registry.json`, new Intune remediation scripts):

```powershell
git -C vendor/M365-Assess fetch origin --tags
git -C vendor/M365-Assess checkout vX.Y.Z
Copy-Item vendor/M365-Assess/src/M365-Assess/assets/report-themes.css web/src/styles/upstream/ -Force
Copy-Item vendor/M365-Assess/src/M365-Assess/assets/report-shell.css web/src/styles/upstream/ -Force
npm test --workspace @m365-assess/db
npm test --workspace @m365-assess/bff
git add vendor/M365-Assess web/src/styles/upstream
git commit -m "chore(upstream): bump M365-Assess to vX.Y.Z"
```

---

## 5. Retiring `portal/` from the Public Repository

After the private repository passes full CI (`contracts`, `db`, `bff`, `web`) and one live dry run against a test tenant:

1. Verify zero production secrets, client names, or tenant IDs exist anywhere in the public repo.
2. Remove `portal/` and `.github/workflows` portal jobs from `desperatehabit/M365-Assess` in a dedicated PR (`chore: archive portal to private repository`).
3. Follow [PRODUCTION-READINESS-RUNBOOK.md](./PRODUCTION-READINESS-RUNBOOK.md) for TLS reverse proxy hardening, 6-year Evidence Locker retention, automated self-backup verification, and onboarding the first M365 Business Premium client.
