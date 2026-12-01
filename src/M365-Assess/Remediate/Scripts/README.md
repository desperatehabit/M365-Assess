# Per-check remediation scripts

One standalone PowerShell script per registry check, at
`Remediate/Scripts/<Collector>/<CheckId>.ps1`. [`INDEX.md`](INDEX.md) lists every script with
the service it connects to and its required parameters. Every registry check either has a
script here or is listed in [`coverage.json`](coverage.json) with the reason it
has none (already covered by a typed binding, or not remediable by script).
`tests/Remediate/Scripts/RemediationScripts.Tests.ps1` enforces this.

## Status: bound, and gated by validation

Each script is a **script binding** in the gated apply path (T-0973):
`Get-RemediationCommand` resolves a check with no typed binding to its script here, and
`Invoke-RemediationAction` runs it by path with bound parameters (`-WhatIf` for a dry run).
A binding only makes a check executable. It still runs only when both gates pass:

- its row in `docs/portal-specs/02-controls/remediation-matrix.csv` is `approved`
  (EPIC-006 SPEC.md section 4.5: validated against a real tenant), and
- the check is in the admin-managed allowlist (`controls/remediation-allowlist.json`).

To validate a check, connect the services it needs with an account or app that may make the
change and run `Test-RemediationCommand -CheckId <id> -TenantId <tenant> -AllowlistCheckIds <id>`
(add `-ActionParameters @{ ... }` for a script with mandatory inputs). It runs the script twice
through the executor: the first run must apply and verify, the second must report
already-compliant. Record an approved result with `Set-RemediationValidationStatus`.

Until a check is approved, treat its script as unvalidated. To try one by hand:

1. Connect to the service the script names in its help (`Get-Help <script> -Full`).
2. Run it with `-WhatIf` and check the `Before` state and planned change.
3. Run it for real on a test tenant (you are prompted; `-Confirm:$false` skips the prompt).
4. Re-run the assessment and confirm the check passes.

## Contract

Each script:

- declares `SupportsShouldProcess` with `ConfirmImpact = 'High'`, so it prompts by
  default and supports `-WhatIf`;
- checks for an existing service connection and never connects on your behalf;
- reads the current state and stops with `AlreadyCompliant` if nothing needs to change;
- applies the smallest change that makes the check pass, re-reads, and verifies;
- returns one object per step: `CheckId`, `Target`, `Status`, `Desired`, `Before`,
  `After`, `Message`, `Evidence`. `Status` is `AlreadyCompliant`, `WhatIf`, `Applied`,
  `VerifyFailed`, or `Failed`. `Evidence` holds the before and after values of just the
  properties the step compared with `Test-RemediationProperty`; the executor records it in
  place of the whole object.

Scripts for checks triaged **Needs decision** take the org-specific inputs as
mandatory parameters (break-glass accounts, target groups, approvers, and so on).
Where the service allows it, new policies are created in report-only or disabled
state so you can review impact before enforcing.

## Writing a script

Dot-source `Common/RemediationScriptHelper.ps1`, call `Assert-RemediationConnection`,
then pass `GetState` / `TestState` / `SetState` script blocks to
`Invoke-RemediationStep -Cmdlet $PSCmdlet`. The script blocks run inside the helper
function, so don't name script parameters or variables after the helper's own
locals (`Cmdlet`, `CheckId`, `Target`, `Desired`, `GetState`, `TestState`,
`SetState`, `SkipVerify`, `result`, `before`, `after`). Inside those blocks `$PSCmdlet` is
the helper's, not the script's; capture `$PSCmdlet.ParameterSetName` in a script variable first.

File names are the check id rather than `Verb-Noun` so each script maps one-to-one
to a registry entry.
