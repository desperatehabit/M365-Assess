# Remediation steps wait and re-read when a change has not shown yet. Tests use
# zero-second waits so the retries still run without slowing the suite.
$env:M365ASSESS_REMEDIATION_VERIFY_WAITS = '0,0'

# ScriptBinding.Tests.ps1
# Pester tests for T-0973: script bindings in the gated remediation executor.
# A check with no typed binding resolves to its reviewed script under
# Remediate/Scripts and runs by path with bound parameters, behind the same
# gates as a typed binding.

BeforeAll {
    $script:moduleRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../src/M365-Assess')).Path
    $script:remediateDir = Join-Path $script:moduleRoot 'Remediate'

    . (Join-Path $script:remediateDir 'Get-RemediationAllowlist.ps1')
    . (Join-Path $script:remediateDir 'Test-RemediationGate.ps1')
    . (Join-Path $script:remediateDir 'Get-RemediationCommand.ps1')
    . (Join-Path $script:remediateDir 'Resolve-Remediation.ps1')
    . (Join-Path $script:remediateDir 'Invoke-RemediationAction.ps1')
    . (Join-Path $script:remediateDir 'Test-RemediationCommand.ps1')

    function New-TestCaller {
        @{ Permissions = @('remediation.apply'); TenantScope = @{ All = $false; TenantIds = @('tenant-a') } }
    }

    # A fixture script folder shaped like Remediate/Scripts. The script keeps its
    # "tenant state" in a file so a real run can be observed without a tenant.
    $script:fixtureRoot = Join-Path $TestDrive 'Scripts'
    New-Item -Path (Join-Path $script:fixtureRoot 'Fixture') -ItemType Directory -Force | Out-Null
    New-Item -Path (Join-Path $script:fixtureRoot 'Common') -ItemType Directory -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $script:remediateDir 'Scripts/Common/RemediationScriptHelper.ps1') `
        -Destination (Join-Path $script:fixtureRoot 'Common/RemediationScriptHelper.ps1')
    Set-Content -LiteralPath (Join-Path $script:fixtureRoot 'Common/NOT-A-CHECK-001.ps1') -Value '# helper, not a check script'

    $script:fixtureScript = Join-Path $script:fixtureRoot 'Fixture/FIXTURE-SETTING-001.ps1'
    Set-Content -LiteralPath $script:fixtureScript -Value @'
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
param(
    [Parameter(Mandatory)]
    [string]$StateFile,

    [Parameter()]
    [ValidateSet('On', 'Strict')]
    [string]$Mode = 'On',

    [Parameter()]
    [string[]]$ExcludeId,

    [Parameter()]
    [switch]$Extra
)
$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
if ($env:FIXTURE_ASSERT_CONNECTION) {
    Assert-RemediationConnection -Service 'ExchangeOnline', 'SecurityCompliance' -GraphScope 'Policy.ReadWrite.Authorization', 'Policy.Read.All'
}
$step = @{
    CheckId   = 'FIXTURE-SETTING-001'
    Target    = 'Fixture setting'
    Desired   = $Mode
    GetState  = { (Get-Content -LiteralPath $StateFile -Raw).Trim() }
    TestState = { param($State) $State -eq $Mode }
    SetState  = { param($State) Set-Content -LiteralPath $StateFile -Value $Mode }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
'@

    $script:stateFile = Join-Path $TestDrive 'state.txt'
}

Describe 'Get-RemediationCommand script bindings (T-0973)' {

    It 'resolves a check with a script file to a script binding' {
        $binding = Get-RemediationCommand -CheckId 'FIXTURE-SETTING-001.2' -ScriptRoot $script:fixtureRoot
        $binding.Kind | Should -Be 'script'
        $binding.RegistryKey | Should -Be 'FIXTURE-SETTING-001'
        $binding.ScriptPath | Should -Be (Get-Item -LiteralPath $script:fixtureScript).FullName
        $binding.CommandName | Should -Be 'Scripts/Fixture/FIXTURE-SETTING-001.ps1'
    }

    It 'reads the services and Graph scopes from the script without running it' {
        $binding = Get-RemediationCommand -CheckId 'FIXTURE-SETTING-001' -ScriptRoot $script:fixtureRoot
        $binding.Services | Should -Be @('ExchangeOnline', 'Purview')
        $binding.GraphScopes | Should -Be @('Policy.ReadWrite.Authorization', 'Policy.Read.All')
    }

    It 'reads the parameter block: mandatory, allowed values, switches' {
        $binding = Get-RemediationCommand -CheckId 'FIXTURE-SETTING-001' -ScriptRoot $script:fixtureRoot
        $byName = @{}
        foreach ($parameter in $binding.ParameterInfo) { $byName[$parameter.Name] = $parameter }
        $byName.Keys | Sort-Object | Should -Be @('ExcludeId', 'Extra', 'Mode', 'StateFile')
        $byName['StateFile'].Mandatory | Should -BeTrue
        $byName['Mode'].Mandatory | Should -BeFalse
        $byName['Mode'].ValidValues | Should -Be @('On', 'Strict')
        $byName['Extra'].IsSwitch | Should -BeTrue
    }

    It 'prefers the typed binding when a check has one' {
        (Get-RemediationCommand -CheckId 'SPO-SHARING-001' -ScriptRoot $script:fixtureRoot).Kind | Should -Be 'typed'
        (Get-RemediationCommand -CheckId 'SPO-SHARING-001').Services | Should -Be @('SharePoint')
    }

    It 'never resolves a helper under Common or a path-shaped id' {
        (Get-RemediationCommand -CheckId 'NOT-A-CHECK-001' -ScriptRoot $script:fixtureRoot).Kind | Should -Be 'not-implemented'
        (Get-RemediationCommand -CheckId '..\Common\RemediationScriptHelper' -ScriptRoot $script:fixtureRoot).Kind | Should -Be 'not-implemented'
        (Get-RemediationCommand -CheckId '../Fixture/FIXTURE-SETTING-001' -ScriptRoot $script:fixtureRoot).Kind | Should -Be 'not-implemented'
    }

    It 'binds every script in the real Scripts folder to a known service' {
        $known = @('Graph', 'ExchangeOnline', 'Purview', 'SharePoint', 'Teams', 'PowerBI', 'Azure')
        $index = Get-RemediationScriptIndex
        $index.Count | Should -BeGreaterThan 200
        $problems = foreach ($checkId in $index.Keys) {
            $binding = Get-RemediationCommand -CheckId $checkId
            if ($binding.Kind -eq 'typed') { continue }
            if ($binding.Kind -ne 'script') { "$checkId resolved to $($binding.Kind)"; continue }
            if (@($binding.Services).Count -eq 0) { "$checkId names no service" }
            foreach ($service in $binding.Services) {
                if ($known -notcontains $service) { "$checkId names unknown service $service" }
            }
        }
        $problems | Should -BeNullOrEmpty
    }
}

Describe 'Resolve-Remediation with bindings (T-0973)' {

    It 'classifies a portal-only registry check that has a script as automated' {
        $resolved = Resolve-Remediation -CheckId 'CA-DEVICE-001.1'
        $resolved.Mode | Should -Be 'automated'
        $resolved.BindingKind | Should -Be 'script'
        $resolved.Command | Should -Be 'Scripts/CAEvaluator/CA-DEVICE-001.ps1'
        $resolved.Services | Should -Contain 'Graph'
        @($resolved.ParameterInfo | Where-Object { $_.Mandatory }).Name | Should -Contain 'BreakGlassAccountId'
    }

    It 'keeps a check with no binding manual' {
        $resolved = Resolve-Remediation -CheckId 'ENTRA-ADMIN-002'
        $resolved.Mode | Should -Be 'manual'
        $resolved.BindingKind | Should -Be 'not-implemented'
    }
}

Describe 'Invoke-RemediationAction script bindings (T-0973)' {

    BeforeEach {
        Set-Content -LiteralPath $script:stateFile -Value 'Off'
        $script:binding = Get-RemediationCommand -CheckId 'FIXTURE-SETTING-001' -ScriptRoot $script:fixtureRoot
        $script:common = @{
            CheckId           = 'FIXTURE-SETTING-001.1'
            TenantId          = 'tenant-a'
            CallerContext     = (New-TestCaller)
            AllowlistCheckIds = @('FIXTURE-SETTING-001')
            CommandBinding    = $script:binding
        }
    }

    Context 'running the script file' {
        It 'a dry run reads state, reports the change, and writes nothing' {
            $result = Invoke-RemediationAction @script:common -ActionParameters @{ StateFile = $script:stateFile } -DryRun
            $result.State | Should -Be 'dryrun'
            $result.DryRun | Should -BeTrue
            $result.Before | Should -Be 'Off'
            $result.After | Should -BeNullOrEmpty
            $result.IntendedChange[0].desired | Should -Be 'On'
            (Get-Content -LiteralPath $script:stateFile -Raw).Trim() | Should -Be 'Off'
        }

        It '-WhatIf is a dry run too' {
            $result = Invoke-RemediationAction @script:common -ActionParameters @{ StateFile = $script:stateFile } -WhatIf
            $result.State | Should -Be 'dryrun'
            (Get-Content -LiteralPath $script:stateFile -Raw).Trim() | Should -Be 'Off'
        }

        It 'a real run applies, verifies, and records before and after' {
            $result = Invoke-RemediationAction @script:common -ActionParameters @{ StateFile = $script:stateFile; Mode = 'Strict' } -Confirm:$false
            $result.State | Should -Be 'applied'
            $result.Before | Should -Be 'Off'
            $result.After | Should -Be 'Strict'
            $result.Steps[0].status | Should -Be 'Applied'
            $result.Parameters['Mode'] | Should -Be 'Strict'
            (Get-Content -LiteralPath $script:stateFile -Raw).Trim() | Should -Be 'Strict'
        }

        It 'a second run changes nothing and reports already-compliant' {
            $inputs = @{ StateFile = $script:stateFile }
            $null = Invoke-RemediationAction @script:common -ActionParameters $inputs -Confirm:$false
            $second = Invoke-RemediationAction @script:common -ActionParameters $inputs -Confirm:$false
            $second.State | Should -Be 'skipped'
            $second.Reason | Should -Be 'already-compliant'
        }

        It 'a script that throws fails the action with its message' {
            $result = Invoke-RemediationAction @script:common -ActionParameters @{ StateFile = (Join-Path $TestDrive 'missing.txt') } -Confirm:$false
            $result.State | Should -Be 'failed'
            $result.Reason | Should -Match 'Could not read current state'
        }
    }

    Context 'inputs' {
        It 'refuses when a mandatory input is missing, before the script starts' {
            $invoked = @{ Value = $false }
            $seam = { $invoked.Value = $true }.GetNewClosure()
            $result = Invoke-RemediationAction @script:common -InvokeScript $seam -Confirm:$false
            $result.State | Should -Be 'skipped'
            $result.Reason | Should -Be 'parameters-missing: StateFile'
            $invoked.Value | Should -BeFalse
        }

        It 'refuses an input the script does not declare' {
            $result = Invoke-RemediationAction @script:common -Confirm:$false `
                -ActionParameters @{ StateFile = $script:stateFile; WhatIf = $false; Verbose = $true }
            $result.State | Should -Be 'skipped'
            $result.Reason | Should -Be 'parameters-unknown: Verbose, WhatIf'
            (Get-Content -LiteralPath $script:stateFile -Raw).Trim() | Should -Be 'Off'
        }

        It 'refuses a value outside the script''s allowed set' {
            $result = Invoke-RemediationAction @script:common -Confirm:$false `
                -ActionParameters @{ StateFile = $script:stateFile; Mode = 'Off' }
            $result.State | Should -Be 'skipped'
            $result.Reason | Should -Match '^parameters-invalid: Mode must be one of'
        }

        It 'refuses a structured value' {
            $result = Invoke-RemediationAction @script:common -Confirm:$false `
                -ActionParameters @{ StateFile = $script:stateFile; ExcludeId = @(@{ nested = 'x' }) }
            $result.State | Should -Be 'skipped'
            $result.Reason | Should -Match '^parameters-invalid: ExcludeId'
        }
    }

    Context 'gates' {
        It 'does not start the script when the check is not allowlisted' {
            $invoked = @{ Value = $false }
            $seam = { $invoked.Value = $true }.GetNewClosure()
            $params = $script:common.Clone()
            $params['AllowlistCheckIds'] = @('SOMETHING-ELSE-001')
            $result = Invoke-RemediationAction @params -ActionParameters @{ StateFile = $script:stateFile } -InvokeScript $seam -Confirm:$false
            $result.State | Should -Be 'skipped'
            $result.Reason | Should -Be 'not-allowlisted'
            $invoked.Value | Should -BeFalse
        }
    }

    Context 'folding step results' {
        It 'fails the action when any step fails, keeping the evidence of steps that applied' {
            $seam = {
                [PSCustomObject]@{ CheckId = 'X'; Target = 'First'; Status = 'Applied'; Desired = 'On'; Before = 'a'; After = 'b'; Message = 'Applied and verified.' }
                [PSCustomObject]@{ CheckId = 'X'; Target = 'Second'; Status = 'VerifyFailed'; Desired = 'On'; Before = 'c'; After = 'c'; Message = 'still not compliant' }
            }
            $result = Invoke-RemediationAction @script:common -ActionParameters @{ StateFile = $script:stateFile } -InvokeScript $seam -Confirm:$false
            $result.State | Should -Be 'failed'
            $result.Reason | Should -Be 'Second: still not compliant'
            $result.After[0].value | Should -Be 'b'
            @($result.Steps).Count | Should -Be 2
        }

        It 'fails when the script returns nothing' {
            $result = Invoke-RemediationAction @script:common -ActionParameters @{ StateFile = $script:stateFile } -InvokeScript { } -Confirm:$false
            $result.State | Should -Be 'failed'
            $result.Reason | Should -Be 'script-returned-no-result'
        }

        It 'passes the validated inputs and the dry-run flag to the script' {
            $seen = @{}
            $seam = {
                param($path, $parameters, $dryRun)
                $seen['path'] = $path; $seen['parameters'] = $parameters; $seen['dryRun'] = $dryRun
                [PSCustomObject]@{ CheckId = 'X'; Target = 'T'; Status = 'WhatIf'; Desired = 'On'; Before = 'a'; After = $null; Message = '' }
            }.GetNewClosure()
            $null = Invoke-RemediationAction @script:common -ActionParameters @{ StateFile = 's'; ExcludeId = @('1', '2'); Extra = $true } -InvokeScript $seam -DryRun
            $seen['path'] | Should -Be $script:binding.ScriptPath
            $seen['dryRun'] | Should -BeTrue
            $seen['parameters']['ExcludeId'] | Should -Be @('1', '2')
            $seen['parameters']['Extra'] | Should -BeTrue
        }

        It 'records a step''s Evidence in place of the whole service object' {
            $seam = {
                $whole = [PSCustomObject]@{ Name = 'First Organization'; MailTipsAllTipsEnabled = $true; Noise = 'x' * 500 }
                [PSCustomObject]@{
                    CheckId = 'X'; Target = 'Org config'; Status = 'Applied'; Desired = 'on'; Before = $whole; After = $whole; Message = ''
                    Evidence = [ordered]@{
                        Paths  = @('MailTipsAllTipsEnabled')
                        Before = [ordered]@{ MailTipsAllTipsEnabled = $false }
                        After  = [ordered]@{ MailTipsAllTipsEnabled = $true }
                    }
                }
            }
            $result = Invoke-RemediationAction @script:common -ActionParameters @{ StateFile = 's' } -InvokeScript $seam -Confirm:$false
            $result.Before['MailTipsAllTipsEnabled'] | Should -BeFalse
            $result.After['MailTipsAllTipsEnabled'] | Should -BeTrue
            ($result.Before | ConvertTo-Json -Compress) | Should -Be '{"MailTipsAllTipsEnabled":false}'
        }

        It 'copies an object''s properties into a plain table, with dates and ids as strings' {
            $object = [PSCustomObject]@{ Identity = 'First Organization'; Enabled = $false; When = [datetime]'2026-01-02T03:04:05Z'; Id = [guid]'11111111-1111-1111-1111-111111111111' }
            $shaped = ConvertTo-RemediationEvidence -Value $object
            $shaped['Enabled'] | Should -BeFalse
            $shaped['Id'] | Should -Be '11111111-1111-1111-1111-111111111111'
            $shaped['When'] | Should -Match '^2026-01-02T03:04:05'
        }

        It 'never signs in: an available credential resolver is not called' {
            function Resolve-TenantCredential { throw 'the executor must not resolve credentials' }
            $seam = { [PSCustomObject]@{ CheckId = 'X'; Target = 'T'; Status = 'Applied'; Desired = 'On'; Before = 'a'; After = 'b'; Message = '' } }
            $result = Invoke-RemediationAction @script:common -ActionParameters @{ StateFile = 's' } -InvokeScript $seam -Confirm:$false
            $result.State | Should -Be 'applied'
        }

        It 'bounds deep before/after state' {
            $deep = @{ a = @{ b = @{ c = @{ d = @{ e = @{ f = 'too deep' } } } } } }
            $evidence = ConvertTo-RemediationEvidence -Value $deep
            ($evidence | ConvertTo-Json -Depth 20 -Compress) | Should -Not -Match 'too deep'
            ConvertTo-RemediationEvidence -Value 'plain' | Should -Be 'plain'
            ConvertTo-RemediationEvidence -Value $null | Should -BeNullOrEmpty
        }
    }
}

