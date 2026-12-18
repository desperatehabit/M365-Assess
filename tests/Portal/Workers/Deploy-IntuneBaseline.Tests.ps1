BeforeAll {
    $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
    $script:worker = Join-Path $script:repoRoot 'portal/workers/M365Portal.Workers/Deploy-IntuneBaseline.ps1'
    $script:entrypoint = Join-Path $script:repoRoot 'portal/workers/deploy-intune-baseline.ps1'

    function global:Invoke-MgGraphRequest {
        param($Method, $Uri, $Body)
    }

    . $script:worker

    function Get-SyntheticDeployPackageJson {
        return @{
            id       = 'ibpkg_1'
            name     = 'Synthetic Windows 11 CIS L1'
            policies = @(
                @{
                    policyKey    = 'win-bitlocker'
                    name         = 'Synthetic BitLocker Baseline'
                    description  = 'Require BitLocker'
                    platform     = 'windows10'
                    policyType   = 'settingsCatalog'
                    format       = 'settingsCatalog'
                    technologies = 'mdm'
                    policyJson   = @{
                        name         = 'Synthetic BitLocker Baseline'
                        platforms    = 'windows10'
                        technologies = 'mdm'
                        settings     = @()
                    }
                    settings     = @()
                }
            )
        } | ConvertTo-Json -Depth 20
    }
}

AfterAll {
    Remove-Item -Path 'Function:\Invoke-MgGraphRequest' -ErrorAction SilentlyContinue
}

