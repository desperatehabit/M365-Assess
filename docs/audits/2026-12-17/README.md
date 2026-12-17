# Full audit, 2026-12-17

A read-only audit of `main` at 3df2ef98 (PR #118): MASTER_PLAN Phases 0–11, all 186 portal pages,
the BFF, workers, PowerShell module, Go agent and the 15 framework catalogs. It produced 262
findings (5 Critical, 66 High, 119 Medium, 66 Low, 6 Info). The work items are tickets
T-0996 to T-1021.

| File | Prefix | Scope |
|---|---|---|
| [register.md](register.md) | all | Every finding, sorted by severity |
| [plan-a.md](plan-a.md) | PLAN-A | Priority track, Phases 0–3, ticket register, doc consistency |
| [plan-b.md](plan-b.md) | PLAN-B | Phases 4–6: control model, frameworks hub, Evidence Locker, Intune CIS baselines |
| [plan-c.md](plan-c.md) | PLAN-C | Phases 7–11, Clients (#115), remote control |
| [ui-identity.md](ui-identity.md) | UI-ID | Identity, CA, tenants, clients, settings, dashboards, app shell |
| [ui-collab.md](ui-collab.md) | UI-COL | Exchange, SharePoint, OneDrive, Teams, sharing, Purview, Copilot, tools |
| [ui-ops.md](ui-ops.md) | UI-OPS | Intune, devices, Defender, incidents, standards, scheduler, reports, integrations |
| [ui-compliance.md](ui-compliance.md) | UI-CMP | Frameworks, CIS benchmark, remediation, evidence, POA&M, policies, SSP, runs |
| [mock-data.md](mock-data.md) | MOCK | Mock, stub and placeholder data in production paths |
| [frameworks.md](frameworks.md) | FW | Framework completeness, quality and mapping depth; proposed framework epics |
| [frameworks-coverage.csv](frameworks-coverage.csv) | FW | Coverage figures per framework |
| [runtime.md](runtime.md) | RUN | Every page loaded in headless Chrome against an isolated BFF |
| [quality.md](quality.md) | QA | Typecheck, tests, lint, coverage, CI and dependency audit |

Findings marked "inferred" in a report were read from code but not observed at runtime.
Tenant names, domains, user names and object IDs are redacted.