Describe 'Test-RemediationCommand with a script binding (T-0973)' {

    It 'approves a script that applies once and is compliant on the second run' {
        $state = @{ Value = 'Off' }
        $seam = {
            param($path, $parameters, $dryRun)
            if ($state.Value -eq 'On') {
                return [PSCustomObject]@{ CheckId = 'X'; Target = 'T'; Status = 'AlreadyCompliant'; Desired = 'On'; Before = 'On'; After = $null; Message = '' }
            }
            $state.Value = 'On'
            [PSCustomObject]@{ CheckId = 'X'; Target = 'T'; Status = 'Applied'; Desired = 'On'; Before = 'Off'; After = 'On'; Message = '' }
        }.GetNewClosure()

        $record = Test-RemediationCommand -CheckId 'EXO-ADDINS-001.1' -TenantId 'tenant-a' `
            -CallerContext (New-TestCaller) -AllowlistCheckIds @('EXO-ADDINS-001') -InvokeScript $seam
        $record.CommandRuns | Should -BeTrue
        $record.IsIdempotent | Should -BeTrue
        $record.BeforeAfterCaptured | Should -BeTrue
        $record.Validated | Should -BeTrue
        $record.SpecStatus | Should -Be 'approved'
        $record.CommandName | Should -Be 'Scripts/ExchangeOnline/EXO-ADDINS-001.ps1'
    }

    It 'approves a script whose after-state is empty because nothing is left to fix (T-0976)' {
        # Several scripts read "the objects that still violate the setting".
        $state = @{ Fixed = $false }
        $seam = {
            if ($state.Fixed) {
                return [PSCustomObject]@{ CheckId = 'X'; Target = 'T'; Status = 'AlreadyCompliant'; Desired = 'None'; Before = $null; After = $null; Message = '' }
            }
            $state.Fixed = $true
            [PSCustomObject]@{ CheckId = 'X'; Target = 'T'; Status = 'Applied'; Desired = 'None'; Before = 'offender'; After = $null; Message = 'Applied and verified.' }
        }.GetNewClosure()
        $record = Test-RemediationCommand -CheckId 'EXO-OWA-001.1' -TenantId 'tenant-a' `
            -CallerContext (New-TestCaller) -AllowlistCheckIds @('EXO-OWA-001') -InvokeScript $seam
        $record.Validated | Should -BeTrue
        $record.SpecStatus | Should -Be 'approved'
    }

    It 'does not approve a script that applies again on the second run' {
        $seam = {
            [PSCustomObject]@{ CheckId = 'X'; Target = 'T'; Status = 'Applied'; Desired = 'On'; Before = 'Off'; After = 'On'; Message = '' }
        }
        $record = Test-RemediationCommand -CheckId 'EXO-ADDINS-001.1' -TenantId 'tenant-a' `
            -CallerContext (New-TestCaller) -AllowlistCheckIds @('EXO-ADDINS-001') -InvokeScript $seam
        $record.Validated | Should -BeFalse
        $record.SpecStatus | Should -Be 'drafted'
        $record.Reason | Should -Be 'not-idempotent'
    }

    It 'proves nothing when the tenant is already compliant' {
        $seam = {
            [PSCustomObject]@{ CheckId = 'X'; Target = 'T'; Status = 'AlreadyCompliant'; Desired = 'On'; Before = 'On'; After = $null; Message = '' }
        }
        $record = Test-RemediationCommand -CheckId 'EXO-ADDINS-001.1' -TenantId 'tenant-a' `
            -CallerContext (New-TestCaller) -AllowlistCheckIds @('EXO-ADDINS-001') -InvokeScript $seam
        $record.Validated | Should -BeFalse
        $record.SpecStatus | Should -Be 'not-started'
        $record.Reason | Should -Be 'already-compliant'
    }
}

