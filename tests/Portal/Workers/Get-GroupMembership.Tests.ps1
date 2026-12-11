#Requires -Module Pester

BeforeAll {
    $workerLib = Join-Path -Path $PSScriptRoot -ChildPath '../../../portal/workers/M365Portal.Workers/Get-GroupMembership.ps1'
    . $workerLib

    if (-not (Get-Command -Name Invoke-MgGraphRequest -ErrorAction SilentlyContinue)) {
        function global:Invoke-MgGraphRequest {
            param([string]$Method, [string]$Uri, [hashtable]$Headers)
            throw "Invoke-MgGraphRequest should be mocked in unit tests ($Method $Uri, $($Headers.Count) headers)"
        }
    }

    $script:groupId = '22222222-2222-2222-2222-222222222222'
}

Describe 'Get-GroupMembership' {
    It 'returns owners and members with their kind and sign-in name' {
        Mock Invoke-MgGraphRequest {
            return @{
                value = @(
                    @{
                        '@odata.type'     = '#microsoft.graph.user'
                        id                = 'owner-1'
                        displayName       = 'Olive Owner'
                        userPrincipalName = 'olive@contoso.com'
                    }
                )
            }
        } -ParameterFilter { $Uri -like "/v1.0/groups/$($script:groupId)/owners?*" }

        Mock Invoke-MgGraphRequest {
            return @{
                value = @(
                    @{
                        '@odata.type'     = '#microsoft.graph.user'
                        id                = 'member-1'
                        displayName       = 'Mia Member'
                        userPrincipalName = 'mia@contoso.com'
                        mail              = 'mia@contoso.com'
                    }
                    @{
                        '@odata.type' = '#microsoft.graph.group'
                        id            = 'nested-1'
                        displayName   = 'Nested Group'
                    }
                )
            }
        } -ParameterFilter { $Uri -like "/v1.0/groups/$($script:groupId)/members?*" }

        $result = Get-GroupMembership -TenantId 'tenant-1' -GroupId $script:groupId

        $result.tenantId | Should -Be 'tenant-1'
        $result.groupId | Should -Be $script:groupId
        $result.ownerCount | Should -Be 1
        $result.owners[0].displayName | Should -Be 'Olive Owner'
        $result.owners[0].userPrincipalName | Should -Be 'olive@contoso.com'
        $result.membershipCount | Should -Be 2
        $result.members[0].type | Should -Be 'user'
        $result.members[1].type | Should -Be 'group'
        $result.members[1].userPrincipalName | Should -BeNullOrEmpty
        $result.membersTruncated | Should -BeFalse
        $result.ownersTruncated | Should -BeFalse
    }

    It 'stops at the row limit and reports the full count' {
        Mock Invoke-MgGraphRequest {
            return @{ value = @() }
        } -ParameterFilter { $Uri -like "/v1.0/groups/$($script:groupId)/owners?*" }

        Mock Invoke-MgGraphRequest {
            return @{
                value             = @(
                    @{ '@odata.type' = '#microsoft.graph.user'; id = 'm1'; displayName = 'One' }
                    @{ '@odata.type' = '#microsoft.graph.user'; id = 'm2'; displayName = 'Two' }
                )
                '@odata.nextLink' = 'https://graph.microsoft.com/v1.0/next-page'
            }
        } -ParameterFilter { $Uri -like "/v1.0/groups/$($script:groupId)/members?*" }

        Mock Invoke-MgGraphRequest { return 57 } -ParameterFilter {
            $Uri -eq "/v1.0/groups/$($script:groupId)/members/`$count" -and $Headers.ConsistencyLevel -eq 'eventual'
        }

        $result = Get-GroupMembership -TenantId 'tenant-1' -GroupId $script:groupId -Top 2

        @($result.members).Count | Should -Be 2
        $result.membersTruncated | Should -BeTrue
        $result.membershipCount | Should -Be 57
        @($result.owners).Count | Should -Be 0
        $result.ownerCount | Should -Be 0
        Should -Invoke Invoke-MgGraphRequest -Times 0 -ParameterFilter { $Uri -eq 'https://graph.microsoft.com/v1.0/next-page' }
    }

    It 'still returns the rows when the count cannot be read' {
        Mock Invoke-MgGraphRequest {
            return @{ value = @() }
        } -ParameterFilter { $Uri -like "/v1.0/groups/$($script:groupId)/owners?*" }

        Mock Invoke-MgGraphRequest {
            return @{
                value             = @(@{ '@odata.type' = '#microsoft.graph.user'; id = 'm1'; displayName = 'One' })
                '@odata.nextLink' = 'https://graph.microsoft.com/v1.0/next-page'
            }
        } -ParameterFilter { $Uri -like "/v1.0/groups/$($script:groupId)/members?*" }

        Mock Invoke-MgGraphRequest { throw 'Request_UnsupportedQuery' } -ParameterFilter { $Uri -like '*/$count' }

        $result = Get-GroupMembership -TenantId 'tenant-1' -GroupId $script:groupId -Top 1

        @($result.members).Count | Should -Be 1
        $result.membersTruncated | Should -BeTrue
        $result.membershipCount | Should -BeNullOrEmpty
    }

    It 'rejects a group id that is not a GUID before calling Graph' {
        Mock Invoke-MgGraphRequest { throw 'Should not call Graph' }

        { Get-GroupMembership -TenantId 'tenant-1' -GroupId "abc/members?`$top=1" } | Should -Throw

        Should -Invoke Invoke-MgGraphRequest -Times 0
    }
}

Describe 'Read-GroupMembershipJob' {
    It 'reads the tenant, group and limit from the job file' {
        $jobPath = Join-Path -Path $TestDrive -ChildPath 'job.json'
        @{ tenantId = 'tenant-1'; groupId = $script:groupId; top = 50 } | ConvertTo-Json | Set-Content -LiteralPath $jobPath

        $job = Read-GroupMembershipJob -Path $jobPath

        $job['TenantId'] | Should -Be 'tenant-1'
        $job['GroupId'] | Should -Be $script:groupId
        $job['Top'] | Should -Be 50
    }

    It 'fails when the group id is missing' {
        $jobPath = Join-Path -Path $TestDrive -ChildPath 'job-no-group.json'
        @{ tenantId = 'tenant-1' } | ConvertTo-Json | Set-Content -LiteralPath $jobPath

        { Read-GroupMembershipJob -Path $jobPath } | Should -Throw "*missing mandatory 'groupId'*"
    }
}

AfterAll {
    Remove-Item -Path 'Function:\Invoke-MgGraphRequest' -ErrorAction SilentlyContinue
}