Describe 'Deploy-IntuneBaseline worker (Phase 6B / EPIC-044)' {
    It 'ships the worker module file and -JobFile entrypoint' {
        Test-Path -LiteralPath $script:worker | Should -BeTrue
        Test-Path -LiteralPath $script:entrypoint | Should -BeTrue
        (Get-Command Invoke-DeployIntuneBaseline -CommandType Function) | Should -Not -BeNullOrEmpty
        (Get-Command Read-DeployIntuneBaselineJob -CommandType Function) | Should -Not -BeNullOrEmpty
    }

    It 'detects naming conflicts in preview mode without issuing writes' {
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            if ($Method -eq 'GET' -and $Uri -like '/beta/deviceManagement/configurationPolicies*') {
                return @{
                    value = @(
                        @{
                            id          = 'existing-pol-1'
                            name        = 'Synthetic BitLocker Baseline'
                            platforms   = 'windows10'
                            settings    = @()
                            assignments = @()
                        }
                    )
                }
            }
            return @{ value = @() }
        }

        $res = Invoke-DeployIntuneBaseline `
            -TenantId 'tenant-1' `
            -Action 'preview' `
            -BaselinePackageJson (Get-SyntheticDeployPackageJson)

        $res.success | Should -BeTrue
        # Create-alongside is the default, so a name match no longer blocks the deploy.
        $res.canDeploy | Should -BeTrue
        $res.conflicts.Count | Should -Be 1
        $res.conflicts[0].severity | Should -Be 'info'
        $res.conflicts[0].message | Should -Match 'created alongside'
        $res.matchedLivePolicies.Count | Should -Be 1
        $res.matchedLivePolicies[0].livePolicyId | Should -Be 'existing-pol-1'
        Should -Invoke Invoke-MgGraphRequest -ParameterFilter { $Method -ne 'GET' } -Times 0
    }

    It 'deploys a policy to pilot ring, advances to broad and all, and safely unassigns on rollback' {
        $script:calls = [System.Collections.Generic.List[hashtable]]::new()
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri, $Body)
            $script:calls.Add(@{ Method = $Method; Uri = $Uri; Body = $Body })
            if ($Method -eq 'GET' -and $Uri -like '/beta/deviceManagement/configurationPolicies?$expand=*') {
                return @{ value = @() }
            }
            if ($Method -eq 'POST' -and $Uri -eq '/beta/deviceManagement/configurationPolicies') {
                return @{ id = 'graph-pol-99'; name = 'Synthetic BitLocker Baseline' }
            }
            if ($Method -eq 'GET' -and $Uri -like '*/assignments') {
                return @{ value = @() }
            }
            return @{}
        }

        # 1. Pilot deploy
        $deployRes = Invoke-DeployIntuneBaseline `
            -TenantId 'tenant-1' `
            -Action 'deploy' `
            -BaselinePackageJson (Get-SyntheticDeployPackageJson) `
            -PilotGroupId 'grp-pilot' `
            -Actor 'admin@contoso.example'

        $deployRes.success | Should -BeTrue
        $deployRes.deployedPolicies.Count | Should -Be 1
        $deployRes.deployedPolicies[0].graphPolicyId | Should -Be 'graph-pol-99'
        $deployRes.deployedPolicies[0].status | Should -Be 'deployed'
        $deployRes.deployedPolicies[0].assignments | Should -Contain 'group:grp-pilot'

        # 2. Advance to broad
        $advRes = Invoke-DeployIntuneBaseline `
            -TenantId 'tenant-1' `
            -Action 'advance' `
            -Stage 'broad' `
            -PilotGroupId 'grp-pilot' `
            -BroadGroupId 'grp-broad' `
            -DeployedPolicies $deployRes.deployedPolicies

        $advRes.success | Should -BeTrue
        $advRes.deployedPolicies[0].actionTaken | Should -Be 'assigned-broad'
        $advRes.deployedPolicies[0].assignments | Should -Contain 'group:grp-pilot'
        $advRes.deployedPolicies[0].assignments | Should -Contain 'group:grp-broad'

        # 3. Rollback (unassigns without deleting by default)
        $rbRes = Invoke-DeployIntuneBaseline `
            -TenantId 'tenant-1' `
            -Action 'rollback' `
            -DeployedPolicies $advRes.deployedPolicies

        $rbRes.success | Should -BeTrue
        $rbRes.deployedPolicies[0].status | Should -Be 'rolled-back'
        $rbRes.deployedPolicies[0].actionTaken | Should -Be 'unassigned'
        ($script:calls | Where-Object { $_.Method -eq 'DELETE' }).Count | Should -Be 0
    }
}

Describe 'Deploy-IntuneBaseline overwrite safety (T-1000)' {
    BeforeAll {
        $script:policyBase = '/beta/deviceManagement/configurationPolicies'

        # In-memory Intune: id -> @{ body; settings; assignments }. The mock below reads and
        # writes it the way Graph would, so a test can compare the final state with the original.
        function Initialize-FakeIntune {
            $script:fakeIntune = @{}
            $script:graphCalls = [System.Collections.Generic.List[hashtable]]::new()
            $script:nextFakeId = 100
            $script:failSnapshotRead = $false
        }

        function Add-FakePolicy {
            param([string]$Id, [string]$Name, [object[]]$Settings, [object[]]$Assignments)
            $script:fakeIntune[$Id] = @{
                body        = [ordered]@{
                    id                   = $Id
                    name                 = $Name
                    description          = 'Client policy, owned by the client'
                    platforms            = 'windows10'
                    technologies         = 'mdm'
                    roleScopeTagIds      = @('0')
                    lastModifiedDateTime = '2026-01-01T00:00:00Z'
                    settingCount         = @($Settings).Count
                }
                settings    = @($Settings)
                assignments = @($Assignments)
            }
        }

        function Get-FakeGroupId {
            param([string]$Id)
            return @($script:fakeIntune[$Id].assignments | ForEach-Object {
                $t = $_['target']
                if ($t['groupId']) { [string]$t['groupId'] } else { [string]$t['@odata.type'] }
            } | Sort-Object)
        }

        function Get-FakeSettingValue {
            param([string]$Id)
            return @($script:fakeIntune[$Id].settings | ForEach-Object {
                '{0}={1}' -f $_['settingInstance']['settingDefinitionId'], $_['settingInstance']['simpleSettingValue']['value']
            } | Sort-Object)
        }

        function Build-FakeSetting {
            param([string]$DefinitionId, [string]$Value)
            return @{
                id              = '0'
                settingInstance = @{
                    '@odata.type'       = '#microsoft.graph.deviceManagementConfigurationSimpleSettingInstance'
                    settingDefinitionId = $DefinitionId
                    simpleSettingValue  = @{ '@odata.type' = '#microsoft.graph.deviceManagementConfigurationStringSettingValue'; value = $Value }
                }
            }
        }

        function Build-GroupAssignment {
            param([string]$GroupId, [string]$Type = '#microsoft.graph.groupAssignmentTarget')
            return @{ id = "assign-$GroupId"; source = 'direct'; target = @{ '@odata.type' = $Type; groupId = $GroupId } }
        }

        function Get-TwoPolicyPackageJson {
            return @{
                id       = 'ibpkg_t1000'
                name     = 'Synthetic T-1000 baseline'
                policies = @(
                    @{
                        policyKey = 'win-defender'; name = 'Synthetic Defender Baseline'; platform = 'windows10'
                        policyType = 'settingsCatalog'; format = 'settingsCatalog'; technologies = 'mdm'
                        policyJson = @{
                            name     = 'Synthetic Defender Baseline'
                            settings = @(
                                @{ settingInstance = @{ settingDefinitionId = 'defender_realtime'; simpleSettingValue = @{ value = 'baseline-on' } } }
                            )
                        }
                    },
                    @{
                        policyKey = 'win-firewall'; name = 'Synthetic Firewall Baseline'; platform = 'windows10'
                        policyType = 'settingsCatalog'; format = 'settingsCatalog'; technologies = 'mdm'
                        policyJson = @{ name = 'Synthetic Firewall Baseline'; settings = @() }
                    }
                )
            } | ConvertTo-Json -Depth 20
        }

        # Persist and reload deployedPolicies the way the BFF does (JSON column -> job envelope).
        function ConvertTo-PersistedPolicy {
            param([object[]]$Policies)
            $json = ConvertTo-Json -InputObject @($Policies) -Depth 60 -Compress
            return @($json | ConvertFrom-Json -AsHashtable)
        }
    }

    BeforeEach {
        Initialize-FakeIntune
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri, $Body)
            $script:graphCalls.Add(@{ Method = $Method; Uri = $Uri; Body = $Body })
            $base = $script:policyBase
            $parsed = if ($Body) { $Body | ConvertFrom-Json -AsHashtable } else { $null }

            if ($Method -eq 'GET' -and $Uri.StartsWith("${base}?")) {
                return @{ value = @($script:fakeIntune.Values | ForEach-Object {
                    $p = [ordered]@{}; foreach ($k in $_.body.Keys) { $p[$k] = $_.body[$k] }
                    $p['settings'] = $_.settings; $p['assignments'] = $_.assignments; $p
                }) }
            }
            if ($Uri -notlike "$base/*") {
                if ($Method -eq 'POST' -and $Uri -eq $base) {
                    $id = "created-$($script:nextFakeId)"; $script:nextFakeId++
                    $script:fakeIntune[$id] = @{ body = [ordered]@{ id = $id; name = $parsed['name'] }; settings = @($parsed['settings']); assignments = @() }
                    return @{ id = $id; name = $parsed['name'] }
                }
                return @{ value = @() }
            }

            $rest = $Uri.Substring($base.Length + 1)
            $parts = $rest.Split('/')
            $id = [uri]::UnescapeDataString($parts[0])
            $sub = if ($parts.Count -gt 1) { $parts[1] } else { '' }
            if (-not $script:fakeIntune.ContainsKey($id)) { throw "404 policy '$id' not found" }
            $pol = $script:fakeIntune[$id]

            switch ("$Method $sub") {
                'GET ' {
                    if ($script:failSnapshotRead) { throw '503 Service Unavailable' }
                    $copy = [ordered]@{ '@odata.context' = 'https://graph.example/$metadata#configurationPolicies/$entity' }
                    foreach ($k in $pol.body.Keys) { $copy[$k] = $pol.body[$k] }
                    return $copy
                }
                'GET settings' { return @{ value = @($pol.settings) } }
                'GET assignments' { return @{ value = @($pol.assignments) } }
                'PUT ' {
                    foreach ($k in @($parsed.Keys)) {
                        if ($k -ne 'settings') { $pol.body[$k] = $parsed[$k] }
                    }
                    $pol.settings = @($parsed['settings'])
                    return $null
                }
                'POST assign' { $pol.assignments = @($parsed['assignments']); return $null }
                'DELETE ' { $script:fakeIntune.Remove($id); return $null }
            }
            throw "unexpected Graph call $Method $Uri"
        }
    }

    It 'creates a new policy alongside an existing same-name policy by default and never touches the original' {
        Add-FakePolicy -Id 'client-pol-1' -Name 'Synthetic Defender Baseline' `
            -Settings @(Build-FakeSetting -DefinitionId 'defender_realtime' -Value 'client-off') `
            -Assignments @(Build-GroupAssignment -GroupId 'grp-client-all')

        $res = Invoke-DeployIntuneBaseline -TenantId 'tenant-1' -Action 'deploy' `
            -BaselinePackageJson (Get-TwoPolicyPackageJson) -PolicyKeys @('win-defender') -PilotGroupId 'grp-pilot'

        $res.success | Should -BeTrue
        $dp = $res.deployedPolicies[0]
        $dp.actionTaken | Should -Be 'created-alongside'
        $dp.origin | Should -Be 'created'
        $dp.graphPolicyId | Should -Not -Be 'client-pol-1'
        $dp.existingPolicyId | Should -Be 'client-pol-1'
        $dp.originalSnapshot | Should -BeNullOrEmpty

        @($script:graphCalls | Where-Object { $_.Method -ne 'GET' -and $_.Uri -like '*client-pol-1*' }).Count | Should -Be 0
        Get-FakeSettingValue -Id 'client-pol-1' | Should -Be @('defender_realtime=client-off')
        Get-FakeGroupId -Id 'client-pol-1' | Should -Be @('grp-client-all')
        Get-FakeGroupId -Id $dp.graphPolicyId | Should -Be @('grp-pilot')
    }

    It 'snapshots before overwrite, keeps original assignments through the rings, and rollback restores settings and assignments' {
        Add-FakePolicy -Id 'client-pol-1' -Name 'Synthetic Defender Baseline' `
            -Settings @(
                (Build-FakeSetting -DefinitionId 'defender_realtime' -Value 'client-off'),
                (Build-FakeSetting -DefinitionId 'defender_cloud' -Value 'client-high')
            ) `
            -Assignments @(
                (Build-GroupAssignment -GroupId 'grp-client-all'),
                (Build-GroupAssignment -GroupId 'grp-client-excluded' -Type '#microsoft.graph.exclusionGroupAssignmentTarget')
            )
        $originalSettings = Get-FakeSettingValue -Id 'client-pol-1'
        $originalGroups = Get-FakeGroupId -Id 'client-pol-1'

        $deploy = Invoke-DeployIntuneBaseline -TenantId 'tenant-1' -Action 'deploy' `
            -BaselinePackageJson (Get-TwoPolicyPackageJson) -PolicyKeys @('win-defender') `
            -OverwritePolicyKeys @('win-defender') -PilotGroupId 'grp-pilot'

        $deploy.success | Should -BeTrue
        $dp = $deploy.deployedPolicies[0]
        $dp.actionTaken | Should -Be 'updated'
        $dp.origin | Should -Be 'overwritten'
        $dp.graphPolicyId | Should -Be 'client-pol-1'
        @($dp.originalSnapshot.assignments).Count | Should -Be 2
        @($dp.originalSnapshot.body.settings).Count | Should -Be 2
        $deploy.beforeSnapshots[0].before | Should -Not -BeNullOrEmpty

        # The snapshot GETs happen before the overwrite PUT.
        $putIndex = $script:graphCalls.FindIndex({ param($c) $c.Method -eq 'PUT' })
        $snapIndex = $script:graphCalls.FindIndex({ param($c) $c.Method -eq 'GET' -and $c.Uri -like '*/client-pol-1/settings' })
        $snapIndex | Should -BeLessThan $putIndex

        Get-FakeSettingValue -Id 'client-pol-1' | Should -Be @('defender_realtime=baseline-on')
        Get-FakeGroupId -Id 'client-pol-1' | Should -Be @('grp-client-all', 'grp-client-excluded', 'grp-pilot')

        $advance = Invoke-DeployIntuneBaseline -TenantId 'tenant-1' -Action 'advance' -Stage 'broad' `
            -PilotGroupId 'grp-pilot' -BroadGroupId 'grp-broad' `
            -DeployedPolicies (ConvertTo-PersistedPolicy -Policies $deploy.deployedPolicies)
        $advance.success | Should -BeTrue
        $advance.deployedPolicies[0].origin | Should -Be 'overwritten'
        Get-FakeGroupId -Id 'client-pol-1' | Should -Be @('grp-broad', 'grp-client-all', 'grp-client-excluded', 'grp-pilot')

        $rollback = Invoke-DeployIntuneBaseline -TenantId 'tenant-1' -Action 'rollback' `
            -DeployedPolicies (ConvertTo-PersistedPolicy -Policies $advance.deployedPolicies) -DeletePolicies $true

        $rollback.success | Should -BeTrue
        $rb = $rollback.deployedPolicies[0]
        $rb.status | Should -Be 'rolled-back'
        $rb.rollbackOutcome | Should -Be 'restored'
        $script:fakeIntune.ContainsKey('client-pol-1') | Should -BeTrue
        Get-FakeSettingValue -Id 'client-pol-1' | Should -Be $originalSettings
        Get-FakeGroupId -Id 'client-pol-1' | Should -Be $originalGroups
        $script:fakeIntune['client-pol-1'].body['description'] | Should -Be 'Client policy, owned by the client'
        @($script:graphCalls | Where-Object { $_.Method -eq 'DELETE' }).Count | Should -Be 0

        # The restore PUT does not send read-only fields back.
        $restorePut = @($script:graphCalls | Where-Object { $_.Method -eq 'PUT' })[-1].Body | ConvertFrom-Json -AsHashtable
        $restorePut.Keys | Should -Not -Contain 'id'
        $restorePut.Keys | Should -Not -Contain 'lastModifiedDateTime'
        $restorePut.Keys | Should -Not -Contain '@odata.context'
        $restorePut['roleScopeTagIds'] | Should -Be @('0')
    }

    It 'rollback deletes only the policies the deploy created' {
        Add-FakePolicy -Id 'client-pol-1' -Name 'Synthetic Defender Baseline' `
            -Settings @(Build-FakeSetting -DefinitionId 'defender_realtime' -Value 'client-off') `
            -Assignments @(Build-GroupAssignment -GroupId 'grp-client-all')

        $deploy = Invoke-DeployIntuneBaseline -TenantId 'tenant-1' -Action 'deploy' `
            -BaselinePackageJson (Get-TwoPolicyPackageJson) -OverwritePolicyKeys @('win-defender') -PilotGroupId 'grp-pilot'
        $deploy.success | Should -BeTrue
        $created = $deploy.deployedPolicies | Where-Object { $_.policyKey -eq 'win-firewall' }
        $created.origin | Should -Be 'created'

        $rollback = Invoke-DeployIntuneBaseline -TenantId 'tenant-1' -Action 'rollback' `
            -DeployedPolicies (ConvertTo-PersistedPolicy -Policies $deploy.deployedPolicies) -DeletePolicies $true

        $rollback.success | Should -BeTrue
        $deletes = @($script:graphCalls | Where-Object { $_.Method -eq 'DELETE' })
        $deletes.Count | Should -Be 1
        $deletes[0].Uri | Should -BeLike "*/$($created.graphPolicyId)"
        ($rollback.deployedPolicies | Where-Object { $_.policyKey -eq 'win-firewall' }).rollbackOutcome | Should -Be 'deleted'
        ($rollback.deployedPolicies | Where-Object { $_.policyKey -eq 'win-defender' }).rollbackOutcome | Should -Be 'restored'
        $script:fakeIntune.ContainsKey('client-pol-1') | Should -BeTrue
        Get-FakeGroupId -Id 'client-pol-1' | Should -Be @('grp-client-all')
    }

    It 'does not overwrite when the pre-overwrite snapshot cannot be read' {
        Add-FakePolicy -Id 'client-pol-1' -Name 'Synthetic Defender Baseline' `
            -Settings @(Build-FakeSetting -DefinitionId 'defender_realtime' -Value 'client-off') `
            -Assignments @(Build-GroupAssignment -GroupId 'grp-client-all')
        $script:failSnapshotRead = $true

        $res = Invoke-DeployIntuneBaseline -TenantId 'tenant-1' -Action 'deploy' `
            -BaselinePackageJson (Get-TwoPolicyPackageJson) -PolicyKeys @('win-defender') `
            -OverwritePolicyKeys @('win-defender') -PilotGroupId 'grp-pilot'

        $res.success | Should -BeFalse
        $res.deployedPolicies[0].status | Should -Be 'failed'
        @($script:graphCalls | Where-Object { $_.Method -ne 'GET' }).Count | Should -Be 0
        Get-FakeSettingValue -Id 'client-pol-1' | Should -Be @('defender_realtime=client-off')
    }

    It 'leaves an overwritten policy with no recorded snapshot in place instead of unassigning or deleting it' {
        Add-FakePolicy -Id 'client-pol-1' -Name 'Synthetic Defender Baseline' `
            -Settings @(Build-FakeSetting -DefinitionId 'defender_realtime' -Value 'baseline-on') `
            -Assignments @(Build-GroupAssignment -GroupId 'grp-pilot')
        $legacy = @(@{
            policyKey = 'win-defender'; name = 'Synthetic Defender Baseline'; policyType = 'settingsCatalog'
            graphPolicyId = 'client-pol-1'; status = 'deployed'; actionTaken = 'updated'
        })

        $rollback = Invoke-DeployIntuneBaseline -TenantId 'tenant-1' -Action 'rollback' -DeployedPolicies $legacy -DeletePolicies $true

        $rollback.deployedPolicies[0].rollbackOutcome | Should -Be 'left-in-place'
        @($script:graphCalls | Where-Object { $_.Method -ne 'GET' }).Count | Should -Be 0
        $rollback.warnings | Should -Not -BeNullOrEmpty
    }

    It 'never deletes a policy whose origin was not recorded (pre-T-1000 advanced deployment)' {
        Add-FakePolicy -Id 'legacy-pol' -Name 'Synthetic Firewall Baseline' -Settings @() -Assignments @(Build-GroupAssignment -GroupId 'grp-broad')
        $legacy = @(@{
            policyKey = 'win-firewall'; name = 'Synthetic Firewall Baseline'; policyType = 'settingsCatalog'
            graphPolicyId = 'legacy-pol'; status = 'deployed'; actionTaken = 'assigned-broad'
        })

        $rollback = Invoke-DeployIntuneBaseline -TenantId 'tenant-1' -Action 'rollback' -DeployedPolicies $legacy -DeletePolicies $true

        $rollback.deployedPolicies[0].rollbackOutcome | Should -Be 'unassigned'
        @($script:graphCalls | Where-Object { $_.Method -eq 'DELETE' }).Count | Should -Be 0
        $script:fakeIntune.ContainsKey('legacy-pol') | Should -BeTrue
    }

    It 'reads per-policy overwritePolicyKeys from the job envelope and ignores a blanket overwrite flag' {
        $jobPath = Join-Path -Path $TestDrive -ChildPath 'job.json'
        @{ tenantId = 'tenant-1'; action = 'deploy'; overwrite = $true; overwritePolicyKeys = @('win-defender') } |
            ConvertTo-Json | Set-Content -LiteralPath $jobPath
        $job = Read-DeployIntuneBaselineJob -Path $jobPath
        $job['OverwritePolicyKeys'] | Should -Be @('win-defender')
        $job.ContainsKey('Overwrite') | Should -BeFalse
    }
}