Describe 'Alternative parameter sets (T-0983)' {
    # A script that offers alternatives (an allow list or a block list) declares each as
    # mandatory inside its own parameter set. The action needs exactly one of them.
    BeforeAll {
        . (Join-Path $PSScriptRoot '../../src/M365-Assess/Remediate/Get-RemediationCommand.ps1')
        . (Join-Path $PSScriptRoot '../../src/M365-Assess/Remediate/Invoke-RemediationAction.ps1')
        $script:setsFile = Join-Path $TestDrive 'SETS-FIXTURE-001.ps1'
        @'
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter()]
    [string]$PolicyName = 'Default',

    [Parameter(Mandatory)]
    [string]$Owner,

    [Parameter(Mandatory, ParameterSetName = 'Allow')]
    [string[]]$AllowedDomain,

    [Parameter(Mandatory, ParameterSetName = 'Block')]
    [string[]]$BlockedDomain,

    [Parameter(Mandatory, ParameterSetName = 'Off')]
    [switch]$DisableSharing
)
'@ | Set-Content -LiteralPath $script:setsFile -Encoding UTF8
        $script:setsInfo = @((Get-RemediationScriptInfo -Path $script:setsFile).Parameters)
    }

    It 'reports a parameter that is mandatory in a set as an alternative, not as always required' {
        $byName = @{}
        foreach ($parameter in $script:setsInfo) { $byName[$parameter.Name] = $parameter }
        $byName['Owner'].Mandatory | Should -BeTrue
        @($byName['Owner'].ParameterSets) | Should -BeNullOrEmpty
        $byName['AllowedDomain'].Mandatory | Should -BeFalse
        @($byName['AllowedDomain'].ParameterSets) | Should -Be @('Allow')
        @($byName['DisableSharing'].ParameterSets) | Should -Be @('Off')
        @($byName['PolicyName'].ParameterSets) | Should -BeNullOrEmpty
    }

    It 'accepts one alternative' {
        $result = Test-RemediationScriptParameter -ParameterInfo $script:setsInfo -ActionParameters @{ Owner = 'it'; AllowedDomain = @('partner.example') }
        $result.Valid | Should -BeTrue
        $result.Bound.Keys | Sort-Object | Should -Be @('AllowedDomain', 'Owner')
    }

    It 'accepts a switch alternative' {
        (Test-RemediationScriptParameter -ParameterInfo $script:setsInfo -ActionParameters @{ Owner = 'it'; DisableSharing = $true }).Valid | Should -BeTrue
    }

    It 'refuses when no alternative is supplied, and names them' {
        $result = Test-RemediationScriptParameter -ParameterInfo $script:setsInfo -ActionParameters @{ Owner = 'it' }
        $result.Valid | Should -BeFalse
        $result.Reason | Should -Be 'parameters-missing: one of AllowedDomain | BlockedDomain | DisableSharing'
    }

    It 'does not count a switch sent as false as an alternative' {
        $result = Test-RemediationScriptParameter -ParameterInfo $script:setsInfo -ActionParameters @{ Owner = 'it'; DisableSharing = $false }
        $result.Reason | Should -BeLike 'parameters-missing: one of*'
    }

    It 'refuses two alternatives at once' {
        $result = Test-RemediationScriptParameter -ParameterInfo $script:setsInfo -ActionParameters @{ Owner = 'it'; AllowedDomain = @('a.example'); BlockedDomain = @('b.example') }
        $result.Valid | Should -BeFalse
        $result.Reason | Should -BeLike 'parameters-invalid: supply only one of*'
    }

    It 'still requires the always-mandatory parameter first' {
        (Test-RemediationScriptParameter -ParameterInfo $script:setsInfo -ActionParameters @{ AllowedDomain = @('a.example') }).Reason |
            Should -Be 'parameters-missing: Owner'
    }

    It 'reads the alternatives of the real <CheckId> script' -ForEach @(
        @{ CheckId = 'TEAMS-EXTACCESS-003'; Names = @('AllowedDomain', 'DisableFederation') }
        @{ CheckId = 'SPO-SHARING-003'; Names = @('AllowedDomain', 'BlockedDomain') }
    ) {
        $binding = Get-RemediationCommand -CheckId $CheckId
        @($binding.ParameterInfo | Where-Object { @($_.ParameterSets).Count -gt 0 }).Name | Sort-Object | Should -Be $Names
        @($binding.ParameterInfo | Where-Object { $_.Mandatory }) | Should -BeNullOrEmpty
    }
}

