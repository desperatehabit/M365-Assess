# Control Registry

The control registry maps security checks to compliance frameworks. It is a **committed data artifact** consumed from the upstream [CheckID](https://github.com/Galvnyz/CheckID) project.

## Data Flow

```
CheckID repo (source of truth)
  └─ data/registry.json
  └─ data/frameworks/*.json
       │
       ▼  CI fetches from pinned CheckID release tag
M365-Assess repo
  └─ controls/registry.json        ← committed for offline use
  └─ controls/frameworks/*.json    ← committed for offline use
       │
       ▼  loaded at runtime
  Common/Import-ControlRegistry.ps1
```

**Key points:**
- `registry.json` and framework JSONs are committed so `git clone` works offline
- CI compares against the pinned CheckID release and warns if updates are available
- To add or modify controls, make changes in the [CheckID](https://github.com/Galvnyz/CheckID) repo and cut a new release

## Files

| File | Purpose |
|------|---------|
| `registry.json` | M365-scoped security checks with inline framework mappings (counts below) |
| `sync-scope.json` | Collector allowlist applied when syncing the registry from CheckID |
| `licensed-text-overlay.json` | Project-written titles that replace licensed framework text (CIS, AICPA, PCI DSS) after each CheckID sync; see [Licensed framework content](#licensed-framework-content) |
| `frameworks/cis-controls-v8.json` | CIS Controls v8 mappings |
| `frameworks/cis-m365-v6.json` | CIS M365 v6 profile definitions (E3/E5, L1/L2) |
| `frameworks/cisa-scuba.json` | CISA SCuBA baseline definitions |
| `frameworks/cmmc.json` | CMMC 2.0 practice/domain definitions |
| `frameworks/essential-eight.json` | Australian Essential Eight maturity model |
| `frameworks/fedramp.json` | FedRAMP control baselines |
| `frameworks/hipaa.json` | HIPAA Security Rule safeguards |
| `frameworks/iso-27001.json` | ISO 27001:2022 Annex A controls |
| `frameworks/mitre-attack.json` | MITRE ATT&CK technique mappings |
| `frameworks/nist-800-53-r5.json` | NIST 800-53 Rev 5 with Low/Moderate/High/Privacy baselines |
| `frameworks/nist-csf.json` | NIST CSF 2.0 function/category mappings |
| `frameworks/pci-dss-v4.json` | PCI DSS v4.0.1 requirement definitions |
| `frameworks/soc2-tsc.json` | SOC 2 Trust Services Criteria |
| `frameworks/stig.json` | DISA STIG M365 rules |
| `policy-templates/index.json` | Index of the 20 policy starter templates: title, category, variables, linked `DOC-*` checks, and the framework controls each policy documents |
| `policy-templates/*.md` | The policy starter templates themselves (see below) |

<!-- registry-stats:files:begin -->
`registry.json` currently contains **293 checks** across **16 collector families**, including **7 local extension checks**. Mappings span **20 framework keys**, 15 of which have report-view definitions in `frameworks/`.
<!-- registry-stats:files:end -->

## Licensed Framework Content

The module is MIT-licensed and public, but some framework text is not. CheckID ships some of it verbatim, so the sync workflow runs `scripts/Apply-LicensedTextOverlay.py` after it partitions the registry and merges local extensions. The script rewrites, from `licensed-text-overlay.json`:

- CIS Microsoft 365 Benchmark recommendation titles (every `cis-m365-*` version) and check names copied from them, to short titles written for this project. The CIS `defaultValue` field is dropped.
- SOC 2 criterion titles, rebuilt from project titles per criterion ID instead of AICPA/COSO headings.
- CIS Controls group names and PCI DSS requirement names in `frameworks/`, plus an `attribution` field in the affected framework files and a `thirdPartyNotices` block in `registry.json`.

Control IDs and mappings are never changed. SCF text (the `scf` block, the questions in `cmmc-ez-handoff.json`) is CC BY-ND 4.0 and is kept exactly as received.

When a sync adds a CIS recommendation or SOC 2 criterion that has no title yet, the script writes a `title pending paraphrase` placeholder and `tests/controls/licensed-text.Tests.ps1` fails. Add a title in your own words to the overlay (do not copy or lightly edit the benchmark title) and re-run `python3 scripts/Apply-LicensedTextOverlay.py`. The test also fails if text known to be licensed reappears; it keeps only SHA-256 hashes of that text.

**Attributions.** This product uses the Secure Controls Framework (SCF), https://securecontrolsframework.com/, licensed under CC BY-ND 4.0; no changes were made to SCF text. © 2026 The MITRE Corporation. This work is reproduced and distributed with the permission of The MITRE Corporation. MITRE ATT&CK IDs and tactic names are used under the [ATT&CK Terms of Use](https://attack.mitre.org/resources/legal-and-branding/terms-of-use/): "The MITRE Corporation (MITRE) hereby grants you a non-exclusive, royalty-free license to use ATT&CK® for research, development, and commercial purposes. Any copy you make for such purposes is authorized provided that you reproduce MITRE's copyright designation and this license in any such copy." CIS, AICPA, PCI DSS and ISO/IEC identifiers are used for mapping only. Full terms for every source are in `THIRD-PARTY-LICENSES.md` in the repository root.

## Policy Templates

`policy-templates/` holds 20 policy documents an organization can adopt as a starting point: an umbrella information security policy, one policy per control family, an incident response plan, and a HIPAA privacy, breach notification and sanctions policy. The text is original to this project and ships under the module's MIT license. It is not legal advice: each organization must review and adapt a template before approving it.

Unlike `registry.json`, these files are maintained here and are not synced from CheckID.

- **Placeholders.** Templates use nine `{{variable}}` placeholders: `clientName`, `m365TenantDomain`, `effectiveDate`, `securityOfficer`, `reviewCadence`, `firewallVendor`, `networkWirelessVendor`, `hypervisor`, `endpointManagement`. Each template's entry in `index.json` declares the ones it uses.
- **Markdown subset.** Headings to level 3, flat lists, paragraphs and bold only. The portal renders nothing else, so tables, links, code spans and nested lists are not used.
- **Mappings.** `frameworks` in `index.json` lists the controls a policy documents, for `cis-controls-v8`, `cmmc`, `hipaa`, `pci-dss`, `nist-800-53`, `soc2` and `iso-27001`. Only controls the policy text states a rule for are listed; an empty array means the policy maps to nothing in that framework. A written policy shows that a rule exists, not that a technical safeguard is switched on.
- **Tests.** `tests/controls/policy-templates.Tests.ps1` checks the index, every template's sections and placeholders, the control id formats, and the module `FileList`.

## Updating Registry Data

1. Update controls in the [CheckID](https://github.com/Galvnyz/CheckID) repo
2. Cut a new CheckID release (e.g., `v1.3.0`)
3. Update the `TAG` variable in `.github/workflows/ci.yml` to the new tag
4. CI will detect the diff and flag it; copy the updated files into a PR

## Runtime Usage

```powershell
# Import-ControlRegistry loads registry.json and framework definitions
. ./Common/Import-ControlRegistry.ps1
$lookup = Import-ControlRegistry -ControlsPath ./controls
$lookup['ENTRA-MFA-001']  # Returns check metadata with framework mappings
```

## Severity Rating Rubric

`risk-severity.json` is the local (non-upstream) severity overlay consumed by `-QuickScan`
selection, Now/Next/Later lane bucketing, and report/XLSX severity badges. Two provenance
tiers:

- **Curated** — M365-context judgment calls that deliberately override the upstream
  CheckID `impactRating.severity` where tenant blast radius differs (example: admin MFA
  escalated High → Critical; an unauthenticated-attacker path to Global Admin is always
  Critical regardless of upstream weighting).
- **Seeded (#956)** — entries adopted verbatim from upstream `impactRating.severity`
  (`Informational` maps to `Info`). Seeded values are honest defaults, not final word —
  re-curate when a check's M365 blast radius diverges from the generic upstream rating,
  and prefer escalation over demotion when in doubt.

Every check in `registry.json` must have an entry here — `Import-ControlRegistry` exposes
`severityRated` and the generated `docs/reference/COVERAGE.md` publishes the count, so a
new check without a rating shows up immediately in the stats gate.
