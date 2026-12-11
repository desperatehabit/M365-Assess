#Requires -Module Pester

BeforeAll {
    $workerLib = Join-Path -Path $PSScriptRoot -ChildPath '../../../portal/workers/M365Portal.Workers/Get-AuditDirectory.ps1'
    . $workerLib

    if (-not (Get-Command -Name Invoke-MgGraphRequest -ErrorAction SilentlyContinue)) {
        function global:Invoke-MgGraphRequest {
            param([string]$Method, [string]$Uri)
            throw "Invoke-MgGraphRequest should be mocked in unit tests ($Method $Uri)"
        }
    }
}

Describe 'Get-AuditDirectory' {
    Context 'who initiated an event' {
        It 'names the app when the event has no initiating user' {
            Mock Invoke-MgGraphRequest {
                return @{
                    value = @(
                        @{
                            activityDisplayName = 'Update service principal'
                            activityDateTime    = '2026-11-30T10:00:00Z'
                            result              = 'success'
                            initiatedBy         = @{ user = $null; app = @{ displayName = 'Microsoft Graph PowerShell' } }
                            targetResources     = @(@{ displayName = 'Contoso App'; id = 'sp-1' })
                        }
                    )
                }
            }

            $result = Get-AuditDirectory -TenantId 'tenant-a'

            $result.totalCount | Should -Be 1
            $result.entries[0].InitiatedBy | Should -Be 'Microsoft Graph PowerShell'
            $result.entries[0].Target | Should -Be 'Contoso App'
            $result.entries[0].Result | Should -Be 'success'
        }

        It 'reports System when the event names neither a user nor an app' {
            Mock Invoke-MgGraphRequest {
                return @{
                    value = @(
                        @{
                            activityDisplayName = 'Synchronise directory'
                            activityDateTime    = '2026-11-30T09:00:00Z'
                            result              = 'success'
                            initiatedBy         = $null
                            targetResources     = @()
                        }
                        @{
                            activityDisplayName = 'Expire token'
                            activityDateTime    = '2026-11-30T08:00:00Z'
                            result              = 'success'
                            initiatedBy         = @{ user = $null; app = $null }
                        }
                    )
                }
            }

            $result = Get-AuditDirectory -TenantId 'tenant-a'

            $result.totalCount | Should -Be 2
            $result.entries[0].InitiatedBy | Should -Be 'System'
            $result.entries[1].InitiatedBy | Should -Be 'System'
            $result.entries[1].Target | Should -Be ''
        }

        It 'names the user when there is one' {
            Mock Invoke-MgGraphRequest {
                return [pscustomobject]@{
                    value = @(
                        [pscustomobject]@{
                            activityDisplayName = 'Add member to group'
                            activityDateTime    = '2026-11-30T11:00:00Z'
                            result              = 'success'
                            initiatedBy         = [pscustomobject]@{
                                user = [pscustomobject]@{ userPrincipalName = 'admin@example.invalid' }
                                app  = $null
                            }
                            targetResources     = @(
                                [pscustomobject]@{ userPrincipalName = 'user@example.invalid'; displayName = $null; id = 'u-1' }
                            )
                        }
                    )
                }
            }

            $result = Get-AuditDirectory -TenantId 'tenant-a'

            $result.entries[0].InitiatedBy | Should -Be 'admin@example.invalid'
            $result.entries[0].Target | Should -Be 'user@example.invalid'
        }
    }

    Context 'filters and order' {
        It 'sends the category and date window to Graph and returns newest first' {
            $script:requested = [System.Collections.Generic.List[string]]::new()
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri)
                $script:requested.Add([string]$Uri)
                return @{
                    value = @(
                        @{ activityDisplayName = 'Older'; activityDateTime = '2026-09-02T00:00:00Z'; result = 'success' }
                        @{ activityDisplayName = 'Newer'; activityDateTime = '2026-09-20T00:00:00Z'; result = 'failure' }
                    )
                }
            }

            $params = @{
                TenantId  = 'tenant-a'
                Category  = 'usermanagement'
                StartDate = '2026-09-01T00:00:00Z'
                EndDate   = '2026-09-28T00:00:00Z'
            }
            $result = Get-AuditDirectory @params

            $result.category | Should -Be 'UserManagement'
            $result.entries[0].Activity | Should -Be 'Newer'
            $result.entries[1].Activity | Should -Be 'Older'
            $decoded = [uri]::UnescapeDataString($script:requested[0])
            $decoded | Should -Match "category eq 'UserManagement'"
            $decoded | Should -Match 'activityDateTime ge 2026-09-01T00:00:00Z'
            $decoded | Should -Match 'activityDateTime le 2026-09-28T00:00:00Z'
        }

        It 'asks for newest first and stops paging once it has enough entries' {
            $script:requested = [System.Collections.Generic.List[string]]::new()
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri)
                $script:requested.Add([string]$Uri)
                return @{
                    value             = @(
                        @{ activityDisplayName = 'One'; activityDateTime = '2026-09-20T00:00:00Z' }
                        @{ activityDisplayName = 'Two'; activityDateTime = '2026-09-19T00:00:00Z' }
                    )
                    '@odata.nextLink' = 'https://graph.microsoft.com/v1.0/next-page'
                }
            }

            $result = Get-AuditDirectory -TenantId 'tenant-a' -Top 2

            $result.totalCount | Should -Be 2
            $script:requested.Count | Should -Be 1
            [uri]::UnescapeDataString($script:requested[0]) | Should -Match '\$orderby=activityDateTime desc'
        }

        It 'writes a date the Graph SDK already parsed as UTC ISO 8601' {
            Mock Invoke-MgGraphRequest {
                return @{
                    value = @(
                        @{
                            activityDisplayName = 'Add group'
                            activityDateTime    = [datetime]::new(2026, 11, 30, 16, 31, 20, [System.DateTimeKind]::Utc)
                        }
                    )
                }
            }

            $result = Get-AuditDirectory -TenantId 'tenant-a'

            $result.entries[0].Timestamp | Should -Be '2026-11-30T16:31:20Z'
        }

        It 'rejects an end date before the start date without calling Graph' {
            Mock Invoke-MgGraphRequest { throw 'Should not call Graph' }

            { Get-AuditDirectory -TenantId 'tenant-a' -StartDate '2026-09-28' -EndDate '2026-09-01' } | Should -Throw

            Should -Invoke Invoke-MgGraphRequest -Times 0
        }
    }
}

AfterAll {
    Remove-Item -Path 'Function:\Invoke-MgGraphRequest' -ErrorAction SilentlyContinue
}
