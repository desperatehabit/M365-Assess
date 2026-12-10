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
        $res.canDeploy | Should -BeFalse
        $res.conflicts.Count | Should -Be 1
        $res.conflicts[0].severity | Should -Be 'conflict'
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
