# Remediation steps wait and re-read when a change has not shown yet. Tests use
# zero-second waits so the retries still run without slowing the suite.
$env:M365ASSESS_REMEDIATION_VERIFY_WAITS = '0,0'

# Invoke-RemediationApply.Tests.ps1
# Pester tests for T-0108 — gated remediation apply.
# Asserts: dry-run writes nothing, applied actions record the full update + an
# AuditEvent, stop-on-first-failure (default) and the explicit override, and that
# unapproved or rejected actions are never applied.

#Requires -Module Pester
Set-StrictMode -Version Latest

Describe 'Invoke-RemediationApply' {
    BeforeAll {
        . (Join-Path $PSScriptRoot '../../../portal/workers/M365Portal.Workers/Invoke-RemediationApply.ps1')

        function New-Action {
            param(
                [string]$Id = 'a1',
                [string]$CheckId = 'ENTRA-SECDEFAULT-001',
                [string]$Command = 'Set-EntraSecurityDefaultsState'
            )
            return [PSCustomObject]@{ id = $Id; checkId = $CheckId; command = $Command }
        }

        # Seams: eligibility and executor are driven per test.
        $script:Eligible = $true
        $script:SpecStatus = 'approved'
        $script:ExecPlan = @{}   # checkId -> state (applied|dryrun|failed|skipped|rejected)

        $script:EligibilitySeam = {
            param($CheckId)
            return [PSCustomObject]@{
                CheckId    = $CheckId
                SpecStatus = $script:SpecStatus
                Eligible   = [bool]$script:Eligible
            }
        }

        $script:ExecutorSeam = {
            param($action)
            $state = if ($script:ExecPlan.ContainsKey([string]$action.checkId)) { $script:ExecPlan[[string]$action.checkId] } else { 'applied' }
            $result = [PSCustomObject]@{
                CheckId        = [string]$action.checkId
                State          = $state
                Reason         = $null
                Before         = [PSCustomObject]@{ enabled = $false }
                After          = $null
                IntendedChange = [PSCustomObject]@{ enabled = $true }
                DryRun         = ($state -eq 'dryrun')
                AppliedAt      = $null
                Actor          = 'user-1'
            }
            if ($state -eq 'applied') { $result.After = [PSCustomObject]@{ enabled = $true } }
            if ($state -eq 'failed') { $result.Reason = 'boom' }
            if ($state -eq 'rejected') { $result.Reason = 'rbac-denied' }
            return $result
        }

        $script:Updates = [System.Collections.Generic.List[object]]::new()
        $script:Audits = [System.Collections.Generic.List[object]]::new()
        $script:UpdateSeam = {
            param($actionId, $update)
            $script:Updates.Add([PSCustomObject]@{ actionId = $actionId; update = $update }) | Out-Null
        }
        $script:AuditSeam = {
            param($event)
            $script:Audits.Add($event) | Out-Null
        }
    }

    BeforeEach {
        $script:Eligible = $true
        $script:SpecStatus = 'approved'
        $script:ExecPlan = @{}
        $script:Updates.Clear()
        $script:Audits.Clear()
    }

    It 'dry run writes no action update, no audit, and marks no action applied' {
        $script:ExecPlan = @{ 'ENTRA-SECDEFAULT-001' = 'dryrun' }
        $result = Invoke-RemediationApply `
            -Actions @((New-Action)) -PlanId 'p1' -TenantId 't1' -DryRun:$true `
            -ExecuteAction $script:ExecutorSeam -TestEligibility $script:EligibilitySeam `
            -UpdateAction $script:UpdateSeam -WriteAudit $script:AuditSeam

        $result.Summary.dryrun | Should -Be 1
        $result.Summary.applied | Should -Be 0
        $script:Updates.Count | Should -Be 0
        $script:Audits.Count | Should -Be 0
        $result.Results[0].state | Should -Be 'dryrun'
        $result.Results[0].dryRun | Should -BeTrue
    }

    It 'records command/before/after/actor/timestamp/result and an AuditEvent for an applied action' {
        $result = Invoke-RemediationApply `
            -Actions @((New-Action)) -PlanId 'p1' -TenantId 't1' -DryRun:$false -Actor 'user-1' `
            -ExecuteAction $script:ExecutorSeam -TestEligibility $script:EligibilitySeam `
            -UpdateAction $script:UpdateSeam -WriteAudit $script:AuditSeam

        $result.Summary.applied | Should -Be 1

        $script:Updates.Count | Should -Be 1
        $update = $script:Updates[0].update
        $update.state | Should -Be 'applied'
        $update.before.enabled | Should -BeFalse
        $update.after.enabled | Should -BeTrue
        $update.appliedBy | Should -Be 'user-1'
        $update.appliedAt | Should -Not -BeNullOrEmpty

        $script:Audits.Count | Should -Be 1
        $event = $script:Audits[0]
        $event.action | Should -Be 'remediation.apply'
        $event.result | Should -Be 'success'

        $row = $result.Results[0]
        $row.command | Should -Be 'Set-EntraSecurityDefaultsState'
        $row.before.enabled | Should -BeFalse
        $row.after.enabled | Should -BeTrue
        $row.appliedAt | Should -Not -BeNullOrEmpty
    }

    It 'skips an action whose check is not approved' {
        $script:Eligible = $false
        $script:SpecStatus = 'not-started'

        $result = Invoke-RemediationApply `
            -Actions @((New-Action -CheckId 'SPO-SHARING-001')) -PlanId 'p1' -TenantId 't1' -DryRun:$false `
            -ExecuteAction $script:ExecutorSeam -TestEligibility $script:EligibilitySeam `
            -UpdateAction $script:UpdateSeam -WriteAudit $script:AuditSeam

        $result.Results[0].state | Should -Be 'skipped'
        $result.Results[0].error | Should -Match 'not-approved'
        $script:Audits.Count | Should -Be 0
    }

    It 'stops the batch on first failure by default and records the failure' {
        $script:ExecPlan = @{ 'b' = 'failed' }
        $actions = @(
            (New-Action -Id 'a' -CheckId 'a'),
            (New-Action -Id 'b' -CheckId 'b'),
            (New-Action -Id 'c' -CheckId 'c')
        )

        $result = Invoke-RemediationApply `
            -Actions $actions -PlanId 'p1' -TenantId 't1' -DryRun:$false `
            -ExecuteAction $script:ExecutorSeam -TestEligibility $script:EligibilitySeam `
            -UpdateAction $script:UpdateSeam -WriteAudit $script:AuditSeam

        $result.StoppedOnFailure | Should -BeTrue
        $result.Summary.failed | Should -Be 1
        $result.Results[1].state | Should -Be 'failed'
        $result.Results[2].state | Should -Be 'skipped'
        $result.Results[2].error | Should -Be 'batch-stopped'
        @($script:Audits | Where-Object { $_.result -eq 'failure' }).Count | Should -Be 1
        @($script:Audits | Where-Object { $_.result -eq 'success' }).Count | Should -Be 1
    }

    It 'continues past a failure when explicitly overridden' {
        $script:ExecPlan = @{ 'b' = 'failed' }
        $actions = @(
            (New-Action -Id 'a' -CheckId 'a'),
            (New-Action -Id 'b' -CheckId 'b'),
            (New-Action -Id 'c' -CheckId 'c')
        )

        $result = Invoke-RemediationApply `
            -Actions $actions -PlanId 'p1' -TenantId 't1' -DryRun:$false -ContinueOnFailure:$true `
            -ExecuteAction $script:ExecutorSeam -TestEligibility $script:EligibilitySeam `
            -UpdateAction $script:UpdateSeam -WriteAudit $script:AuditSeam

        $result.Summary.failed | Should -Be 1
        $result.Summary.applied | Should -Be 2
        $result.Results[2].state | Should -Be 'applied'
    }

    It 'treats a rejected action as a hard stop' {
        $script:ExecPlan = @{ 'a' = 'rejected' }
        $actions = @(
            (New-Action -Id 'a' -CheckId 'a'),
            (New-Action -Id 'b' -CheckId 'b')
        )

        $result = Invoke-RemediationApply `
            -Actions $actions -PlanId 'p1' -TenantId 't1' -DryRun:$false `
            -ExecuteAction $script:ExecutorSeam -TestEligibility $script:EligibilitySeam `
            -UpdateAction $script:UpdateSeam -WriteAudit $script:AuditSeam

        $result.StoppedOnFailure | Should -BeTrue
        $result.Results[0].state | Should -Be 'skipped'
        $result.Results[1].state | Should -Be 'skipped'
        $result.Results[1].error | Should -Be 'batch-stopped'
    }
}

