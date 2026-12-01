# Remediation steps wait and re-read when a change has not shown yet. Tests use
# zero-second waits so the retries still run without slowing the suite.
$env:M365ASSESS_REMEDIATION_VERIFY_WAITS = '0,0'

# Invoke-RemediationVerify.Tests.ps1
# Pester tests for T-0109 — verify after apply.
# Asserts: a flipped finding marks the action applied and re-evaluates the
# finding; a still-failing check leaves the finding and records `failed` + an
# alert; single-check is preferred when supported and the section fallback is
# used otherwise; every verify writes an AuditEvent; no tenant writes.

#Requires -Module Pester
Set-StrictMode -Version Latest

Describe 'Invoke-RemediationVerify' {
    BeforeAll {
        . (Join-Path $PSScriptRoot '../../../portal/workers/M365Portal.Workers/Invoke-RemediationVerify.ps1')

        function New-Action {
            param([string]$Id = 'a1', [string]$CheckId = 'ENTRA-SECDEFAULT-001.1', [string]$Section = '')
            $action = [PSCustomObject]@{ id = $Id; checkId = $CheckId }
            if ($Section) { $action | Add-Member -NotePropertyName 'section' -NotePropertyValue $Section }
            return $action
        }

        $script:FindingStatus = 'Pass'
        $script:CollectCheckCalls = [System.Collections.Generic.List[string]]::new()
        $script:CollectSectionCalls = [System.Collections.Generic.List[string]]::new()
        $script:ActionUpdates = [System.Collections.Generic.List[object]]::new()
        $script:FindingUpdates = [System.Collections.Generic.List[object]]::new()
        $script:Audits = [System.Collections.Generic.List[object]]::new()
        $script:Alerts = [System.Collections.Generic.List[object]]::new()

        $script:CollectCheckSeam = {
            param($checkId)
            $script:CollectCheckCalls.Add([string]$checkId) | Out-Null
            return [PSCustomObject]@{ Id = 'f1'; CheckId = $checkId; Status = $script:FindingStatus }
        }
        $script:CollectSectionSeam = {
            param($section)
            $script:CollectSectionCalls.Add([string]$section) | Out-Null
            return @(
                [PSCustomObject]@{ Id = 'f-other'; CheckId = 'OTHER-001'; Status = 'Fail' },
                [PSCustomObject]@{ Id = 'f1'; CheckId = 'ENTRA-SECDEFAULT-001.2'; Status = $script:FindingStatus }
            )
        }
        $script:UpdateActionSeam = { param($id, $update) $script:ActionUpdates.Add([PSCustomObject]@{ id = $id; update = $update }) | Out-Null }
        $script:UpdateFindingSeam = { param($id, $update) $script:FindingUpdates.Add([PSCustomObject]@{ id = $id; update = $update }) | Out-Null }
        $script:AuditSeam = { param($event) $script:Audits.Add($event) | Out-Null }
        $script:AlertSeam = { param($event) $script:Alerts.Add($event) | Out-Null }
    }

    BeforeEach {
        $script:FindingStatus = 'Pass'
        $script:CollectCheckCalls.Clear()
        $script:CollectSectionCalls.Clear()
        $script:ActionUpdates.Clear()
        $script:FindingUpdates.Clear()
        $script:Audits.Clear()
        $script:Alerts.Clear()
    }

    It 'flips the action to applied and re-evaluates the finding when the check now passes' {
        $result = Invoke-RemediationVerify `
            -Action (New-Action) -TenantId 't1' -SingleCheckSupported:$true -Actor 'user-1' `
            -CollectCheck $script:CollectCheckSeam -CollectSection $script:CollectSectionSeam `
            -UpdateAction $script:UpdateActionSeam -UpdateFinding $script:UpdateFindingSeam `
            -WriteAudit $script:AuditSeam -RaiseAlert $script:AlertSeam

        $result.Strategy | Should -Be 'single-check'
        $result.Passed | Should -BeTrue
        $result.ActionState | Should -Be 'applied'
        $result.ReEvaluated | Should -BeTrue
        $result.Alerted | Should -BeFalse

        $script:ActionUpdates.Count | Should -Be 1
        $script:ActionUpdates[0].update.state | Should -Be 'applied'
        $script:FindingUpdates.Count | Should -Be 1
        $script:FindingUpdates[0].update.status | Should -Be 'Pass'
        $script:Audits.Count | Should -Be 1
        $script:Audits[0].action | Should -Be 'remediation.verify'
        $script:Audits[0].result | Should -Be 'success'
        $script:Alerts.Count | Should -Be 0
    }

    It 'leaves the finding and records failed + an alert when the check still fails' {
        $script:FindingStatus = 'Fail'

        $result = Invoke-RemediationVerify `
            -Action (New-Action) -TenantId 't1' -SingleCheckSupported:$true `
            -CollectCheck $script:CollectCheckSeam -CollectSection $script:CollectSectionSeam `
            -UpdateAction $script:UpdateActionSeam -UpdateFinding $script:UpdateFindingSeam `
            -WriteAudit $script:AuditSeam -RaiseAlert $script:AlertSeam

        $result.Passed | Should -BeFalse
        $result.ActionState | Should -Be 'failed'
        $result.Alerted | Should -BeTrue

        $script:ActionUpdates[0].update.state | Should -Be 'failed'
        $script:FindingUpdates.Count | Should -Be 0
        $script:Alerts.Count | Should -Be 1
        $script:Audits[0].result | Should -Be 'failure'
    }

    It 'uses the section re-run when single-check is not supported' {
        $result = Invoke-RemediationVerify `
            -Action (New-Action -Section 'Entra') -TenantId 't1' -SingleCheckSupported:$false `
            -CollectCheck $script:CollectCheckSeam -CollectSection $script:CollectSectionSeam `
            -UpdateAction $script:UpdateActionSeam -UpdateFinding $script:UpdateFindingSeam `
            -WriteAudit $script:AuditSeam -RaiseAlert $script:AlertSeam

        $result.Strategy | Should -Be 'section'
        $script:CollectSectionCalls | Should -Contain 'Entra'
        $script:CollectCheckCalls.Count | Should -Be 0
        # Matched by registry key (sub-number stripped), so the finding still resolves.
        $result.FindingStatus | Should -Be 'Pass'
        $result.ReEvaluated | Should -BeTrue
    }

    It 'honours the single-check support probe seam' {
        $probe = { param($checkId) return $false }
        $result = Invoke-RemediationVerify `
            -Action (New-Action -Section 'Entra') -TenantId 't1' `
            -TestSingleCheckSupport $probe `
            -CollectCheck $script:CollectCheckSeam -CollectSection $script:CollectSectionSeam `
            -UpdateAction $script:UpdateActionSeam -UpdateFinding $script:UpdateFindingSeam `
            -WriteAudit $script:AuditSeam -RaiseAlert $script:AlertSeam

        $result.Strategy | Should -Be 'section'
    }

    It 'leaves the action alone when the finding cannot be re-collected (T-0974)' {
        $emptySection = { param($section) return @() }
        $result = Invoke-RemediationVerify `
            -Action (New-Action -Section 'Entra') -TenantId 't1' -SingleCheckSupported:$false `
            -CollectCheck $script:CollectCheckSeam -CollectSection $emptySection `
            -UpdateAction $script:UpdateActionSeam -UpdateFinding $script:UpdateFindingSeam `
            -WriteAudit $script:AuditSeam -RaiseAlert $script:AlertSeam

        # Not being able to look says nothing about the remediation.
        $result.Passed | Should -BeFalse
        $result.Unavailable | Should -BeTrue
        $result.ActionState | Should -Be 'unchanged'
        $result.Reason | Should -Match '^verify-unavailable: no finding for'
        $script:ActionUpdates.Count | Should -Be 0
        $script:Alerts.Count | Should -Be 0
        $script:Audits.Count | Should -Be 1
    }

    It 'reports why when the re-collection itself fails (T-0974)' {
        $broken = { param($section) throw 'Failed to connect ExchangeOnline' }
        $result = Invoke-RemediationVerify `
            -Action (New-Action -Section 'Email') -TenantId 't1' -SingleCheckSupported:$false `
            -CollectCheck $script:CollectCheckSeam -CollectSection $broken `
            -UpdateAction $script:UpdateActionSeam -UpdateFinding $script:UpdateFindingSeam `
            -WriteAudit $script:AuditSeam -RaiseAlert $script:AlertSeam

        $result.Unavailable | Should -BeTrue
        $result.Reason | Should -Be 'verify-unavailable: section re-collection failed: Failed to connect ExchangeOnline'
        $script:ActionUpdates.Count | Should -Be 0
        $script:Alerts.Count | Should -Be 0
    }

    It 'fails fast when neither a collector nor a section is available' {
        $action = New-Action
        {
            Invoke-RemediationVerify -Action $action -TenantId 't1' -SingleCheckSupported:$false `
                -CollectCheck $script:CollectCheckSeam -CollectSection $script:CollectSectionSeam `
                -UpdateAction $script:UpdateActionSeam -WriteAudit $script:AuditSeam
        } | Should -Throw -ExceptionType ([System.InvalidOperationException])
    }
}

Describe 'Verify section re-collection helpers (T-0974)' {
    BeforeAll {
        . (Join-Path $PSScriptRoot '../../../portal/workers/M365Portal.Workers/Invoke-RemediationVerify.ps1')
    }

    Context 'Get-VerifyCollectedFinding' {
        BeforeEach {
            # The assessment writes into a timestamped subfolder of the output folder.
            $script:collectRoot = Join-Path $TestDrive ("recollect-{0}" -f [guid]::NewGuid())
            $script:runFolder = Join-Path $script:collectRoot 'Assessment_20261128_000000_tenant'
            New-Item -Path $script:runFolder -ItemType Directory -Force | Out-Null
        }

        It 'reads findings from every CSV that has CheckId and Status columns' {
            @(
                [PSCustomObject]@{ Category = 'Org'; Setting = 'MailTips'; CurrentValue = 'True'; Status = 'Pass'; CheckId = 'EXO-MAILTIPS-001.2' }
                [PSCustomObject]@{ Category = 'Org'; Setting = 'External tag'; CurrentValue = 'False'; Status = 'Warning'; CheckId = 'EXO-EXTTAG-001.1' }
            ) | Export-Csv -LiteralPath (Join-Path $script:runFolder '11b-EXO-Security-Config.csv')
            @(
                [PSCustomObject]@{ Setting = 'Safe Links'; CurrentValue = 'False'; Status = 'Fail'; CheckId = 'DEFENDER-SAFELINKS-001.3' }
            ) | Export-Csv -LiteralPath (Join-Path $script:runFolder '18b-Defender-Security-Config.csv')

            $findings = @(Get-VerifyCollectedFinding -OutputFolder $script:collectRoot)
            $findings.Count | Should -Be 3
            $mailTips = $findings | Where-Object { $_.CheckId -eq 'EXO-MAILTIPS-001.2' }
            $mailTips.Status | Should -Be 'Pass'
            $mailTips.Setting | Should -Be 'MailTips'
            $mailTips.Source | Should -Be '11b-EXO-Security-Config.csv'
        }

        It 'ignores CSVs that are not findings and rows with no check id' {
            @([PSCustomObject]@{ DisplayName = 'Someone'; Mailbox = 'x' }) |
                Export-Csv -LiteralPath (Join-Path $script:runFolder '09-Mailbox-Summary.csv')
            @(
                [PSCustomObject]@{ Setting = 'Sentinel row'; Status = 'Info'; CheckId = '' }
                [PSCustomObject]@{ Setting = 'Real row'; Status = 'Pass'; CheckId = 'EXO-OWA-001.1' }
            ) | Export-Csv -LiteralPath (Join-Path $script:runFolder '11b-EXO-Security-Config.csv')

            $findings = @(Get-VerifyCollectedFinding -OutputFolder $script:collectRoot)
            $findings.Count | Should -Be 1
            $findings[0].CheckId | Should -Be 'EXO-OWA-001.1'
        }

        It 'returns nothing for a folder that does not exist' {
            @(Get-VerifyCollectedFinding -OutputFolder (Join-Path $TestDrive 'no-such-folder')).Count | Should -Be 0
        }

        It 'feeds Select-VerifyFinding: the exact sub-numbered id wins over a sibling' {
            @(
                [PSCustomObject]@{ Setting = 'All tips'; Status = 'Pass'; CheckId = 'EXO-MAILTIPS-001.1' }
                [PSCustomObject]@{ Setting = 'External tips'; Status = 'Warning'; CheckId = 'EXO-MAILTIPS-001.2' }
            ) | Export-Csv -LiteralPath (Join-Path $script:runFolder '11b-EXO-Security-Config.csv')

            $findings = @(Get-VerifyCollectedFinding -OutputFolder $script:collectRoot)
            (Select-VerifyFinding -Findings $findings -CheckId 'EXO-MAILTIPS-001.2').Status | Should -Be 'Warning'
        }
    }

    Context 'New-VerifyRunContext' {
        It 'builds the context Invoke-WorkerAssessment reads: tenant, one section, the resolved credential' {
            $auth = @{ Method = 'Certificate'; ClientId = 'app-1'; CertificateThumbprint = 'ABC'; M365Environment = 'commercial' }
            $context = New-VerifyRunContext -TenantId 'tenant-a' -Section 'Email' -Auth $auth

            $context.Tenant.TenantId | Should -Be 'tenant-a'
            $context.Scope.Sections | Should -Be @('Email')
            $context.Scope.QuickScan | Should -BeFalse
            $context.Auth.ClientId | Should -Be 'app-1'
            $context.Auth.CertificateThumbprint | Should -Be 'ABC'
            $context.Auth.M365Environment | Should -Be 'commercial'
            # Every key the assessment mapper reads exists, so strict mode cannot trip on one.
            foreach ($key in 'Certificate', 'CertificatePath', 'CertificatePassword', 'ClientSecret', 'UserPrincipalName', 'ManagedIdentity', 'UseDeviceCode') {
                $context.Auth.PSObject.Properties.Name | Should -Contain $key
            }
            $context.Tenant.PSObject.Properties.Name | Should -Contain 'DefaultDomain'
            $context.SharePointAdmin | Should -BeNullOrEmpty
        }

        It 'carries the app that may read the SharePoint admin site when the job names one (T-0988)' {
            $auth = @{ Method = 'Certificate'; ClientId = 'app-1'; CertificateThumbprint = 'ABC'; M365Environment = 'commercial' }
            $admin = @{ clientId = 'operator-app'; certificateThumbprint = 'OPERATORCERT' }
            $context = New-VerifyRunContext -TenantId 'tenant-a' -Section 'Collaboration' -Auth $auth -SharePointAdmin $admin

            $context.SharePointAdmin['clientId'] | Should -Be 'operator-app'
            $context.SharePointAdmin['certificateThumbprint'] | Should -Be 'OPERATORCERT'
        }
    }
}
