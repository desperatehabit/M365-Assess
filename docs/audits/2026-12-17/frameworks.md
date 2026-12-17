# Framework content audit: M365-Assess (2026-12-17)

Scope: `src/M365-Assess/controls/frameworks/*.json` (15), `registry.json` (293 checks, CheckID dataVersion 2026-04-30, schema 3.4.0), `manual-controls.json` (41), `local-extensions.json` (7), `mitre-technique-map.json`, `policy-templates/index.json` (20), the portal catalog (`portal/bff/src/domain/frameworks/{catalog,rollup,cis-v8-safeguards}.ts`), the 800-171A catalog (`portal/contracts/src/ssp-objectives.ts`, `ssp.ts`), and `portal/bff/src/domain/ssp/practice-map.ts`.
Method: the portal catalog was produced by running the compiled `loadAllFrameworkCatalogs()` (`portal/bff/dist`, built today) against the repo's controls folder. Reference catalogs for CIS v8.1, CSF 2.0, ISO 27001/27002:2022 Annex A, SOC 2 TSC, the HIPAA Security Rule, PCI DSS x.y sections, NIST 800-53 r5 base controls and CMMC L2/L3 were built from their public structure (see `analyze.mjs`). Scripts and raw output are in the same scratch folder: `fw-ids.mjs`, `ids.txt`, `analyze.mjs`, `analysis.json` and `groups.mjs`.

## 0. Bottom line

**The frameworks are not comprehensive, and the product cannot currently show how incomplete they are.**

1. **There is no authoritative control catalog for 13 of the 15 frameworks.** The module's framework JSONs hold only metadata: label, colours, a `totalControls` number and group names. The portal catalog lists only control IDs that some check, manual control or policy happens to map to. A control nothing maps to does not appear anywhere. The two real catalogs are CIS v8 (`cis-v8-safeguards.ts`, 139 of 153 safeguards) and NIST 800-171 r2 / 800-171A (110 practices, 320 objectives).
2. **The headline coverage numbers are wrong and overstated.** Mapped IDs come in mixed granularity (for example PCI x.y.z against a denominator of 63 x.y sections, or SOC 2 points of focus against a denominator of 11). The HTML report caps the result at 100%.
3. **Mapping hygiene problems produce visibly wrong UI content:**
   - wrong control titles
   - duplicate 800-53 IDs
   - malformed IDs
   - groups with no title
   - framework attributes that are missing or derived from the wrong data
4. **Versions are stale:**
   - CIS M365 v6.0.1 is superseded by v7.0.0 (May 2026).
   - ATT&CK is labelled "v10"; v20 is current (October 2026).
   - The Essential Eight is being succeeded by "ASD Essentials" (reported October 2026; not verified against an official ASD page).
5. **Five mapped frameworks are hidden.** The registry already carries mappings for NIST 800-171 (285 checks), ISO 27017 (263), NIS2 (80), GDPR (11) and EIDSCA (21), but has no framework file for them, so they are never shown.

## 1. Headline coverage table

How to read the columns:

- **official_controls** is the reference unit:
  - CIS v8: safeguards
  - CSF: subcategories
  - ISO: Annex A controls
  - SOC 2: criteria (points of focus folded into their criterion)
  - HIPAA: Security Rule standards plus implementation specifications
  - PCI: x.y sections
  - 800-53: base controls
  - CMMC: L2 practices (L1 IDs folded into L2)
  - Essential Eight: ML × strategy cells
- **catalog_controls** is the number of rows the portal catalog shows today, at mixed granularity.
- **completeness** is the share of official controls that appear in the portal catalog.
- **check coverage** is the share of official controls with at least one automated check.
- A `~` marks an approximate official count, used where no offline enumeration was possible.

| Framework | Official | Portal rows | ≥1 automated | ≥1 manual | No source | Catalog completeness | Automated coverage |
|---|---|---|---|---|---|---|---|
| CIS Controls v8.1 | 153 | 106 | 93 | 50 | 40 | 69% | 61% |
| CIS M365 v6.0.1 | ~140 | 139 | 139 | 0 | ~1 | ~99% | ~99% |
| NIST 800-53 r5 (base) | 322 | 244 | 99 | 38 | 178 | 32% | 31% |
| NIST CSF 2.0 | 106 | 73 | 56 | 17 | 48 | 55% | 53% |
| ISO 27001:2022 Annex A | 93 | 74 | 52 | 23 | 22 | 59% | 56% |
| ISO 27002:2022 | 93 | 74 | 51 | 23 | 38 | 59% | 55% |
| PCI DSS v4.0.1 (x.y) | 63 (~250+ x.y.z) | 202 | 54 | 28 | 2 | 86% | 86% (x.y level only) |
| CMMC 2.0 L2 | 110 | 158 | 86 | 34 | 5 | 80% | 78% |
| HIPAA Security Rule | 65 | 192 | 34 | 19 | 6 | 58% | 52% |
| SOC 2 TSC | 61 | 201 | 43 | 14 | 12 | 70% | 70% |
| Essential Eight (cells) | 24 | 28 | 24 | 7 | 0 | 100% | 100% (cell level, coarse) |
| CISA SCuBA | ~140 | 47 | 47 | 0 | ~93 | ~34% | ~34% |
| FedRAMP Rev5 Moderate | 323 | 153 | 153 | 1 | ~170 | ~47% | ~47% (no baseline tagging) |
| MITRE ATT&CK | ~700 (v20: 227 T + 479 sub-T) | 476 | 476 | 0 | n/a | n/a | meaningless (see FW-10) |
| DISA STIG | n/a (not one STIG) | 20 | 9 | 10 | n/a | n/a | n/a |