Describe 'ENTRA-PASSWORD-001 domain password policy remediation' {
    It 'sends both passwordValidityPeriodInDays and passwordNotificationWindowInDays on PATCH' {
        $scriptPath = Join-Path $script:remediateDir 'Scripts/Entra/ENTRA-PASSWORD-001.ps1'
        $domains = @(
            @{ id = 'unset.example'; isVerified = $true; authenticationType = 'Managed'; passwordValidityPeriodInDays = $null; passwordNotificationWindowInDays = $null }
            @{ id = 'custom.example'; isVerified = $true; authenticationType = 'Managed'; passwordValidityPeriodInDays = 90; passwordNotificationWindowInDays = 7 }
            @{ id = 'fed.example'; isVerified = $true; authenticationType = 'Federated'; passwordValidityPeriodInDays = $null; passwordNotificationWindowInDays = $null }
        )
        $patches = [System.Collections.Generic.List[object]]::new()

        function global:Get-MgContext { @{ Scopes = @('Domain.ReadWrite.All') } }
        function global:Invoke-MgGraphRequest {
            param([string]$Method, [string]$Uri, [object]$Body, [string]$ContentType, [string]$OutputType)
            if ($Method -eq 'GET' -and $Uri -eq '/v1.0/domains') {
                return @{ value = $domains }
            }
            if ($Method -eq 'PATCH' -and $Uri -like '/v1.0/domains/*') {
                $domainId = $Uri.Substring('/v1.0/domains/'.Length)
                $parsed = if ($Body -is [string]) { $Body | ConvertFrom-Json -AsHashtable } else { $Body }
                $patches.Add(@{ domain = $domainId; body = $parsed }) | Out-Null
                foreach ($d in $domains) {
                    if ($d['id'] -eq $domainId) {
                        $d['passwordValidityPeriodInDays'] = $parsed['passwordValidityPeriodInDays']
                        $d['passwordNotificationWindowInDays'] = $parsed['passwordNotificationWindowInDays']
                    }
                }
                return $null
            }
            throw "Unexpected Graph call: $Method $Uri"
        }

        try {
            $res = & $scriptPath -Confirm:$false
            $res.Status | Should -Be 'Applied'
            $patches.Count | Should -Be 2

            $unsetPatch = $patches | Where-Object { $_.domain -eq 'unset.example' }
            $unsetPatch.body['passwordValidityPeriodInDays'] | Should -Be 2147483647
            $unsetPatch.body['passwordNotificationWindowInDays'] | Should -Be 14

            $customPatch = $patches | Where-Object { $_.domain -eq 'custom.example' }
            $customPatch.body['passwordValidityPeriodInDays'] | Should -Be 2147483647
            $customPatch.body['passwordNotificationWindowInDays'] | Should -Be 7
        }
        finally {
            Remove-Item -Path 'Function:\Get-MgContext' -ErrorAction SilentlyContinue
            Remove-Item -Path 'Function:\Invoke-MgGraphRequest' -ErrorAction SilentlyContinue
        }
    }
}