Describe 'apply-remediation entrypoint' {
    BeforeAll {
        $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
        $script:entrypoint = Join-Path $script:repoRoot 'portal/workers/apply-remediation.ps1'
        $script:handler = Join-Path $script:repoRoot 'portal/workers/M365Portal.Workers/Invoke-RemediationApply.ps1'
    }

    It 'exists and is wired to the handler and result envelope' {
        Test-Path -LiteralPath $script:entrypoint -PathType Leaf | Should -BeTrue
        Test-Path -LiteralPath $script:handler -PathType Leaf | Should -BeTrue

        $text = Get-Content -LiteralPath $script:entrypoint -Raw
        $text | Should -Match 'Invoke-RemediationApply'
        $text | Should -Match 'Write-WorkerResult'
        $text | Should -Match "JobType 'remediation'"
        $text | Should -Match 'remediation-apply\.json'
        # dryRun must default to true so an omitted flag cannot write.
        $text | Should -Match "-Name 'dryRun' -Default \`$true"
    }
}

Describe 'Invoke-RemediationApply default executor (T-0973)' {
    BeforeAll {
        . (Join-Path $PSScriptRoot '../../../portal/workers/M365Portal.Workers/Invoke-RemediationApply.ps1')

        $script:Approved = { param($CheckId) [PSCustomObject]@{ CheckId = $CheckId; SpecStatus = 'approved'; Eligible = $true } }
        $script:Caller = @{ Permissions = @('remediation.apply'); TenantScope = @{ All = $true; TenantIds = @() } }
        $script:AllowlistFile = Join-Path $TestDrive 'remediation-allowlist.json'
        '{ "checkIds": ["ENTRA-GUEST-001"] }' | Set-Content -LiteralPath $script:AllowlistFile
    }

    BeforeEach {
        $script:Captured = [System.Collections.Generic.List[object]]::new()
        Mock Invoke-RemediationAction {
            $script:Captured.Add($PesterBoundParameters)
            [PSCustomObject]@{ State = 'applied'; Reason = $null; Before = 'a'; After = 'b'; IntendedChange = $null; AppliedAt = $null }
        }
    }

    It 'leaves the allowlist to the file when the caller passes no list' {
        $actions = @([PSCustomObject]@{ id = 'a1'; checkId = 'ENTRA-GUEST-001.1'; command = 'x' })
        $null = Invoke-RemediationApply -Actions $actions -TenantId 't' -DryRun $false -CallerContext $script:Caller `
            -AllowlistPath $script:AllowlistFile -TestEligibility $script:Approved

        $script:Captured[0].ContainsKey('AllowlistCheckIds') | Should -BeFalse
        $script:Captured[0]['AllowlistPath'] | Should -Be $script:AllowlistFile
    }

    It 'an allowlist file decides the gate when no list is passed' {
        $gate = Test-RemediationGate -CheckId 'ENTRA-GUEST-001.1' -TenantId 't' -CallerContext $script:Caller -AllowlistPath $script:AllowlistFile
        $gate.Decision | Should -Be 'planned'
        $blocked = Test-RemediationGate -CheckId 'ENTRA-GUEST-002.1' -TenantId 't' -CallerContext $script:Caller -AllowlistPath $script:AllowlistFile
        $blocked.Reason | Should -Be 'not-allowlisted'
    }

    It 'still passes an explicit allowlist through' {
        $actions = @([PSCustomObject]@{ id = 'a1'; checkId = 'ENTRA-GUEST-001.1'; command = 'x' })
        $null = Invoke-RemediationApply -Actions $actions -TenantId 't' -DryRun $false -CallerContext $script:Caller `
            -AllowlistCheckIds @('ENTRA-GUEST-001') -TestEligibility $script:Approved
        $script:Captured[0]['AllowlistCheckIds'] | Should -Be @('ENTRA-GUEST-001')
    }

    It 'a real apply tells the executor not to prompt; a dry run does not' {
        $actions = @([PSCustomObject]@{ id = 'a1'; checkId = 'ENTRA-GUEST-001.1'; command = 'x' })
        $null = Invoke-RemediationApply -Actions $actions -TenantId 't' -DryRun $false -CallerContext $script:Caller -TestEligibility $script:Approved
        $null = Invoke-RemediationApply -Actions $actions -TenantId 't' -DryRun $true -CallerContext $script:Caller -TestEligibility $script:Approved

        $script:Captured[0].ContainsKey('Confirm') | Should -BeTrue
        [bool]$script:Captured[0]['Confirm'] | Should -BeFalse
        $script:Captured[1].ContainsKey('Confirm') | Should -BeFalse
        [bool]$script:Captured[1]['DryRun'] | Should -BeTrue
    }

    It 'hands each action its inputs: action id, then registry id, then the plan action' {
        $actions = @(
            [PSCustomObject]@{ id = 'a1'; checkId = 'CA-LEGACYAUTH-001.1'; command = 'x' }
            [PSCustomObject]@{ id = 'a2'; checkId = 'CA-MFA-ALL-001.1'; command = 'x' }
            [PSCustomObject]@{ id = 'a3'; checkId = 'CA-DEVICE-001.1'; command = 'x'; parameters = [PSCustomObject]@{ BreakGlassAccountId = 'from-plan' } }
            [PSCustomObject]@{ id = 'a4'; checkId = 'EXO-ADDINS-001.1'; command = 'x' }
        )
        $inputs = @{
            'a1'                = @{ BreakGlassAccountId = 'by-action' }
            'CA-LEGACYAUTH-001' = @{ BreakGlassAccountId = 'by-registry' }
            'CA-MFA-ALL-001'    = @{ BreakGlassAccountId = 'by-registry' }
        }
        $null = Invoke-RemediationApply -Actions $actions -TenantId 't' -DryRun $true -CallerContext $script:Caller `
            -TestEligibility $script:Approved -ActionParameters $inputs

        $script:Captured[0]['ActionParameters']['BreakGlassAccountId'] | Should -Be 'by-action'
        $script:Captured[1]['ActionParameters']['BreakGlassAccountId'] | Should -Be 'by-registry'
        $script:Captured[2]['ActionParameters']['BreakGlassAccountId'] | Should -Be 'from-plan'
        $script:Captured[3].ContainsKey('ActionParameters') | Should -BeFalse
    }

    It 'fails only the actions whose service did not connect' {
        $actions = @(
            [PSCustomObject]@{ id = 'a1'; checkId = 'EXO-ADDINS-001.1'; command = 'x' }
            [PSCustomObject]@{ id = 'a2'; checkId = 'ENTRA-GUEST-001.1'; command = 'x' }
        )
        $result = Invoke-RemediationApply -Actions $actions -TenantId 't' -DryRun $false -ContinueOnFailure $true `
            -CallerContext $script:Caller -TestEligibility $script:Approved `
            -ServiceErrors @{ ExchangeOnline = 'no Exchange role' }

        $result.Results[0].state | Should -Be 'failed'
        $result.Results[0].error | Should -Be 'service-unavailable: ExchangeOnline: no Exchange role'
        $result.Results[1].state | Should -Be 'applied'
        $script:Captured.Count | Should -Be 1
    }

    It 'records the script steps on the result' {
        Mock Invoke-RemediationAction {
            [PSCustomObject]@{
                State = 'applied'; Reason = $null; Before = 'a'; After = 'b'; IntendedChange = $null; AppliedAt = $null
                Steps = @([ordered]@{ target = 'T'; status = 'Applied'; desired = 'On'; message = 'Applied and verified.' })
            }
        }
        $actions = @([PSCustomObject]@{ id = 'a1'; checkId = 'EXO-ADDINS-001.1'; command = 'x' })
        $result = Invoke-RemediationApply -Actions $actions -TenantId 't' -DryRun $false -CallerContext $script:Caller -TestEligibility $script:Approved
        $result.Results[0].steps[0].status | Should -Be 'Applied'
    }
}

Describe 'New-RemediationPlan allowlist and bindings (T-0973)' {
    BeforeAll {
        . (Join-Path $PSScriptRoot '../../../portal/workers/M365Portal.Workers/Plan-Remediation.ps1')
        $script:PlanCaller = @{ Permissions = @('remediation.apply'); TenantScope = @{ All = $true; TenantIds = @() } }
        $script:PlanAllowlist = Join-Path $TestDrive 'plan-allowlist.json'
        '{ "checkIds": ["EXO-ADDINS-001"] }' | Set-Content -LiteralPath $script:PlanAllowlist
    }

    It 'plans an allowlisted check from the allowlist file and skips the rest' {
        $findings = @(
            [PSCustomObject]@{ Id = 'f1'; CheckId = 'EXO-ADDINS-001.1'; Status = 'Fail' }
            [PSCustomObject]@{ Id = 'f2'; CheckId = 'CA-LEGACYAUTH-001.1'; Status = 'Fail' }
        )
        $plan = New-RemediationPlan -Findings $findings -TenantId 't' -CallerContext $script:PlanCaller -AllowlistPath $script:PlanAllowlist
        $plan.Actions[0].state | Should -Be 'planned'
        $plan.Actions[1].state | Should -Be 'skipped'
        $plan.Actions[1].error | Should -Be 'not-allowlisted'
    }

    It 'plans a licence-gated check when the tenant plans are unknown, and gates it when they are known (T-0976)' {
        $findings = @([PSCustomObject]@{ Id = 'f1'; CheckId = 'ENTRA-PIM-001.1'; Status = 'Fail' })
        $unknown = New-RemediationPlan -Findings $findings -TenantId 't' -CallerContext $script:PlanCaller -AllowlistCheckIds @('ENTRA-PIM-001')
        $unknown.Actions[0].state | Should -Be 'planned'

        $unlicensed = New-RemediationPlan -Findings $findings -TenantId 't' -CallerContext $script:PlanCaller `
            -AllowlistCheckIds @('ENTRA-PIM-001') -TenantServicePlans @('EXCHANGE_S_ENTERPRISE')
        $unlicensed.Actions[0].state | Should -Be 'skipped'
        $unlicensed.Actions[0].error | Should -Be 'license-missing'

        $licensed = New-RemediationPlan -Findings $findings -TenantId 't' -CallerContext $script:PlanCaller `
            -AllowlistCheckIds @('ENTRA-PIM-001') -TenantServicePlans @('AAD_PREMIUM_P2')
        $licensed.Actions[0].state | Should -Be 'planned'
    }

    It 'records what will run and the inputs it needs' {
        $findings = @([PSCustomObject]@{ Id = 'f1'; CheckId = 'CA-LEGACYAUTH-001.1'; Status = 'Fail' })
        $plan = New-RemediationPlan -Findings $findings -TenantId 't' -CallerContext $script:PlanCaller -AllowlistCheckIds @('CA-LEGACYAUTH-001')
        $info = $plan.Actions[0].result
        $info.mode | Should -Be 'automated'
        $info.bindingKind | Should -Be 'script'
        $info.services | Should -Contain 'Graph'
        $mandatory = @($info.parameters | Where-Object { $_.mandatory })
        $mandatory.name | Should -Be @('BreakGlassAccountId')
        $plan.Actions[0].command | Should -Be 'Scripts/CAEvaluator/CA-LEGACYAUTH-001.ps1'
    }
}