More CMMC and 800-171A figures:

- 800-171A: 260 of 320 objectives sit under a practice that has an automated check, and 56 objectives have no source.
- Objective-level mappings for L2: **0**. Every objective inherits its practice's evidence.
- CMMC L3 (800-172): 9 of 24 mapped. Unmapped: 3.2.1e, 3.2.2e, 3.5.3e, 3.6.1e, 3.6.2e, 3.9.2e, 3.11.2e, 3.11.3e, 3.11.4e, 3.11.6e, 3.11.7e, 3.12.1e, 3.13.4e, 3.14.1e, 3.14.3e.

CSV: `docs/audits/2026-12-17/frameworks-coverage.csv`

## 2. Per-framework analysis

### CIS Controls v8.1 (`cis-controls-v8.json`)
- **Unit:** safeguard (for example 5.2), grouped by 18 controls.
- **Catalog content:**
  - The only module file with a `controls` title map, covering the 18 control names.
  - The portal enriches it from `CIS_V8_SAFEGUARDS`, with original paraphrased titles and the minimum IG. This is license-clean.
  - That map has **139 of 153** safeguards. Missing: 13.9–13.11, 16.3–16.10 and 16.12–16.14. 16.4 and 16.7 are mapped by checks but get no title and no IG profile.
- **Metadata errors:**
  - The description says "18 safeguards" (it should say 18 controls / 153 safeguards).
  - The ID is `cis-controls-v8` while the label is v8.1.
  - The IG counts 56/130/153 are correct.
- **Mapping quality:** 15 placeholder IDs (`1.0`, `2.0` …) from upstream. The portal filters them out; the PowerShell report does not.
- **Gaps (40 safeguards with no source):**
  - 1.2, 1.4, 1.5, 3.12, 4.9–4.12, 7.7, 9.3–9.5, 10.6, 12.8
  - 13.8–13.11, 14.4–14.6, 14.9, 15.3, 15.6, 15.7
  - 16.1–16.3, 16.5, 16.6, 16.8–16.14 (almost all of Control 16)
  - 17.8, 18.4, 18.5
- **Policy-only mappings dropped:** 7 safeguards are mapped only by a policy template and so never appear in the catalog: 3.2, 3.7, 3.8, 7.2, 8.10, 8.11, 12.4.

### CIS Microsoft 365 Foundations v6.0.1 (`cis-m365-v6.json`)
- **Unit:** recommendation (for example 5.2.2.1), with E3/E5 × L1/L2 profiles.
- **Coverage:** 139 distinct IDs, all with registry entries. This is the best-covered framework.
- **Version:** v7.0.0 was released 2026-05-19, with about 21 new recommendations (per vendor reports). v6.0.1 is now one major version behind.
- **Section names:**
  - The file's section 1 label "Identity" is wrong; section 1 is the Microsoft 365 admin center.
  - The portal does not read `sections`, so all 9 groups show as bare numbers.
- **Licensing:** recommendation titles are stored verbatim (`frameworks.cis-m365-v6.title` ×166, and check `name` fields such as "Ensure multifactor authentication is enabled for all users in administrative roles"). See FW-16.

### NIST SP 800-53 Rev 5 (`nist-800-53-r5.json`)
- **Unit:** control or enhancement.
- **Metadata:**
  - `totalControls` 1189 (approximately correct for controls plus enhancements).
  - Baseline counts Low 149, Moderate 287, High 370, Privacy 96 match 800-53B.
- **Duplicate IDs:**
  - The registry mixes zero-padded IDs (`AC-02(01)`, 277 checks, from the SCF/FedRAMP style) with unpadded ones (`AC-2(1)`, 134 checks).
  - This creates **53 duplicate control rows** in the portal (AC-2/AC-02 and others).
- **Wrong titles:** 146 portal rows carry concatenated titles that belong to other controls, for example `AC-02 → "Least Functionality; Information Input Validation"`.
- **Baseline membership is wrong:** it is attached per check (`profiles` Low/Moderate/High/Privacy), not per control. 208 portal rows are tagged "Privacy", against 96 controls in the actual privacy baseline.
- **Coverage gaps:**
  - 178 of 322 base controls have no source.
  - Families with no automated check: PE (0/23), PT (0/8), SR (0/12), MA (0/7).
  - Families that are nearly empty: SA (4/23), PM (7/32), SC (12/51).
- **Policy-only mappings dropped:** 57 IDs are mapped only by policy templates (PL-1, PS-1–8, PE-1–17 and others) and never appear in the catalog.

