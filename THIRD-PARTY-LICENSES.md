# Third-party licenses

This document lists every third-party package shipped in the M365-Assess HTML report or used in the developer build chain, and the third-party compliance framework content shipped in `src/M365-Assess/controls/` (see [Compliance framework content](#compliance-framework-content)). All code dependencies are MIT-licensed. Regenerate the package sections whenever the dep tree changes (see [`docs/REPORT-FRONTEND.md`](docs/REPORT-FRONTEND.md) and [`docs/RELEASE-PROCESS.md`](docs/RELEASE-PROCESS.md)).

Last updated: 2026-04-26 for M365-Assess v2.9.0 (packages); 2026-12-17 (compliance framework content).

---

## Runtime — shipped in every HTML report

These are inlined into the self-contained HTML report and execute in the end user's browser when the report is opened.

### React

- **Version:** 18.3.1
- **Source:** https://unpkg.com/react@18.3.1/umd/react.production.min.js
- **License:** MIT
- **Copyright:** © Meta Platforms, Inc. and affiliates.
- **License text:** [https://github.com/facebook/react/blob/main/LICENSE](https://github.com/facebook/react/blob/main/LICENSE)

### ReactDOM

- **Version:** 18.3.1
- **Source:** https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js
- **License:** MIT
- **Copyright:** © Meta Platforms, Inc. and affiliates.
- **License text:** [https://github.com/facebook/react/blob/main/LICENSE](https://github.com/facebook/react/blob/main/LICENSE)

---

## Developer tooling — not shipped to end users

These run only at developer / CI time to transpile `report-app.jsx` → `report-app.js`. They never reach an end user's machine via the HTML report.

### @babel/cli

- **License:** MIT
- **Repository:** https://github.com/babel/babel
- **Used for:** running the transpile step (`npm run build`)

### @babel/core

- **License:** MIT
- **Repository:** https://github.com/babel/babel
- **Used for:** the Babel transpiler itself

### @babel/preset-react

- **License:** MIT
- **Repository:** https://github.com/babel/babel
- **Used for:** transforming JSX → `React.createElement(...)` calls

Transitive dependencies of the Babel packages are also MIT or compatible (BSD-2-Clause / Apache-2.0). The full transitive tree is captured in `package-lock.json`; run `license-checker --production --json` against `node_modules/` for an exhaustive list.

---

## Microsoft licensing-service-plan reference data

The bundled SKU friendly-names CSV (`src/M365-Assess/assets/sku-friendly-names.csv`) is a snapshot of Microsoft's published [Product names and service plan identifiers for licensing](https://learn.microsoft.com/en-us/entra/identity/users/licensing-service-plan-reference) reference. Microsoft publishes this under permissive use for licensing tooling. The runtime tries the live download first; the bundled copy is a fallback for offline / restricted environments.

To refresh the bundled snapshot:

```powershell
pwsh -NoProfile -File ./src/M365-Assess/assets/Update-SkuCsv.ps1
```

---

## Compliance framework content

The control registry (`controls/registry.json`) and framework definitions (`controls/frameworks/*.json`) are synced from tagged releases of [CheckID](https://github.com/Galvnyz/CheckID). They map each check to controls in third-party frameworks. This section says what framework material the module ships and on what terms.

**Policy.** For frameworks whose text is licensed, the module ships **control IDs plus short titles written for this project**, never the licensed text. CheckID currently ships some of that text verbatim; `scripts/Apply-LicensedTextOverlay.py` replaces it after every sync from `controls/licensed-text-overlay.json`, and `tests/controls/licensed-text.Tests.ps1` fails CI if it comes back. Framework names and trademarks are used only to identify the frameworks; no endorsement by their owners is implied.

### CIS Microsoft 365 Foundations Benchmark (Center for Internet Security, Inc.)

- **Used:** recommendation numbers (for example `5.2.2.1`), profile names (E3/E5, Level 1/Level 2), section numbers and CIS Controls cross-reference IDs, as mapping keys. Recommendation titles and the names of checks that were copied from them are the project's own paraphrases. No benchmark description, rationale, audit, remediation or default-value text is shipped.
- **Terms:** CIS publishes the free PDF of its Benchmarks under the [Creative Commons Attribution-NonCommercial-ShareAlike 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode) license ([CIS terms](https://www.cisecurity.org/terms-and-conditions-table-of-contents)). Because that license excludes commercial use, the module does not reproduce benchmark text.
- **Notice:** CIS Benchmarks™ is a trademark of the Center for Internet Security, Inc. M365-Assess is not affiliated with or endorsed by CIS, and its results are not a CIS certification.

### CIS Critical Security Controls v8.1 (Center for Internet Security, Inc.)

- **Used:** Control and Safeguard IDs (for example `6.3`) and Implementation Group membership, as mapping keys. The 18 Control group names in `frameworks/cis-controls-v8.json` are the project's own short titles. The portal's Safeguard titles (`portal/bff/src/domain/frameworks/cis-v8-safeguards.ts`) are also original paraphrases.
- **Terms:** CIS states the Controls are free for anyone to use to improve their own security, and asks vendors and consultants who use them in tools or services for customers to become a CIS SecureSuite member or authorized Supporter ([CIS Controls FAQ](https://www.cisecurity.org/controls/cis-controls-faq)). See the open question in the T-1004 pull request.
- **Notice:** CIS Controls is a trademark of the Center for Internet Security, Inc.

### Secure Controls Framework (SCF)

- **Used, unmodified:** the per-check `scf` block in `registry.json` (SCF control IDs, domain, control question, assessment objective IDs and text, risk and threat IDs, weighting) and the `controlName` question text in `cmmc-ez-handoff.json`. The XLSX **Verification** sheet reproduces the assessment objectives. The framework-to-check crosswalk in `registry.json` is generated upstream from SCF data.
- **Terms:** SCF content is licensed under the [Creative Commons Attribution-NoDerivatives 4.0 International](https://creativecommons.org/licenses/by-nd/4.0/legalcode) license ([SCF terms](https://securecontrolsframework.com/terms-conditions/)). The license allows sharing the material in whole or in part with attribution, and does not allow distributing modified material. M365-Assess therefore ships SCF text exactly as received and does not paraphrase, translate or edit it; the overlay script never touches the `scf` block.
- **Attribution:** This product uses the Secure Controls Framework (SCF), https://securecontrolsframework.com/, licensed under CC BY-ND 4.0. No changes were made to SCF text.

### AICPA Trust Services Criteria (SOC 2)

- **Used:** criterion and point-of-focus IDs (for example `CC6.1`, `CC3.2-POF6`) as mapping keys. Criterion titles in `registry.json` and labels in `frameworks/soc2-tsc.json` are the project's own short paraphrases. No criterion text, point-of-focus text or COSO principle headings are shipped.
- **Terms:** the 2017 Trust Services Criteria (with revised points of focus, 2022) are copyright of the American Institute of Certified Public Accountants (AICPA) and are not published under an open license.
- **Notice:** SOC 2 is a trademark of the AICPA. M365-Assess output is not a SOC 2 report or attestation.

### MITRE ATT&CK®

- **Used:** technique and sub-technique IDs, tactic IDs and tactic names (`frameworks/mitre-attack.json`, `mitre-technique-map.json`, `registry.json` mappings).
- **Terms:** [ATT&CK Terms of Use](https://attack.mitre.org/resources/legal-and-branding/terms-of-use/). The license and copyright designation, reproduced as required:

  > The MITRE Corporation (MITRE) hereby grants you a non-exclusive, royalty-free license to use ATT&CK® for research, development, and commercial purposes. Any copy you make for such purposes is authorized provided that you reproduce MITRE's copyright designation and this license in any such copy.
  >
  > © 2026 The MITRE Corporation. This work is reproduced and distributed with the permission of The MITRE Corporation.

- **Notice:** ATT&CK® is a registered trademark of The MITRE Corporation.

### PCI DSS v4.0.1 (PCI Security Standards Council)

- **Used:** requirement numbers as mapping keys. Requirement names in `frameworks/pci-dss-v4.json` are the project's own short titles. No standard text is shipped.
- **Terms:** PCI DSS is copyright of PCI Security Standards Council, LLC and is made available under the Council's own license terms; it is not openly licensed.
- **Notice:** PCI DSS and PCI Security Standards Council are trademarks of PCI Security Standards Council, LLC.

### ISO/IEC 27001:2022, 27002:2022 and 27017 (ISO and IEC)

- **Used:** clause and Annex A control numbers as mapping keys, and generic theme names (Organizational, People, Physical, Technological). No control titles or standard text are shipped.
- **Terms:** ISO/IEC standards are copyright of ISO and IEC and are sold under license.

### ASD Essential Eight (Australian Signals Directorate)

- **Used:** strategy names, short strategy and maturity-level descriptions and IDs in `frameworks/essential-eight.json`.
- **Terms:** © Commonwealth of Australia (Australian Signals Directorate). ASD publishes much of its cyber.gov.au material under a Creative Commons Attribution 4.0 license; the specific terms for this content were not confirmed for this release (see the open question in the T-1004 pull request).

### US Government frameworks

NIST SP 800-53 Rev 5, NIST SP 800-171, NIST Cybersecurity Framework 2.0 (NIST), the HIPAA Security, Privacy and Breach Notification Rules (HHS, 45 CFR Parts 160 and 164), CMMC 2.0 (US Department of Defense), FedRAMP (GSA) and DISA STIG identifiers are works of the US Government and are not subject to copyright in the United States (17 U.S.C. § 105). Titles from these sources are shipped as published. CISA ScubaGear, the source of SCuBA policy IDs, is released under [CC0 1.0](https://github.com/cisagov/ScubaGear/blob/main/LICENSE).

### Other identifiers

NIS2 and GDPR mappings are article references to EU legislation. EIDSCA mappings are identifiers only. No text from these sources is shipped.

---

## License compliance summary

| Component | License | Distributed to end users? |
|---|---|---|
| M365-Assess (this project) | MIT | ✅ |
| React 18 | MIT | ✅ (inlined in HTML report) |
| ReactDOM 18 | MIT | ✅ (inlined in HTML report) |
| @babel/cli | MIT | ❌ (developer-only) |
| @babel/core | MIT | ❌ (developer-only) |
| @babel/preset-react | MIT | ❌ (developer-only) |
| Microsoft SKU reference CSV | Permissive (Microsoft Learn) | ✅ (bundled snapshot, used as fallback) |
| SCF text (`scf` block, CMMC hand-off questions) | CC BY-ND 4.0, shipped unmodified with attribution | ✅ |
| MITRE ATT&CK IDs and tactic names | ATT&CK Terms of Use, notice reproduced | ✅ |
| CIS, AICPA, PCI DSS, ISO/IEC framework IDs | IDs only; titles are the project's own | ✅ |
| US Government framework IDs and titles | Not subject to US copyright | ✅ |

All distributed code components are MIT-licensed. M365-Assess itself ships under MIT; no copyleft obligations propagate. Framework content is shipped on the terms above, which are not changed by the MIT license of the code.
