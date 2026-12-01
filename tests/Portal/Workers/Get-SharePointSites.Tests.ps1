BeforeAll {
    $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
    $script:worker = Join-Path $script:repoRoot 'portal/workers/M365Portal.Workers/Get-SharePointSites.ps1'
    $script:entrypoint = Join-Path $script:repoRoot 'portal/workers/get-sharepoint-sites.ps1'

    function global:Invoke-MgGraphRequest {
        param($Method, $Uri, $Body)
    }

    . $script:worker

    # The Graph SDK parses timestamps into DateTime values, so fixtures do the same.
    function script:Get-GraphTime([string]$Iso) {
        return [datetime]::Parse($Iso, [cultureinfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::AdjustToUniversal)
    }

    # Mirrors Graph's answers for the request shapes T-0963 found live: site has no
    # sharingCapability or sensitivityLabel, and there is no /sites/{id}/team segment.
    function script:Assert-GraphSiteRequest([string]$Uri) {
        if ($Uri -match '^/v1\.0/sites/getAllSites' -and $Uri -match 'sharingCapability|sensitivityLabel') {
            throw "Response status code does not indicate success: BadRequest (Bad Request). Parsing OData Select and Expand failed: Could not find a property on type 'microsoft.graph.site'."
        }
        if ($Uri -match '^/v1\.0/sites/[^/?]+/team') {
            throw "Response status code does not indicate success: BadRequest (Bad Request). Resource not found for the segment 'team'."
        }
    }
}

Describe 'Get-SharePointSites worker (T-0482)' {

    Context 'the worker files' {
        It 'ships the worker functions and the entrypoint' {
            Test-Path -LiteralPath $script:worker | Should -BeTrue
            Test-Path -LiteralPath $script:entrypoint | Should -BeTrue
            (Get-Command Get-SharePointSites -CommandType Function) | Should -Not -BeNullOrEmpty
            (Get-Command Read-SharePointSitesJob -CommandType Function) | Should -Not -BeNullOrEmpty
            (Get-Command ConvertTo-SharePointSiteRow -CommandType Function) | Should -Not -BeNullOrEmpty
            (Get-Command Test-SharePointSiteFilter -CommandType Function) | Should -Not -BeNullOrEmpty
            (Get-Command Get-SharePointGroupSiteMap -CommandType Function) | Should -Not -BeNullOrEmpty
        }

        It 'is read-only: issues GET requests and no POST/DELETE/PATCH' {
            $source = Get-Content -LiteralPath $script:worker -Raw
            $source | Should -Match 'Invoke-MgGraphRequest -Method GET'
            $source | Should -Not -Match '-Method POST'
            $source | Should -Not -Match '-Method DELETE'
            $source | Should -Not -Match '-Method PATCH'
            $source | Should -Not -Match 'Invoke-Expression'
        }

        It 'entrypoint delegates to the handler and emits JSON' {
            $entrySource = Get-Content -LiteralPath $script:entrypoint -Raw
            $entrySource | Should -Match 'Get-SharePointSites\.ps1'
            $entrySource | Should -Match 'Read-SharePointSitesJob -Path'
            $entrySource | Should -Match 'Get-SharePointSites @invokeParams'
            $entrySource | Should -Match 'ConvertTo-Json'
        }
    }

    Context 'Get-SharePointSites live mapping and filters' {
        BeforeEach {
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                Assert-GraphSiteRequest -Uri $Uri
                if ($Uri -like '/v1.0/sites/getAllSites*') {
                    # The real microsoft.graph.site shape for the selected fields (T-0963).
                    return @{
                        value = @(
                            @{
                                id = 'contoso.sharepoint.com,1111,aaaa'
                                displayName = 'Team Alpha'
                                webUrl = 'https://contoso.sharepoint.com/sites/alpha'
                                createdDateTime = Get-GraphTime '2026-01-10T00:00:00Z'
                                lastModifiedDateTime = Get-GraphTime '2026-09-01T00:00:00Z'
                                isPersonalSite = $false
                            }
                            @{
                                id = 'contoso.sharepoint.com,2222,bbbb'
                                displayName = 'Comm Beta'
                                webUrl = 'https://contoso.sharepoint.com/sites/beta'
                                createdDateTime = Get-GraphTime '2026-02-10T00:00:00Z'
                                lastModifiedDateTime = Get-GraphTime '2026-06-01T00:00:00Z'
                                isPersonalSite = $false
                            }
                            @{
                                id = 'contoso.sharepoint.com,3333,cccc'
                                displayName = 'Team Gamma'
                                webUrl = 'https://contoso.sharepoint.com/sites/gamma'
                                createdDateTime = Get-GraphTime '2026-03-10T00:00:00Z'
                                lastModifiedDateTime = Get-GraphTime '2026-01-15T00:00:00Z'
                                isPersonalSite = $false
                            }
                            @{
                                id = 'contoso-my.sharepoint.com,4444,dddd'
                                displayName = 'Personal Delta'
                                webUrl = 'https://contoso-my.sharepoint.com/personal/delta'
                                createdDateTime = Get-GraphTime '2026-04-10T00:00:00Z'
                                lastModifiedDateTime = Get-GraphTime '2026-05-01T00:00:00Z'
                                isPersonalSite = $true
                            }
                        )
                    }
                }
                if ($Uri.StartsWith('/v1.0/groups?')) {
                    return @{
                        value = @(
                            @{ id = 'group-alpha'; assignedLabels = @(@{ labelId = 'l-1'; displayName = 'General' }) }
                            @{ id = 'group-gamma'; assignedLabels = @(@{ labelId = 'l-2'; displayName = 'Confidential' }) }
                            @{ id = 'group-unlabeled'; assignedLabels = @() }
                            @{ id = 'group-noprovision'; assignedLabels = @() }
                        )
                    }
                }
                if ($Uri -like '/v1.0/groups/*/sites/root*') {
                    switch -Wildcard ($Uri) {
                        '*/group-alpha/*' { return @{ id = 'CONTOSO.sharepoint.com,1111,AAAA' } }
                        '*/group-gamma/*' { return @{ id = 'contoso.sharepoint.com,3333,cccc' } }
                        '*/group-unlabeled/*' { return @{ id = 'contoso.sharepoint.com,9999,zzzz' } }
                        default { throw 'Response status code does not indicate success: NotFound (Not Found).' }
                    }
                }
                if ($Uri -like '/v1.0/sites/*/drive*') {
                    switch -Wildcard ($Uri) {
                        '*,1111,*' {
                            return @{
                                quota = @{ used = 5368709120; total = 10737418240 }
                                owner = @{ user = @{ displayName = 'Owner One'; email = 'owner1@example.invalid' } }
                            }
                        }
                        '*,2222,*' {
                            return @{
                                quota = @{ used = 1073741824; total = 10737418240 }
                                owner = @{ user = @{ displayName = 'Owner Two'; email = 'owner2@example.invalid' } }
                            }
                        }
                        default {
                            return @{
                                quota = @{ used = 9663676416; total = 10737418240 }
                                owner = @{ group = @{ id = 'group-gamma'; displayName = 'Team Gamma Owners' } }
                            }
                        }
                    }
                }
                return @{}
            }
        }

        It 'returns the §3.1 columns and excludes personal sites' {
            $result = Get-SharePointSites -TenantId 'tenant-test'
            $result.tenantId | Should -Be 'tenant-test'
            $result.totalCount | Should -Be 3
            $result.items.Count | Should -Be 3
            $result.nextCursor | Should -BeNullOrEmpty

            $alpha = $result.items | Where-Object { $_.name -eq 'Team Alpha' }
            $alpha.url | Should -Be 'https://contoso.sharepoint.com/sites/alpha'
            $alpha.type | Should -Be 'team'
            $alpha.owners | Should -Contain 'owner1@example.invalid'
            $alpha.storageUsedMB | Should -Be 5120
            $alpha.storageAllocatedMB | Should -Be 10240
            $alpha.storageUsedPercent | Should -Be 50
            $alpha.lastActivity | Should -Be '2026-09-01T00:00:00Z'
            $alpha.sensitivity | Should -Be 'General'
            $alpha.sharing | Should -Be ''

            $beta = $result.items | Where-Object { $_.name -eq 'Comm Beta' }
            $beta.type | Should -Be 'communication'
            $beta.sensitivity | Should -Be ''
            $beta.storageUsedPercent | Should -Be 10

            $gamma = $result.items | Where-Object { $_.name -eq 'Team Gamma' }
            $gamma.type | Should -Be 'team'
            $gamma.storageUsedMB | Should -Be 9216
            $gamma.storageUsedPercent | Should -Be 90
            $gamma.sensitivity | Should -Be 'Confidential'
        }

        It 'selects only properties microsoft.graph.site has (T-0963)' {
            $null = Get-SharePointSites -TenantId 'tenant-test'
            Should -Invoke Invoke-MgGraphRequest -Times 1 -Exactly -ParameterFilter {
                $Uri -like '/v1.0/sites/getAllSites*' -and $Uri -notmatch 'sharingCapability|sensitivityLabel'
            }
            Should -Invoke Invoke-MgGraphRequest -Times 0 -Exactly -ParameterFilter { $Uri -match '/team' }
        }

        It 'reads team sites and labels from Microsoft 365 groups in one listing' {
            $null = Get-SharePointSites -TenantId 'tenant-test'
            Should -Invoke Invoke-MgGraphRequest -Times 1 -Exactly -ParameterFilter {
                $Uri.StartsWith('/v1.0/groups?') -and $Uri -match "groupTypes/any\(c:c eq 'Unified'\)" -and $Uri -match 'assignedLabels'
            }
        }

        It 'emits lastActivity as ISO 8601 UTC whatever the culture' {
            $saved = [cultureinfo]::CurrentCulture
            try {
                [cultureinfo]::CurrentCulture = [cultureinfo]::GetCultureInfo('de-DE')
                $result = Get-SharePointSites -TenantId 'tenant-test'
            }
            finally {
                [cultureinfo]::CurrentCulture = $saved
            }
            ($result.items | Where-Object { $_.name -eq 'Comm Beta' }).lastActivity | Should -Be '2026-06-01T00:00:00Z'
        }

        It 'filters by type' {
            $team = Get-SharePointSites -TenantId 'tenant-test' -Type 'team'
            $team.totalCount | Should -Be 2
            $team.items.name | Should -Contain 'Team Alpha'
            $team.items.name | Should -Contain 'Team Gamma'

            $comm = Get-SharePointSites -TenantId 'tenant-test' -Type 'communication'
            $comm.totalCount | Should -Be 1
            $comm.items[0].name | Should -Be 'Comm Beta'
        }

        It 'reports sharing as unknown, so a sharing filter matches no site' {
            $guests = Get-SharePointSites -TenantId 'tenant-test' -Sharing 'externalUserAndGuestSharing'
            $guests.totalCount | Should -Be 0
        }

        It 'filters by storage percent' {
            $result = Get-SharePointSites -TenantId 'tenant-test' -StoragePercent '50'
            $result.totalCount | Should -Be 2
            $result.items.name | Should -Contain 'Team Alpha'
            $result.items.name | Should -Contain 'Team Gamma'
        }

        It 'filters by last activity' {
            $result = Get-SharePointSites -TenantId 'tenant-test' -LastActivity '2026-07-01T00:00:00Z'
            $result.totalCount | Should -Be 1
            $result.items[0].name | Should -Be 'Team Alpha'
        }

        It 'filters by sensitivity label and by unlabeled' {
            $general = Get-SharePointSites -TenantId 'tenant-test' -Sensitivity 'General'
            $general.totalCount | Should -Be 1
            $general.items[0].name | Should -Be 'Team Alpha'

            $unlabeled = Get-SharePointSites -TenantId 'tenant-test' -Sensitivity 'none'
            $unlabeled.totalCount | Should -Be 1
            $unlabeled.items[0].name | Should -Be 'Comm Beta'
        }

        It 'paginates with the cursor' {
            $page1 = Get-SharePointSites -TenantId 'tenant-test' -Top 2
            $page1.totalCount | Should -Be 3
            $page1.items.Count | Should -Be 2
            $page1.nextCursor | Should -Not -BeNullOrEmpty

            $page2 = Get-SharePointSites -TenantId 'tenant-test' -Top 2 -Cursor $page1.nextCursor
            $page2.items.Count | Should -Be 1
            $page2.items[0].name | Should -Be 'Team Gamma'
            $page2.nextCursor | Should -BeNullOrEmpty
        }
    }

    Context 'Get-SharePointGroupSiteMap' {
        It 'rethrows a group site error other than not found' {
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                if ($Uri.StartsWith('/v1.0/groups?')) { return @{ value = @(@{ id = 'group-1'; assignedLabels = @() }) } }
                throw 'Response status code does not indicate success: Forbidden (Forbidden).'
            }
            { Get-SharePointGroupSiteMap } | Should -Throw '*Forbidden*'
        }

        It 'follows the group listing nextLink' {
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                if ($Uri -eq 'https://graph.microsoft.com/v1.0/groups?page=2') {
                    return @{ value = @(@{ id = 'group-2'; assignedLabels = @() }) }
                }
                if ($Uri.StartsWith('/v1.0/groups?')) {
                    return @{ value = @(@{ id = 'group-1'; assignedLabels = @() }); '@odata.nextLink' = 'https://graph.microsoft.com/v1.0/groups?page=2' }
                }
                if ($Uri -like '/v1.0/groups/group-1/*') { return @{ id = 'site-a' } }
                if ($Uri -like '/v1.0/groups/group-2/*') { return @{ id = 'site-b' } }
                return @{}
            }
            $map = Get-SharePointGroupSiteMap
            $map.Keys | Should -Contain 'site-a'
            $map.Keys | Should -Contain 'site-b'
        }
    }

    Context 'the entrypoint in direct mode' {
        It 'runs the handler and emits the page as JSON' {
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                Assert-GraphSiteRequest -Uri $Uri
                if ($Uri -like '/v1.0/sites/getAllSites*') {
                    return @{
                        value = @(
                            @{
                                id = 'contoso.sharepoint.com,1111,aaaa'
                                displayName = 'Team Alpha'
                                webUrl = 'https://contoso.sharepoint.com/sites/alpha'
                                createdDateTime = Get-GraphTime '2026-01-10T00:00:00Z'
                                lastModifiedDateTime = Get-GraphTime '2026-09-01T00:00:00Z'
                                isPersonalSite = $false
                            }
                        )
                    }
                }
                if ($Uri.StartsWith('/v1.0/groups?')) {
                    return @{ value = @(@{ id = 'group-alpha'; assignedLabels = @() }) }
                }
                if ($Uri -like '/v1.0/groups/*/sites/root*') {
                    return @{ id = 'contoso.sharepoint.com,1111,aaaa' }
                }
                if ($Uri -like '/v1.0/sites/*/drive*') {
                    return @{
                        quota = @{ used = 5368709120; total = 10737418240 }
                        owner = @{ user = @{ displayName = 'Owner One'; email = 'owner1@example.invalid' } }
                    }
                }
                return @{}
            }

            $output = & $script:entrypoint -TenantId 'tenant-test' -Type 'team'
            $page = $output | ConvertFrom-Json
            $page.tenantId | Should -Be 'tenant-test'
            $page.totalCount | Should -Be 1
            $page.items[0].type | Should -Be 'team'
            $page.items[0].name | Should -Be 'Team Alpha'
        }
    }
}

AfterAll {
    Remove-Item -Path 'Function:\Invoke-MgGraphRequest' -ErrorAction SilentlyContinue
}