### NIST CSF 2.0 (`nist-csf.json`)
- **Unit:** subcategory (for example PR.AA-01). The total of 106 is right.
- **Per-function counts are wrong.** The file says GV15/ID17/PR27/DE18/RS15/RC14; the official figures are GV31/ID21/PR22/DE11/RS13/RC8.
- **Coarse IDs:** 15 mappings use function- or category-only IDs (`DE`, `ID`, `PR.AT`, `RS.MA` …). They create pseudo-controls in the catalog.
- **Titles:** 68 rows have concatenated titles. There are no CSF 1.1 leftovers.
- **Govern is essentially unmapped:** 5 of 31 GV subcategories have any source. GV.RR, GV.PO, GV.OV and RC.CO have none.

### ISO/IEC 27001:2022 and 27002:2022
- **Unit:** Annex A control (5.1–8.34).
- **Clause and Annex A IDs collide.** The registry mixes ISMS clause IDs (`6.1.2(d)`, `7.4(a)`, `9.1(a)`, `10.1`) with Annex A IDs in the same namespace. `6.1`, `7.1`–`7.5` and `8.1`–`8.3` are therefore ambiguous (for example, clause 7.4 Communication versus A.7.4 Physical security monitoring).
- **27002 contains IDs that don't exist in 27002.** `iso-27002.json` and its mappings include clause IDs (6.1.2, 9.1, 10.1) and groups "9 Performance Evaluation / 10 Improvement".
- **The two standards are mapped almost identically.** 27001 and 27002 differ by one check. The repo's own research note (`docs/research/iso-27001-vs-27002-audit.md`, issue #858) is still unresolved.
- **Gaps:**
  - 22 Annex A controls have no source in 27001, mostly A.7 physical and A.5 governance (5.6, 5.11, 5.27, 5.28, 5.32, 5.37, 7.6–7.12, 8.4, 8.6, 8.11 …).
  - In 27002 the figure is 38, because no policy templates map to 27002.
- **Missing attributes:** no Statement of Applicability attribute (applicable or excluded, with justification), and clauses 4–10 are not enumerated.
- **Titles:** none are stored, which is correct for copyright. As a result, 30 rows fall back to a "Clause A.x — id" title and 28 rows use check names.

### PCI DSS v4.0.1 (`pci-dss-v4.json`)
- **Unit mismatch:** `totalControls` 63 equals the x.y sections, while the mappings are at x.y.z (about 250+ testable requirements; approximate).
- **Mixed granularity:** 202 portal rows. The HTML report computes 229 / 63, capped at 100%.
- **Invalid ID:** `2.4` in `manual-controls.json` line ~1366 is a PCI DSS v3.2.1 requirement number (inventory), which moved to 12.5.1 in v4.
- **Appendix IDs:** A1 (multi-tenant service providers) and A3 (DESV, designated entities only) are mapped with no applicability flag. 3 groups have no title.
- **Missing attributes:**
  - no "customized approach allowed" flag
  - no compensating-control flag
  - no service-provider-only flag
  - no applicability notes
- **Titles:** none stored (correct for copyright). 133 rows use the fallback "Req N — id" title.
- **Policy-only mappings dropped:** 27 IDs are mapped only by policy templates.

### CMMC 2.0 (`cmmc.json`) and NIST 800-171A
- **Unit:** practice (`AC.L2-3.1.1`), plus L1 FAR IDs (`AC.L1-B.1.I[a]`) and L3 (`…E`).
- **Metadata:**
  - The groups include `CP` and `SR`, which are not families in 800-171 r2.
  - The L1, L2 and L3 counts (17, 110, 134) are correct.
- **Malformed IDs:**
  - `AC.L1-B.1.Ic]` appears in **55 checks**. `practice-map.ts` silently drops it because of the bracket regex.
  - `CP.L2-3.8.9` appears in `manual-controls.json` (×2) and in the portal's built-in policy fallback. It should be `MP.L2-3.8.9`.
  - The case style is inconsistent with the official `AC.L1-b.1.i`.
- **Objective-level mappings:** L1 IDs carry objective suffixes ([a]–[f]); L2 has none.
- **800-171A catalog:**
  - 320 objectives, with determination-statement text taken from the NIST CSRC CSV (public domain, fine).
  - Objective status is never machine-evidenced. Every objective inherits practice-level checks.
- **Gaps:**
  - L2 practices with no source: 3.3.7, 3.5.10, 3.5.11, 3.13.4, 3.13.14.
  - 17 PE/MA/PS/CA/SC practices are mapped only by policy templates and are invisible in the framework catalog (the SSP page shows them).
  - 15 of 24 L3 practices are unmapped.
- **Portal metadata:** the portal sets no `profiles` meta for CMMC because the file uses `maturityLevels`, so L1/L2/L3 filters depend on per-check tags.

### HIPAA (`hipaa.json`)
- **Scope claimed:** the Security, Privacy and Breach Notification rules. Only the Security Rule is assessable by M365 configuration.
- **`totalControls` is unexplained:** the value is 59. The official structure is 22 standards plus 43 implementation specifications.
- **Mapping noise:**
  - 192 portal rows, including dozens of Privacy Rule paragraphs (for example `164.512(f)(2)(i)(H)`, law-enforcement disclosures) mapped from M365 configuration checks.
  - 152 rows are titled with a check name instead of the regulation.
