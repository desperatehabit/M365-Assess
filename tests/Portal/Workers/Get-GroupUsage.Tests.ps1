# Get-GroupUsage.Tests.ps1 — Unit tests for Get-GroupUsage (T-0270).

BeforeAll {
    $script:workerPath = Join-Path -Path $PSScriptRoot -ChildPath '../../../portal/workers/M365Portal.Workers/Get-GroupUsage.ps1'
    $script:entrypoint = Join-Path -Path $PSScriptRoot -ChildPath '../../../portal/workers/get-group-usage.ps1'
    . $script:workerPath
}

Describe 'Get-GroupUsage worker (T-0270)' {
    Context 'Worker and entrypoint files' {
        It 'ships the worker functions and the entrypoint' {
            Test-Path -LiteralPath $script:workerPath | Should -BeTrue
            Test-Path -LiteralPath $script:entrypoint | Should -BeTrue
            Get-Command Read-GroupUsageJob -ErrorAction SilentlyContinue | Should -Not -BeNullOrEmpty
            Get-Command Calculate-GroupUsage -ErrorAction SilentlyContinue | Should -Not -BeNullOrEmpty
            Get-Command Get-GroupUsage -ErrorAction SilentlyContinue | Should -Not -BeNullOrEmpty
        }
    }

    Context 'Read-GroupUsageJob' {
        It 'reads envelope and applies defaults' {
            $temp = New-TemporaryFile
            try {
                '{"tenantId":"tenant-abc"}' | Set-Content -LiteralPath $temp.FullName
                $job = Read-GroupUsageJob -Path $temp.FullName
                $job['TenantId'] | Should -Be 'tenant-abc'
                $job['InactiveDaysThreshold'] | Should -Be 90
            }
            finally {
                Remove-Item -LiteralPath $temp.FullName -Force -ErrorAction SilentlyContinue
            }
        }

        It 'reads custom inactiveDaysThreshold' {
            $temp = New-TemporaryFile
            try {
                '{"tenantId":"tenant-abc","inactiveDaysThreshold":180}' | Set-Content -LiteralPath $temp.FullName
                $job = Read-GroupUsageJob -Path $temp.FullName
                $job['InactiveDaysThreshold'] | Should -Be 180
            }
            finally {
                Remove-Item -LiteralPath $temp.FullName -Force -ErrorAction SilentlyContinue
            }
        }
    }

    Context 'Calculate-GroupUsage calculations' {
        It 'calculates ownerless, inactive, and guest metrics correctly' {
            $refDate = [datetime]'2026-09-26T12:00:00Z'
            $groups = @(
                [pscustomobject]@{
                    id               = 'grp-1'
                    displayName      = 'Active Group with Owners'
                    mail             = 'active@example.invalid'
                    groupType        = 'm365'
                    membershipCount  = 10
                    ownerCount       = 2
                    guestCount       = 0
                    lastActivityDate = '2026-09-20T00:00:00Z' # 6 days ago (active)
                },
                [pscustomobject]@{
                    id               = 'grp-2'
                    displayName      = 'Ownerless Group'
                    mail             = 'orphan@example.invalid'
                    groupType        = 'security'
                    membershipCount  = 5
                    ownerCount       = 0 # ownerless!
                    guestCount       = 2
                    lastActivityDate = '2026-09-10T00:00:00Z' # 16 days ago (active)
                },
                [pscustomobject]@{
                    id               = 'grp-3'
                    displayName      = 'Inactive Group'
                    mail             = 'stale@example.invalid'
                    groupType        = 'm365'
                    membershipCount  = 20
                    ownerCount       = 1
                    guestCount       = 3
                    lastActivityDate = '2026-05-01T00:00:00Z' # > 90 days ago (inactive!)
                }
            )

            $report = Calculate-GroupUsage -TenantId 'tenant-test' -InactiveDaysThreshold 90 -Groups $groups -ReferenceDate $refDate

            $report.tenantId | Should -Be 'tenant-test'
            $report.inactiveDaysThreshold | Should -Be 90
            $report.summary.totalGroups | Should -Be 3
            $report.summary.totalMembersCount | Should -Be 35
            $report.summary.totalGuestsCount | Should -Be 5
            $report.summary.ownerlessGroupsCount | Should -Be 1
            $report.summary.inactiveGroupsCount | Should -Be 1

            # Verify ownerless list
            $report.ownerlessGroups.Count | Should -Be 1
            $report.ownerlessGroups[0].id | Should -Be 'grp-2'
            $report.ownerlessGroups[0].displayName | Should -Be 'Ownerless Group'

            # Verify inactive list
            $report.inactiveGroups.Count | Should -Be 1
            $report.inactiveGroups[0].id | Should -Be 'grp-3'
            $report.inactiveGroups[0].displayName | Should -Be 'Inactive Group'
            $report.inactiveGroups[0].daysInactive | Should -BeGreaterThan 90

            # Verify guest metrics
            $report.guestMetrics.totalGuests | Should -Be 5
            $report.guestMetrics.groupsWithGuestsCount | Should -Be 2
            $report.guestMetrics.topGuestGroups.Count | Should -Be 2
            $report.guestMetrics.topGuestGroups[0].id | Should -Be 'grp-3'
            $report.guestMetrics.topGuestGroups[0].guestCount | Should -Be 3

            # T-1001: no synthetic membership history
            @($report.membershipGrowth).Count | Should -Be 0
            $report.activitySource | Should -Be 'provided'
        }

        It 'never invents membership history (T-1001)' {
            $groups = @(
                [pscustomobject]@{ id = 'g1'; displayName = 'G1'; membershipCount = 100; ownerCount = 1; guestCount = 0 }
            )
            $report = Calculate-GroupUsage -TenantId 'tenant-test' -Groups $groups -ReferenceDate ([datetime]'2026-09-26T12:00:00Z')
            @($report.membershipGrowth).Count | Should -Be 0
            $json = $report | ConvertTo-Json -Depth 6 -Compress
            $json | Should -Match '"membershipGrowth":\[\]'
            $json | Should -Not -Match '"memberCount":(85|90|96)\b'
        }

        It 'does not treat creation or renewal dates as activity (T-1001)' {
            $refDate = [datetime]'2026-09-26T12:00:00Z'
            $groups = @(
                [pscustomobject]@{
                    id              = 'old-but-unknown'
                    displayName     = 'Created long ago'
                    membershipCount = 3
                    ownerCount      = 1
                    guestCount      = 0
                    createdDateTime = '2020-01-01T00:00:00Z'
                    renewedDateTime = '2021-01-01T00:00:00Z'
                }
            )
            $report = Calculate-GroupUsage -TenantId 'tenant-test' -InactiveDaysThreshold 90 -Groups $groups -ReferenceDate $refDate
            $report.activitySource | Should -Be 'unavailable'
            $report.summary.inactiveGroupsCount | Should -BeNullOrEmpty
            @($report.inactiveGroups).Count | Should -Be 0
        }

        It 'does not count groups without an activity date as inactive when the report is available' {
            $refDate = [datetime]'2026-09-26T12:00:00Z'
            $groups = @(
                [pscustomobject]@{ id = 'a'; displayName = 'Stale'; membershipCount = 1; ownerCount = 1; lastActivityDate = '2026-01-01' }
                [pscustomobject]@{ id = 'b'; displayName = 'Security group'; membershipCount = 1; ownerCount = 1 }
            )
            $report = Calculate-GroupUsage -TenantId 'tenant-test' -Groups $groups -ReferenceDate $refDate -ActivitySource 'office365GroupsActivityReport'
            $report.summary.inactiveGroupsCount | Should -Be 1
            $report.inactiveGroups[0].id | Should -Be 'a'
        }
    }

    Context 'Get-GroupUsage Graph reads (T-1001)' {
        It 'follows @odata.nextLink past the first page of groups' {
            $script:calls = [System.Collections.Generic.List[string]]::new()
            $invoke = {
                param([string]$Uri)
                $script:calls.Add($Uri)
                if ($Uri -like '*page=2*') {
                    return [pscustomobject]@{
                        value = @(
                            [pscustomobject]@{ id = 'g-1000'; displayName = 'Group 1000'; groupTypes = @('Unified'); owners = @(); members = @() }
                        )
                    }
                }
                $first = foreach ($i in 1..999) {
                    [pscustomobject]@{ id = "g-$i"; displayName = "Group $i"; groupTypes = @(); owners = @([pscustomobject]@{ id = 'o' }); members = @() }
                }
                return [pscustomobject]@{
                    value             = @($first)
                    '@odata.nextLink' = 'https://graph.microsoft.com/v1.0/groups?page=2'
                }
            }
            $import = { param([string]$Uri) $null = $Uri; return @() }

            $report = Get-GroupUsage -TenantId 'tenant-test' -Invoke $invoke -ImportReport $import

            $script:calls.Count | Should -Be 2
            $script:calls[1] | Should -Be 'https://graph.microsoft.com/v1.0/groups?page=2'
            $report.summary.totalGroups | Should -Be 1000
            $report.ownerlessGroups.id | Should -Contain 'g-1000'
        }

        It 'uses the groups activity report for last activity and maps it by group id' {
            $invoke = {
                param([string]$Uri)
                $null = $Uri
                return [pscustomobject]@{
                    value = @(
                        [pscustomobject]@{ id = 'AAAA'; displayName = 'Quiet'; groupTypes = @('Unified'); owners = @([pscustomobject]@{ id = 'o' }); members = @() }
                        [pscustomobject]@{ id = 'bbbb'; displayName = 'Busy'; groupTypes = @('Unified'); owners = @([pscustomobject]@{ id = 'o' }); members = @() }
                    )
                }
            }
            $recent = (Get-Date).AddDays(-2).ToString('yyyy-MM-dd')
            $import = {
                param([string]$Uri)
                $Uri | Should -BeLike "*getOffice365GroupsActivityDetail*"
                return @(
                    [pscustomobject]@{ 'Group Id' = 'aaaa'; 'Last Activity Date' = '2020-01-01' }
                    [pscustomobject]@{ 'Group Id' = 'bbbb'; 'Last Activity Date' = $recent }
                )
            }.GetNewClosure()

            $report = Get-GroupUsage -TenantId 'tenant-test' -InactiveDaysThreshold 90 -Invoke $invoke -ImportReport $import

            $report.activitySource | Should -Be 'office365GroupsActivityReport'
            $report.summary.inactiveGroupsCount | Should -Be 1
            $report.inactiveGroups[0].id | Should -Be 'AAAA'
        }

        It 'reports activity as unavailable when no report row matches a group (concealed report names)' {
            $invoke = {
                param([string]$Uri)
                $null = $Uri
                return [pscustomobject]@{
                    value = @([pscustomobject]@{ id = 'g1'; displayName = 'G1'; groupTypes = @('Unified'); owners = @(); members = @() })
                }
            }
            $import = {
                param([string]$Uri)
                $null = $Uri
                return @([pscustomobject]@{ 'Group Id' = 'C0NCEALED0HASH'; 'Last Activity Date' = '2020-01-01' })
            }

            $report = Get-GroupUsage -TenantId 'tenant-test' -Invoke $invoke -ImportReport $import

            $report.activitySource | Should -Be 'unavailable'
            $report.summary.inactiveGroupsCount | Should -BeNullOrEmpty
        }

        It 'reports activity as unavailable (no inactive claim) when the activity report cannot be read' {
            $invoke = {
                param([string]$Uri)
                $null = $Uri
                return [pscustomobject]@{
                    value = @([pscustomobject]@{ id = 'g1'; displayName = 'G1'; groupTypes = @('Unified'); owners = @(); members = @() })
                }
            }
            $import = { param([string]$Uri) $null = $Uri; throw 'Forbidden' }

            $report = Get-GroupUsage -TenantId 'tenant-test' -Invoke $invoke -ImportReport $import

            $report.activitySource | Should -Be 'unavailable'
            $report.summary.inactiveGroupsCount | Should -BeNullOrEmpty
            @($report.inactiveGroups).Count | Should -Be 0
            @($report.membershipGrowth).Count | Should -Be 0
        }
    }
}

