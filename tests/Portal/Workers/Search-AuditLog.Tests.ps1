#Requires -Module Pester

BeforeAll {
    $workerLib = Join-Path -Path $PSScriptRoot -ChildPath '../../../portal/workers/M365Portal.Workers/Search-AuditLog.ps1'
    . $workerLib
}

Describe 'Search-AuditLog row mapping' {
    It 'maps a directory audit that an app initiated, with no user' {
        $entry = @{
            activityDisplayName = 'Update service principal'
            activityDateTime    = '2026-11-30T10:00:00Z'
            result              = 'success'
            initiatedBy         = @{ user = $null; app = @{ displayName = 'Provisioning Service' } }
            targetResources     = @(@{ displayName = 'Contoso App' })
        }

        $row = ConvertFrom-GraphDirectoryAudit -Entry $entry

        $row.Workload | Should -Be 'Directory'
        $row.Activity | Should -Be 'Update service principal'
        $row.Result | Should -Be 'success'
        $row.Timestamp | Should -Be '2026-11-30T10:00:00Z'
    }

    It 'maps a directory audit with no initiator at all' {
        $entry = @{
            activityDisplayName = 'Expire token'
            activityDateTime    = '2026-11-30T08:00:00Z'
            result              = 'success'
            initiatedBy         = $null
        }

        { ConvertFrom-GraphDirectoryAudit -Entry $entry } | Should -Not -Throw
    }

    It 'writes dates the Graph SDK already parsed as UTC ISO 8601' {
        $when = [datetime]::new(2026, 11, 30, 16, 31, 20, [System.DateTimeKind]::Utc)

        $directory = ConvertFrom-GraphDirectoryAudit -Entry @{ activityDisplayName = 'Add group'; activityDateTime = $when }
        $signIn = ConvertFrom-GraphSignIn -Entry @{ userPrincipalName = 'user@example.invalid'; createdDateTime = $when }

        $directory.Timestamp | Should -Be '2026-11-30T16:31:20Z'
        $signIn.Timestamp | Should -Be '2026-11-30T16:31:20Z'
    }

    It 'reads a missing property of a missing parent as null' {
        Get-AuditSearchPropertyValue -Item $null -Name 'user' | Should -BeNullOrEmpty
    }
}