- **Attributes:**
  - The portal's Addressable list is **correct** for the Security Rule.
  - Privacy and Breach paragraphs are mislabelled "Required / Organizational".
  - 11 groups have no title.
- **Gaps:**
  - 164.314 (BA contracts / group health plans): 0 automated, and only (a)(1) via policy.
  - 164.308(a)(4)(ii)(A) is unmapped (clearinghouse; can be marked not applicable).
- **Watch:** the 2025 HHS Security Rule NPRM would remove the Required/Addressable distinction.

### SOC 2 TSC (`soc2-tsc.json`)
- **Unit:** criterion. `totalControls` is 11; the official figure is 61.
- **Granularity:**
  - The registry maps mostly at point-of-focus level (`CC6.1-POF3`), with up to 36 IDs per check.
  - That produces 201 portal rows.
  - The `scoring.criteria` list contains only CC5–CC8 items.
- **Invalid IDs:** `P4.0`, `P6.0` and the bare `CC5`.
- **Titles:** 166 rows carry concatenated AICPA headings, for example `A1.2 → "COSO Principle 6 …"`.
- **Gaps:** 12 criteria have no source: CC1.2, A1.1, PI1.3, P2.1, P3.1, P3.2, P4.1, P5.1, P5.2, P6.2, P6.5, P7.1.

### ASD Essential Eight (`essential-eight.json`)
- **Unit:** an ML × strategy "cell" (24). The real maturity model has more than 100 individual requirement statements (approximate).
- **Coverage is overstated:** the 100% figure reflects that one or more checks touches each cell, not that the cell's requirements are covered.
- **Mixed ID schemes:** `ML1-P1` alongside `PA-ML1`, `POS-ML1`, `RA-ML1` and `RB-ML1`.
- **Grouping is wrong:** the portal groups by maturity level (`ML1`/`ML2`/`ML3` with no title) instead of by strategy.
- **Contradictory note:** `m365Coverage` says P8 is unmapped, but `BACKUP-ENABLED-001` maps ML1–ML3 P8.
- **Version:** "2023" (November 2023 model). ASD reportedly launched "ASD Essentials" as its successor in October 2026, with deprecation from about mid-2027 per vendor reports (unverified on cyber.gov.au).

### CISA SCuBA (`cisa-scuba.json`)
- **Unit:** policy (`MS.AAD.3.2v2`).
- **No version:** the file says "Baselines", and no baseline version is pinned.
- **Product list errors:**
  - The groups include `MS.INTUNE`, but CISA has no Intune M365 baseline. The 3 `MS.INTUNE.1.xv1` IDs look invented.
  - `MS.POWERBI` is missing from the groups even though Power BI is a SCuBA baseline.
- **Coverage:**
  - Only AAD, Defender and EXO are mapped (47 policies).
  - SharePoint, Teams, Power BI and Power Platform have **zero** mappings, although collectors exist (27 SharePoint, 20 Teams and 26 Power BI checks).
- **SHALL/SHOULD is missing:** there is no profile data, so the portal tags all 47 policies "Should". BOD 25-01 depends on the SHALL items.

### FedRAMP Rev 5 (`fedramp.json`)
- **Metadata errors:**
  - High `controlCount` is 370 (copied from NIST High); the official figure is **410**.
  - `totalControls` is 325, while the Moderate count is 323.
- **No baseline tagging:** the LI-SaaS, Low, Moderate and High profiles are defined, but **no** control carries a profile, so profile filters are empty.
- **Mapping:** 153 padded 800-53 IDs from SCF. There is no FedRAMP-specific parameter or additional requirement content.

### MITRE ATT&CK (`mitre-attack.json`)
- **Stale version:** the label is "v10", but the data contains techniques added in v13–v16 (T1657, T1659, T1666). Current is v20 (October 2026): 15 tactics, 227 techniques, 479 sub-techniques. v19 split Defense Evasion, so the 14-tactic list is outdated.
- **Mapping is unusable:**
  - The median check maps to **269** techniques.
  - 242 of 293 checks map to 50 or more.
  - The top check maps to 451.
  - This is a transitive SCF crosswalk and carries no meaning for threat-informed coverage.
- **Tactic map is incomplete:** `mitre-technique-map.json` maps about 70 techniques to a single tactic each and does not cover the 476 mapped IDs.
- **No titles:** 474 rows use the fallback title.

### DISA STIG (`stig.json`)
- **Not a coherent framework.** The version is "M365" and `totalControls` 148 is unexplained. The IDs mix:
  - unidentified V-2603xx rules (10)
  - Windows 11 (`WN11-`)
  - Windows Server 2022 (`WN22-`)
  - RHEL 9 (`RHEL-09-`)
  - a made-up `NET-FIPS-001`
- **Missing data:** no STIG benchmark name or release, no CAT, and no SV/rule ID.
- **CAT is guessed:** the portal derives CAT I/II/III from check severity, which is not the STIG's own value.

## 3. Findings

| ID | Sev | Title | Location | Evidence | Recommendation |
|---|---|---|---|---|---|
| FW-01 | High | No authoritative control catalogs. Unmapped controls are invisible | `controls/frameworks/*.json`; `portal/bff/src/domain/frameworks/catalog.ts` `buildFrameworkCatalogs` | The files hold metadata only. The catalog is built only from IDs in registry and manual mappings. CIS v8 (139/153) and 800-171 (110/320) are the only catalogs | Add canonical catalog files per framework and build the portal catalog as catalog ∪ mappings. Show "no coverage" rows (EPIC A) |
| FW-02 | High | Coverage % overstated or meaningless | `Common/Export-ComplianceOverview.ps1` L268–L313 | Non-profile cards use `min(100, distinctMappedIds / totalControls)` with mixed granularity: PCI 229/63, SOC 2 209/11, HIPAA 233/59, MITRE 476/201, all showing 100%. Profile cards divide a **check** count by a **control** count | Compute against catalog units at one granularity. Split the figure into automated, manual, documented and unaddressed |
| FW-03 | High | Wrong control titles in the portal catalog | `catalog.ts` `addMapping(mapping.controlId, mapping.title …)` | A multi-ID mapping's title string is applied to every split ID, and the first check wins. 146 (800-53), 68 (CSF) and 166 (SOC 2) rows carry concatenated or foreign titles. Many other rows are titled with a check name (HIPAA 152, CIS M365 109) or a fallback (MITRE 474, PCI 133, CMMC 96, FedRAMP 94) | Take titles only from the catalog, never from mapping hints. Split titles by `;` in step with the IDs as an interim fix |
| FW-04 | High | 800-53 duplicate IDs (zero-padded vs not) | registry `nist-800-53.controlId` | 277 checks padded vs 134 unpadded, giving 53 duplicate rows (`AC-2`/`AC-02`) | Normalise to the OSCAL form `ac-2.1` or `AC-2(1)` in the loader, and validate in CI |
| FW-05 | High | Five mapped frameworks are never surfaced | registry keys `nist-800-171` (285), `iso-27017` (263), `nis2` (80), `gdpr` (11), `eidsca` (21) | No `frameworks/*.json` exists for them. 800-171 appears only through CMMC SSP and includes 34 "NFO - xx" IDs | Ship framework files (800-171 r2 first-class), or drop the mappings deliberately |
| FW-06 | High | Stale or unspecified versions | cis-m365-v6, mitre-attack, essential-eight, cisa-scuba, stig | CIS M365 v7.0.0 (2026-05). ATT&CK v20 vs "v10". E8 successor reported. SCuBA "Baselines". STIG "M365" | Pin and refresh versions, and add `sourceUrl`/`publishedDate`/`checkedDate` per framework (EPIC E) |
| FW-07 | Med | Metadata count and label errors | framework JSONs | CIS v8 "18 safeguards". CSF per-function counts wrong. FedRAMP High 370 (should be 410) and total 325 vs 323. SOC 2 total 11. HIPAA 59. MITRE 201. SCuBA groups have MS.INTUNE and lack MS.POWERBI. ISO 27002 groups 9/10. CMMC CP/SR. CIS M365 §1 "Identity". E8 P8 note contradicts the data | Derive counts from the catalog and add a unit test per framework |
| FW-08 | Med | Malformed or invalid control IDs | registry, `manual-controls.json`, `templates.ts` BUILTIN_SPECS | `AC.L1-B.1.Ic]` ×55 checks (silently dropped by `practice-map.ts`). `CP.L2-3.8.9` (should be MP). PCI `2.4` (v3.2.1). SOC 2 `P4.0`/`P6.0`/`CC5`. CIS v8 `.0` ×15. E8 `PA-ML1` scheme. CSF function-only IDs ×15. `MS.INTUNE.*`. `NET-FIPS-001` | Add a CI validator that rejects IDs not in the catalog. File upstream CheckID issues and keep a local overlay the sync preserves |
| FW-09 | Med | ISO clause and Annex A namespaces collide; 27001 and 27002 mapped near-identically | registry `iso-27001`/`iso-27002` | `6.1.2(d)`, `7.4(a)`, `9.1(a)`, `10.1` sit next to A-controls `6.1`, `7.4`. 27002 has ISMS clause IDs. #858 is unresolved | Prefix IDs (`A.5.15`, `Cl.9.1`), drop clauses from 27002, and implement the #858 split |
| FW-10 | Med | Over-mapping makes some frameworks meaningless | registry (SCF transitive crosswalk) | MITRE median 269 techniques per check. HIPAA Privacy Rule paragraphs on M365 configuration checks. SOC 2 up to 36 PoF per check | Curate direct mappings for MITRE (data sources and mitigations), HIPAA (Security Rule only) and SOC 2 (criterion level) |
| FW-11 | Med | Framework-specific attributes missing or derived wrongly | `catalog.ts` `deriveFrameworkMeta`; registry profiles | SCuBA has no SHALL/SHOULD (all "Should"). STIG CAT comes from check severity. 800-53 baselines are per check (208 rows tagged Privacy vs 96). FedRAMP profiles are on 0 controls. CMMC has no profile meta. HIPAA Privacy paragraphs show as "Required/Organizational". E8 groups by ML. No PCI customized-approach or applicability flags. No ISO SoA. 0 L2 objective-level mappings | Carry the attributes per control in the catalog files (EPIC D) |
| FW-12 | Med | Portal ignores the `groups`/`sections` maps in framework JSON | `catalog.ts` reads only `fw.controls` and `FALLBACK_GROUP_TITLES` | Untitled groups: CIS M365 9, 800-53 17, CMMC 14, FedRAMP 16, SCuBA 4, STIG 5, MITRE 151, HIPAA 11, E8 3 | Read `groups`/`sections`, or move group titles into the catalog |
| FW-13 | Med | CIS v8 safeguard map incomplete | `cis-v8-safeguards.ts` | 139 of 153. Missing 13.9–13.11, 16.3–16.10, 16.12–16.14 (16.4 and 16.7 are mapped) | Complete it to 153 and add a test asserting 153 and IG counts of 56/130/153 |
| FW-14 | Med | Policy-template mappings invisible when no check maps the control | `rollup.ts` loops over catalog controls only | Dropped policy-only IDs: 800-53 57, HIPAA 41, PCI 27, CMMC 17 (all PE.L2), ISO 16, SOC 2 8, CIS v8 7. The `BUILTIN_SPECS` fallback mappings differ from `index.json` | Include policy mappings in the catalog union, and generate the fallback from `index.json` |
| FW-15 | Med | Framework files are owned upstream; local fixes get overwritten | `.github/workflows/sync-checkid.yml` L65–66 | The 14 files are re-downloaded each sync. `iso-27002.json` is local-only and will drift. `curl -sL` without `-f` writes 404 bodies into JSON | Split upstream metadata from local catalog and attribute overlays. Add `--fail` and a JSON parse check |
| FW-16 | Med | Copyrighted or licensed text in a public MIT PSGallery module, with no attribution | registry `cis-m365-v6.title` ×166, check `name`s; `soc2.title` ×258 (AICPA PoF headings); `scf.controlName/assessmentObjectives` ×291; ATT&CK IDs; `THIRD-PARTY-LICENSES.md` names none of CIS, SCF, AICPA or MITRE | CIS Benchmarks are under a non-commercial licence (CC BY-NC-SA, as understood; verify). SCF is CC BY-ND and needs attribution. MITRE's terms need a notice. ISO and PCI: IDs only (good). CIS v8 titles are paraphrased (good). NIST/HHS/800-171A are public domain | Store IDs plus paraphrased titles only. Add attributions. Let customers import licensed text per org in the portal DB (EPIC G) |
| FW-17 | Low | HIPAA scope inflated; 164.314 unmapped | hipaa.json, registry | Privacy and Breach paragraphs in an M365 config tool. 164.314 0/6 automated | Default HIPAA to the Security Rule. Keep Privacy and Breach as documentation-only controls fed by policies |
| FW-18 | Low | CMMC L3 and edge L2 gaps | registry/manual | L3 15/24 unmapped. L2 3.3.7, 3.5.10, 3.5.11, 3.13.4, 3.13.14 have no source | Add manual or automated controls (3.3.7 NTP, 3.5.10 password hashing are automatable for Entra and Windows) |
| FW-19 | Low | CSF Govern and Recover communication essentially absent | registry/policy | GV 5/31 with any source. RC.CO 0/2. No policy template maps CSF | Add `nist-csf` to the policy-template mappings and add governance manual controls |
| FW-20 | Low | SCuBA coverage limited to 3 of 7 baselines | registry | 0 SharePoint, Teams, Power BI and Power Platform mappings despite collectors | Map existing SPO, Teams and PBI checks to SCuBA IDs (ScubaGear's policy list is public domain) |
| FW-21 | Low | `controls/README.md` and `CLAUDE.md` drift | README lists files, says "CIS Controls v8"; CLAUDE.md says "15 frameworks (… SCF …)" | SCF has no framework file. iso-27002 isn't synced | Update the docs once the catalog work lands |

## 4. Missing or partial frameworks (MASTER_PLAN finish line and MSP market)

| Framework | Status in repo | Notes |
|---|---|---|
| NIST SP 800-171 r2 | Mapped (285 checks) and the SSP catalog (110/320) exists; **no framework file / hub entry** | Listed in MASTER_PLAN decisions (2026-11-16). Should be first-class and share the SSP catalog |
| NIST SP 800-171 r3 (May 2024, 97 reqs) / 800-171A r3 | Absent | DoD class deviation keeps r2 for CMMC for now; civilian and contract clauses are moving to r3. Ship with an r2↔r3 crosswalk |
| NIST SP 800-172 | Only as 9 CMMC L3 IDs | 24 L3 requirements (CMMC selection of 800-172) |
| CJIS Security Policy v6.x | Absent | Strong MSP demand (law enforcement, municipalities); aligned to 800-53 |
| UK Cyber Essentials (v3.2 / "Willow") | Absent | 5 technical themes; cheap to add; heavily M365/Intune-assessable |
| NIS2 | 80 checks mapped, hidden | Article 21/23 IDs exist; needs a framework file and member-state nuance notes |
| DORA | Absent | EU financial; ICT risk / RTS mapping |
| GDPR | 11 checks mapped, hidden | Mostly Art. 32/33/34; documentation-heavy |
| SOX ITGC | Absent | Not a public catalog. Ship as a COBIT-style ITGC domain set (access, change, ops) |
| CSA CCM v4 | Absent | Free download with an attribution licence; 197 controls |
| HITRUST CSF v11 | Absent | Licensed. Customer-import only |
| ISO 27017 / 27018 | 27017 mapped (263, 2013-era numbering), hidden | Licensed text, IDs only |
| Microsoft cloud security benchmark / EIDSCA | EIDSCA 21 mapped, hidden | Free; useful for M365-native posture |
| NYDFS 23 NYCRR 500 (2023 amendment) | Absent | Regulated-finance MSP clients |

## 5. Proposed epics

Numbering continues after EPIC-048. The IDs are placeholders until the maintainer assigns them.

**EPIC-049: Authoritative framework catalog layer** (L, **P0**)
- **Goal:** each framework has a versioned, complete, license-clean catalog, and the UI shows every control, including uncovered ones.
- **Scope:**
  - Add `controls/catalogs/<framework>.json`, one per framework, with: ID, parent/family, short paraphrased title (public-domain text verbatim for NIST/HHS/CISA/DoD), granularity level, attributes (see EPIC-052), `sourceUrl`, `version`, `publishedDate`, and a licence class (`public-domain` | `attribution` | `ids-only`).
  - Make `buildFrameworkCatalogs` = catalog ∪ registry ∪ manual ∪ policy.
  - Have the PowerShell report use the same files.
  - Source NIST from OSCAL (800-53 r5.2 and 800-53B; FedRAMP Rev5 OSCAL baselines).
- **Acceptance criteria:**
  - Per-framework tests assert the official counts (CIS v8 153/IG 56-130-153, CSF 106 with 31/21/22/11/13/8, ISO 93 (37/8/14/34), SOC 2 61, HIPAA SR 22+43, PCI 12/63/x.y.z, 800-53 base 322 plus enhancements, CMMC 110/24/320 objectives, FedRAMP 156/323/410).
  - Unmapped controls render as "Not covered — attest/manual".
  - `totalControls` is derived, never hand-entered.

**EPIC-050: Mapping hygiene and validation gate** (M, **P0**)
- **Goal:** every mapped ID is valid, normalised and uniquely titled.
- **Scope:**
  - A normaliser covering 800-53 padding, ISO namespace prefixes, CMMC case and objective suffix, SOC 2 PoF→criterion with the PoF kept as metadata, and E8 schemes.
  - A CI validator that fails on IDs not found in the catalog.
  - Fixes for FW-03, FW-04, FW-08 and FW-12.
  - A local overlay file that the sync preserves, plus upstream CheckID issues.
  - `curl --fail` and a parse check in sync.
- **Acceptance criteria:**
  - 0 invalid IDs and 0 duplicate normalised IDs.
  - 0 titles containing `;`.
  - All groups titled.
  - A sync dry-run keeps the overlay.

**EPIC-051: Correct coverage and scoring math** (M, **P0**)
- **Goal:** coverage numbers that an auditor can defend.
- **Scope:**
  - One definition shared by the PowerShell report, XLSX and portal: covered = a catalog control at the framework's assessment granularity with ≥1 automated, manual, policy or inherited source.
  - Report automated, manual, documented and unaddressed separately.
  - Remove the 100% cap and the check-count/control-count mixing.
- **Acceptance criteria:**
  - Golden-file tests for PCI, SOC 2, HIPAA and MITRE produce the expected ratios.
  - The HTML, XLSX and portal figures match for the same run.

**EPIC-052: Framework-native attributes for UI adapters** (M, **P1**)
- **Scope (attributes carried per control):**
  - SCuBA SHALL/SHOULD and the BOD 25-01 required flag
  - STIG benchmark, release, CAT and SV/V IDs
  - 800-53 Low/Moderate/High/Privacy baseline membership from 800-53B
  - FedRAMP LI-SaaS/Low/Moderate/High plus FedRAMP parameters
  - HIPAA Standard vs Implementation spec, Required/Addressable, and rule (Security/Privacy/Breach)
  - PCI customized-approach eligibility, service-provider-only, appendix applicability and future-dated flags
  - ISO SoA applicability, justification and implementation status (per tenant)
  - E8 strategy × ML per requirement
  - CMMC level, SPRS weight and POA&M eligibility
  - 800-171A objective-level check mapping, starting with the about 60 objectives that config checks evidence directly
- **Acceptance criteria:**
  - Each adapter reads its attribute from the catalog, not from heuristics.
  - The SCuBA SHALL count matches CISA's list.
  - Baseline filters return the 800-53B / FedRAMP counts.

**EPIC-053: Version currency and refresh process** (M, **P1**)
- **Scope:**
  - CIS M365 v7.0.0 (new recommendations and a crosswalk from v6.0.1).
  - ATT&CK v20 with a complete technique→tactic map from STIX, multi-tactic aware.
  - SCuBA pinned to its current baseline versions.
  - E8 → ASD Essentials watch item.
  - CIS v8.1 ID/label alignment.
  - A quarterly "framework currency" checklist.
- **Acceptance criteria:**
  - Every framework file has `version`, `publishedDate` and `checkedDate` set within 6 months.
  - Version crosswalks are kept so tenant history survives an upgrade.

**EPIC-054: Surface the hidden and partial frameworks** (S–M, **P1**)
- **Scope:** add NIST 800-171 r2 as a first-class framework, sharing the SSP catalog; ISO 27017; NIS2; GDPR; EIDSCA. Decide on SCF as a meta-framework.
- **Acceptance criteria:**
  - Each appears in `/frameworks` and the HTML report with a catalog and a correct denominator, or is formally dropped from the registry sync.

**EPIC-055: Mapping precision (curated over transitive)** (M, **P1**)
- **Scope:**
  - Replace the SCF-transitive MITRE mapping with curated technique and mitigation mappings (≤10 per check).
  - Restrict HIPAA automated mappings to the Security Rule.
  - Map SOC 2 at criterion level.
  - Split ISO 27001 and 27002 per #858.
  - Map PCI at x.y.z with applicability.
  - Map the SharePoint, Teams, Power BI and Power Platform checks to SCuBA.
- **Acceptance criteria:**
  - MITRE median ≤10 techniques per check.
  - 0 Privacy Rule IDs on configuration checks.
  - SCuBA covers all 7 baselines with ≥60% of SHALL policies.

**EPIC-056: Licensed-content compliance and customer import** (S, **P0** because the module is public)
- **Scope:**
  - Replace verbatim CIS recommendation titles, AICPA headings and SCF question text in shipped data with IDs plus paraphrases, or keep SCF with proper CC BY-ND attribution.
  - Add CIS, SCF, MITRE and AICPA notices to `THIRD-PARTY-LICENSES.md`.
  - Add portal "import licensed catalog text" for CIS WorkBench exports and customer-owned ISO/PCI/HITRUST text, stored per org and never shipped.
- **Acceptance criteria:**
  - A licence scan of `controls/` finds no verbatim CIS/ISO/PCI/AICPA text.
  - Attributions are present.
  - An imported text overlay renders in the portal.

**EPIC-057: Depth fill for non-technical families** (L, **P2**)
- **Scope:** manual and documentation controls, plus policy-template mappings, for:
  - CSF GV (26 unmapped)
  - 800-53 PE/PS/PT/SA/SR/PM/PL
  - ISO A.5 governance and A.7 physical
  - HIPAA 164.314
  - SOC 2 P-series and CC1.2
  - CIS v8 Control 16 and 13.8–13.11
  - CMMC L3 (15 unmapped)
  - L2 3.3.7, 3.5.10, 3.5.11, 3.13.4 and 3.13.14

  Add `nist-csf` and `iso-27002` keys to the policy templates.
- **Acceptance criteria:**
  - No framework has a family with 0 sources.
  - "No source" falls to ≤10% of each catalog.

**EPIC-058: New MSP frameworks** (L, **P2/P3**)
- **Scope, in order:**
  - CJIS v6
  - UK Cyber Essentials
  - NIST 800-171 r3, plus 800-172 standalone
  - NYDFS Part 500
  - DORA
  - CSA CCM v4
  - SOX ITGC domain set
  - HITRUST (import-only)

  Each one reuses the EPIC-049 catalog format and maps through existing checks and SCF where valid.
- **Acceptance criteria:** each new framework ships with a catalog, attributes, mappings to existing checks and a coverage test.

**Suggested order:**

1. EPIC-056 first, as a quick licence-risk reduction.
2. EPIC-049, EPIC-050 and EPIC-051 together; they are the foundation.
3. EPIC-052 and EPIC-053.
4. EPIC-054 and EPIC-055.
5. EPIC-057 and EPIC-058.

## 6. Sources consulted (external)
- MITRE ATT&CK updates (v20, Oct 2026; v18/v19 counts): https://attack.mitre.org/resources/updates/
- CIS M365 v6/v7 status: https://www.cisecurity.org/benchmark/microsoft_365 ; https://www.oneadvanced.com/resources/whats-new---cis-microsoft-365-foundations-benchmark-v7.0.0/ ; https://hub.prowler.com/compliance/cis_6.0_m365
- SCuBA baselines and BOD 25-01: https://www.cisa.gov/resources-tools/services/secure-cloud-business-applications-scuba-project ; https://cisa.gov/news-events/directives/bod-25-01-implementation-guidance-implementing-secure-practices-cloud-services
- ASD Essential Eight evolution: https://www.cyber.gov.au/about-us/view-all-content/news/consultation-on-evolution-of-essential-eight ; https://www.itnews.com.au/news/asds-essential-eight-replacement-moves-away-from-maturity-ladder-629637

All other official counts come from the auditor's knowledge of the published standards. Figures not verified online are marked approximate: CIS M365 ~140, SCuBA ~140, PCI x.y.z ~250+, E8 requirement statements >100, and the ATT&CK totals.
