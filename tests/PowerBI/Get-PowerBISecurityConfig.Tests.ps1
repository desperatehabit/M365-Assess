BeforeDiscovery {
    # Nothing needed at discovery time
}

Describe 'Get-PowerBISecurityConfig' {
    BeforeAll {
        # Stub progress function so Add-Setting's guard passes
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        # Stub Import-Module to prevent actual module loading
        Mock Import-Module { }

        # Stub Power BI commands so connection check and mocking works
        function Connect-PowerBIServiceAccount { }
        function Get-PowerBIAccessToken { return @{ 'Authorization' = 'Bearer test-token' } }
        function Invoke-PowerBIRestMethod { param($Url, $Method) }

        # Mock Invoke-PowerBIRestMethod for tenant settings. Returns the Fabric
        # admin API shape: { value: [ { settingName; enabled } ] }.
        $script:requestedUrls = [System.Collections.Generic.List[string]]::new()
        Mock Invoke-PowerBIRestMethod {
            param($Url, $Method)
            $script:requestedUrls.Add([string]$Url)
            return (@{
                value = @(
                    @{ settingName = 'EnableDatasetInPlaceSharing'; enabled = $false; title = 'Allow specific users to turn on external data sharing' }
                    @{ settingName = 'AllowGuestUserToAccessSharedContent'; enabled = $false; title = 'Guest users can access Microsoft Fabric' }
                    @{ settingName = 'ExternalSharingV2'; enabled = $false; title = 'Users can invite guest users to collaborate through item sharing and permissions' }
                    @{ settingName = 'ElevatedGuestsTenant'; enabled = $false; title = 'Guest users can browse and access Fabric content' }
                    @{ settingName = 'PublishToWeb'; enabled = $false; title = 'Publish to web' }
                    @{ settingName = 'RScriptVisual'; enabled = $false; title = 'Interact with and share R and Python visuals' }
                    @{ settingName = 'EimInformationProtectionEdit'; enabled = $true; title = 'Allow users to apply sensitivity labels for content' }
                    @{ settingName = 'ShareLinkToEntireOrg'; enabled = $false; title = 'Allow shareable links to grant access to everyone in your organization' }
                    @{ settingName = 'BlockResourceKeyAuthentication'; enabled = $true; title = 'Block ResourceKey Authentication' }
                    @{ settingName = 'ServicePrincipalAccessPermissionAPIs'; enabled = $false; title = 'Service principals can call Fabric public APIs' }
                    @{ settingName = 'AllowServicePrincipalsCreateAndUseProfiles'; enabled = $false; title = 'Allow service principals to create and use profiles' }
                    @{ settingName = 'ServicePrincipalAccessGlobalAPIs'; enabled = $false; title = 'Service principals can create workspaces, connections, and deployment pipelines' }
                )
            } | ConvertTo-Json -Depth 5)
        }

        # Run the collector by dot-sourcing it
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        $script:collectorOutput = @(. "$PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1")
    }

    It 'does not report a non-Complete collector outcome when the API succeeds' {
        @($script:collectorOutput | Where-Object {
            $_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome'
        }).Count | Should -Be 0
    }

    It 'queries the Fabric admin tenant-settings endpoint' {
        $script:requestedUrls | Should -Contain 'https://api.fabric.microsoft.com/v1/admin/tenantsettings'
    }

    It 'Returns a non-empty settings list' {
        $settings.Count | Should -BeGreaterThan 0
    }

    It 'All settings have required properties' {
        foreach ($s in $settings) {
            $s.PSObject.Properties.Name | Should -Contain 'Category'
            $s.PSObject.Properties.Name | Should -Contain 'Setting'
            $s.PSObject.Properties.Name | Should -Contain 'Status'
            $s.PSObject.Properties.Name | Should -Contain 'CurrentValue'
            $s.PSObject.Properties.Name | Should -Contain 'RecommendedValue'
            $s.PSObject.Properties.Name | Should -Contain 'CheckId'
        }
    }

    It 'All Status values are valid' {
        $validStatuses = @('Pass', 'Fail', 'Warning', 'Review', 'Info', 'N/A')
        foreach ($s in $settings) {
            $s.Status | Should -BeIn $validStatuses `
                -Because "Setting '$($s.Setting)' has status '$($s.Status)'"
        }
    }

    It 'All non-empty CheckIds follow naming convention' {
        $withCheckId = $settings | Where-Object { $_.CheckId -and $_.CheckId.Trim() -ne '' }
        $withCheckId.Count | Should -BeGreaterThan 0
        foreach ($s in $withCheckId) {
            $s.CheckId | Should -Match '^[A-Z]+(-[A-Z0-9]+)+-\d{3}(\.\d+)?$' `
                -Because "CheckId '$($s.CheckId)' should follow convention"
        }
    }

    It 'Produces all 12 CIS 9.1.x checks' {
        $cisChecks = $settings | Where-Object { $_.CheckId -match '^POWERBI-' }
        $cisChecks.Count | Should -BeGreaterOrEqual 12
    }

    It 'passes every CIS 9.1.x check on a tenant set the way CIS asks (T-0979)' {
        $notPassing = @($settings | Where-Object { $_.CheckId -match '^POWERBI-' -and $_.Status -ne 'Pass' })
        $notPassing | ForEach-Object { "$($_.Setting): $($_.Status) ($($_.CurrentValue))" } | Should -BeNullOrEmpty
    }

    It 'Guest access restriction check produces correct status' {
        $guestCheck = $settings | Where-Object {
            $_.CheckId -like 'POWERBI-GUEST-001*' -and $_.Setting -eq 'Guest User Access Restricted'
        }
        $guestCheck | Should -Not -BeNullOrEmpty
        $guestCheck.Status | Should -Be 'Pass'
    }

    It 'Publish to web restriction check produces correct status' {
        $publishCheck = $settings | Where-Object {
            $_.CheckId -like 'POWERBI-SHARING-001*' -and $_.Setting -eq 'Publish to Web Restricted'
        }
        $publishCheck | Should -Not -BeNullOrEmpty
        $publishCheck.Status | Should -Be 'Pass'
    }

    It 'Service principal access restriction check produces correct status' {
        $spCheck = $settings | Where-Object {
            $_.CheckId -like 'POWERBI-AUTH-002*' -and $_.Setting -eq 'Service Principal API Access Restricted'
        }
        $spCheck | Should -Not -BeNullOrEmpty
        $spCheck.Status | Should -Be 'Pass'
    }

    It 'Service principal workspace/connection/pipeline creation check passes when disabled (CIS 9.1.12)' {
        $check = $settings | Where-Object {
            $_.Setting -eq 'Service Principals Restricted from Creating Workspaces, Connections, and Pipelines'
        }
        $check | Should -Not -BeNullOrEmpty
        $check.CheckId | Should -Match '^POWERBI-SERVICEPRINCIPAL-001\.\d+$'
        $check.Status | Should -Be 'Pass'
    }

    It 'Block ResourceKey authentication check produces correct status' {
        $resKeyCheck = $settings | Where-Object {
            $_.CheckId -like 'POWERBI-AUTH-001*' -and $_.Setting -eq 'Block ResourceKey Authentication'
        }
        $resKeyCheck | Should -Not -BeNullOrEmpty
        $resKeyCheck.Status | Should -Be 'Pass'
    }

    It 'Sensitivity labels enabled check produces correct status' {
        $labelsCheck = $settings | Where-Object {
            $_.CheckId -like 'POWERBI-INFOPROT-001*' -and $_.Setting -eq 'Sensitivity Labels Enabled'
        }
        $labelsCheck | Should -Not -BeNullOrEmpty
        $labelsCheck.Status | Should -Be 'Pass'
    }

    It 'R and Python visuals disabled check produces correct status' {
        $rCheck = $settings | Where-Object {
            $_.CheckId -like 'POWERBI-SHARING-002*' -and $_.Setting -eq 'R and Python Visuals Disabled'
        }
        $rCheck | Should -Not -BeNullOrEmpty
        $rCheck.Status | Should -Be 'Pass'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-PowerBISecurityConfig - Edge Cases' {
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        Mock Import-Module { }

        function Connect-PowerBIServiceAccount { }
        function Get-PowerBIAccessToken { return @{ 'Authorization' = 'Bearer test-token' } }
        function Invoke-PowerBIRestMethod { param($Url, $Method) }
    }

    Context 'when tenant settings API returns empty response' {
        BeforeAll {
            Mock Invoke-PowerBIRestMethod {
                return (@{ value = @() } | ConvertTo-Json -Depth 5)
            }

            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            . "$PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1"
        }

        It 'should not throw and returns settings' {
            $settings | Should -Not -BeNullOrEmpty
        }

        It 'all checks should have Review status when settings are missing' {
            foreach ($s in $settings) {
                $s.Status | Should -Be 'Review' `
                    -Because "Setting '$($s.Setting)' should be Review when tenant setting is not found"
            }
        }
    }

    Context 'when the Fabric response spans multiple pages' {
        BeforeAll {
            $script:pageCalls = 0
            Mock Invoke-PowerBIRestMethod {
                param($Url)
                $script:pageCalls++
                if ($Url -match 'continuationToken') {
                    return (@{
                        value = @(
                            @{ settingName = 'BlockResourceKeyAuthentication'; enabled = $true; title = 'Block ResourceKey Auth' }
                        )
                    } | ConvertTo-Json -Depth 5)
                }
                return (@{
                    value = @(
                        @{ settingName = 'AllowGuestUserToAccessSharedContent'; enabled = $false; title = 'Guest users can access Microsoft Fabric' }
                    )
                    continuationUri = 'https://api.fabric.microsoft.com/v1/admin/tenantsettings?continuationToken=page2'
                } | ConvertTo-Json -Depth 5)
            }

            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            . "$PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1"
        }

        It 'follows continuationUri and evaluates settings from every page' {
            $script:pageCalls | Should -Be 2
            ($settings | Where-Object { $_.CheckId -like 'POWERBI-GUEST-001*' }).Status | Should -Be 'Pass'
            ($settings | Where-Object { $_.CheckId -like 'POWERBI-AUTH-001*' }).Status | Should -Be 'Pass'
        }
    }

    Context 'when settings are enabled only for specific security groups (T-0979)' {
        BeforeAll {
            Mock Invoke-PowerBIRestMethod {
                $group = @(@{ graphId = '11111111-1111-1111-1111-111111111111'; name = 'Fabric-Approved' })
                return (@{
                    value = @(
                        @{ settingName = 'AllowGuestUserToAccessSharedContent'; enabled = $true; enabledSecurityGroups = $group }
                        @{ settingName = 'ServicePrincipalAccessPermissionAPIs'; enabled = $true; enabledSecurityGroups = $group }
                        @{ settingName = 'PublishToWeb'; enabled = $true; enabledSecurityGroups = $group; properties = @(@{ name = 'CreateP2w'; value = 'true'; type = 'Boolean' }) }
                        @{ settingName = 'ShareLinkToEntireOrg'; enabled = $true; enabledSecurityGroups = $group; properties = @(@{ name = 'CreateP2w'; value = 'true'; type = 'Boolean' }) }
                        @{ settingName = 'RScriptVisual'; enabled = $true; enabledSecurityGroups = $group }
                    )
                } | ConvertTo-Json -Depth 6)
            }

            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            . "$PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1"
        }

        It 'passes a restricted setting and names the groups' {
            $check = $settings | Where-Object { $_.CheckId -like 'POWERBI-GUEST-001*' }
            $check.Status | Should -Be 'Pass'
            $check.CurrentValue | Should -Be 'Enabled for 1 security group: Fabric-Approved'
            ($settings | Where-Object { $_.CheckId -like 'POWERBI-AUTH-002*' }).Status | Should -Be 'Pass'
            ($settings | Where-Object { $_.CheckId -like 'POWERBI-SHARING-003*' }).Status | Should -Be 'Pass'
        }

        It 'fails Publish to web when new embed codes can still be created' {
            $check = $settings | Where-Object { $_.CheckId -like 'POWERBI-SHARING-001*' }
            $check.Status | Should -Be 'Fail'
            $check.CurrentValue | Should -BeLike '*new embed codes can be created'
        }

        It 'fails a setting CIS wants disabled outright' {
            ($settings | Where-Object { $_.CheckId -like 'POWERBI-SHARING-002*' }).Status | Should -Be 'Fail'
        }
    }

    Context 'when the tenant returns the names the Fabric admin API uses (T-0979)' {
        BeforeAll {
            # The 12 names as a live tenant returned them. A name the collector does not
            # look up would leave its check at Review.
            Mock Invoke-PowerBIRestMethod {
                $names = @(
                    'AllowGuestUserToAccessSharedContent', 'ExternalSharingV2', 'ElevatedGuestsTenant', 'PublishToWeb',
                    'RScriptVisual', 'EimInformationProtectionEdit', 'ShareLinkToEntireOrg', 'EnableDatasetInPlaceSharing',
                    'BlockResourceKeyAuthentication', 'ServicePrincipalAccessPermissionAPIs',
                    'AllowServicePrincipalsCreateAndUseProfiles', 'ServicePrincipalAccessGlobalAPIs'
                )
                return (@{ value = @($names | ForEach-Object { @{ settingName = $_; enabled = $true } }) } | ConvertTo-Json -Depth 5)
            }

            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            . "$PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1"
        }

        It 'finds every setting: no check is left at Review' {
            @($settings | Where-Object { $_.Status -eq 'Review' }) | ForEach-Object { $_.Setting } | Should -BeNullOrEmpty
            @($settings | Where-Object { $_.CheckId -match '^POWERBI-' }).Count | Should -Be 12
        }

        It 'reads guest access from the setting CIS 9.1.1 names, not the guest lookup setting' {
            ($settings | Where-Object { $_.CheckId -like 'POWERBI-GUEST-001*' }).Remediation |
                Should -BeLike '*Guest users can access Microsoft Fabric*'
        }
    }

    Context 'when all settings are insecure' {
        BeforeAll {
            Mock Invoke-PowerBIRestMethod {
                return (@{
                    value = @(
                        @{ settingName = 'EnableDatasetInPlaceSharing'; enabled = $true; title = 'Allow specific users to turn on external data sharing' }
                        @{ settingName = 'AllowGuestUserToAccessSharedContent'; enabled = $true; title = 'Guest users can access Microsoft Fabric' }
                        @{ settingName = 'ExternalSharingV2'; enabled = $true; title = 'Users can invite guest users to collaborate through item sharing and permissions' }
                        @{ settingName = 'ElevatedGuestsTenant'; enabled = $true; title = 'Guest users can browse and access Fabric content' }
                        @{ settingName = 'PublishToWeb'; enabled = $true; title = 'Publish to web'; properties = @(@{ name = 'CreateP2w'; value = 'false'; type = 'Boolean' }) }
                        @{ settingName = 'RScriptVisual'; enabled = $true; title = 'Interact with and share R and Python visuals' }
                        @{ settingName = 'EimInformationProtectionEdit'; enabled = $false; title = 'Allow users to apply sensitivity labels for content' }
                        @{ settingName = 'ShareLinkToEntireOrg'; enabled = $true; title = 'Allow shareable links to grant access to everyone in your organization' }
                        @{ settingName = 'BlockResourceKeyAuthentication'; enabled = $false; title = 'Block ResourceKey Authentication' }
                        @{ settingName = 'ServicePrincipalAccessPermissionAPIs'; enabled = $true; title = 'Service principals can call Fabric public APIs' }
                        @{ settingName = 'AllowServicePrincipalsCreateAndUseProfiles'; enabled = $true; title = 'Allow service principals to create and use profiles' }
                        @{ settingName = 'ServicePrincipalAccessGlobalAPIs'; enabled = $true; title = 'Service principals can create workspaces, connections, and deployment pipelines' }
                    )
                } | ConvertTo-Json -Depth 5)
            }

            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            . "$PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1"
        }

        It 'all checks should have Fail status when settings are insecure' {
            foreach ($s in $settings) {
                $s.Status | Should -Be 'Fail' `
                    -Because "Setting '$($s.Setting)' should be Fail when configured insecurely"
            }
        }
    }

    Context 'when Power BI connection is not established' {
        BeforeAll {
            # Remove locally-scoped functions from outer BeforeAll so global overrides take effect
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
            function global:Update-CheckProgress { param($CheckId, $Status) }
            function global:Import-Module { }
            function global:Get-PowerBIAccessToken { throw 'Not connected to Power BI service. Run Connect-PowerBIServiceAccount first.' }
            function global:Invoke-PowerBIRestMethod { }

            $errorOutput = $null
            try {
                . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
                . $PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1
            }
            catch {
                $errorOutput = $_.Exception.Message
            }
        }

        It 'should fail with connection error' {
            $errorOutput | Should -Not -BeNullOrEmpty
            $errorOutput | Should -Match 'connection check failed|Not connected'
        }

        AfterAll {
            Remove-Item -Path Function:\Update-CheckProgress -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Import-Module -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
        }
    }

    Context 'when tenant settings API returns 403 Forbidden' {
        BeforeAll {
            # Remove locally-scoped functions from outer BeforeAll so global overrides take effect
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
            function global:Update-CheckProgress { param($CheckId, $Status) }
            function global:Import-Module { }
            function global:Get-PowerBIAccessToken { return @{ 'Authorization' = 'Bearer test' } }
            function global:Invoke-PowerBIRestMethod { throw '403 Forbidden' }

            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            $script:forbiddenOutput = @(. $PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1)
        }

        It 'should produce settings (at least one Warning from API failure)' {
            $settings | Should -Not -BeNullOrEmpty
            ($settings | Where-Object { $_.Status -eq 'Warning' }) | Should -Not -BeNullOrEmpty
        }

        It 'reports the collector outcome as Failed, not Complete (T-0937)' {
            $outcome = @($script:forbiddenOutput | Where-Object {
                $_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome'
            })
            $outcome.Count | Should -Be 1
            $outcome[0].Outcome | Should -Be 'Failed'
            $outcome[0].Reason | Should -Match '403'
        }

        It 'should report a permission or role problem, not an endpoint problem' {
            $warnSetting = $settings | Where-Object { $_.Status -eq 'Warning' } | Select-Object -First 1
            $warnSetting.CurrentValue | Should -Match 'Access denied'
            $warnSetting.CurrentValue | Should -Match '403'
            $warnSetting.CurrentValue | Should -Match 'Fabric Administrator|Tenant\.Read\.All|permission'
            # T-0977: an app cannot be given a role or scope for this. Say which tenant
            # setting is missing and where the steps are.
            $warnSetting.CurrentValue | Should -Match 'Service principals can access read-only admin APIs'
            $warnSetting.CurrentValue | Should -Match 'docs/user/POWER-BI-SETUP\.md'
            $warnSetting.Remediation | Should -Match 'M365-Assess-Reader'
            $warnSetting.CurrentValue | Should -Not -Match 'endpoint not found'
        }

        AfterAll {
            Remove-Item -Path Function:\Update-CheckProgress -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Import-Module -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
        }
    }

    Context 'when tenant settings API returns 401 Unauthorized' {
        BeforeAll {
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
            function global:Update-CheckProgress { param($CheckId, $Status) }
            function global:Import-Module { }
            function global:Get-PowerBIAccessToken { return @{ 'Authorization' = 'Bearer test' } }
            function global:Invoke-PowerBIRestMethod { throw '401 Unauthorized' }

            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            . $PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1
        }

        It 'should report a permission or role problem for 401 as well' {
            $warnSetting = $settings | Where-Object { $_.Status -eq 'Warning' } | Select-Object -First 1
            $warnSetting.CurrentValue | Should -Match 'Access denied'
            $warnSetting.CurrentValue | Should -Match '401'
            $warnSetting.CurrentValue | Should -Not -Match 'endpoint not found'
        }

        AfterAll {
            Remove-Item -Path Function:\Update-CheckProgress -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Import-Module -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
        }
    }

    Context 'when tenant settings API returns 404 Not Found' {
        BeforeAll {
            # Remove locally-scoped functions from outer BeforeAll so global overrides take effect
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
            function global:Update-CheckProgress { param($CheckId, $Status) }
            function global:Import-Module { }
            function global:Get-PowerBIAccessToken { return @{ 'Authorization' = 'Bearer test' } }
            function global:Invoke-PowerBIRestMethod { throw '404 Not Found' }

            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            $script:notFoundOutput = @(. $PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1)
        }

        It 'should produce settings (at least one Warning from API failure)' {
            $settings | Should -Not -BeNullOrEmpty
            ($settings | Where-Object { $_.Status -eq 'Warning' }) | Should -Not -BeNullOrEmpty
        }

        It 'reports the collector outcome as Failed, not Complete (T-0937)' {
            $outcome = @($script:notFoundOutput | Where-Object {
                $_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome'
            })
            $outcome.Count | Should -Be 1
            $outcome[0].Outcome | Should -Be 'Failed'
            $outcome[0].Reason | Should -Match '404'
        }

        It 'should report an endpoint or API problem, not a role problem' {
            $warnSetting = $settings | Where-Object { $_.Status -eq 'Warning' } | Select-Object -First 1
            $warnSetting.CurrentValue | Should -Match 'endpoint'
            $warnSetting.CurrentValue | Should -Match 'api\.fabric\.microsoft\.com'
            $warnSetting.CurrentValue | Should -Match '404'
            $warnSetting.CurrentValue | Should -Not -Match 'Administrator role|Access denied'
        }

        It 'should keep the failure sentinel with a real CheckId (T-0930)' {
            $warnSetting = $settings | Where-Object { $_.Status -eq 'Warning' } | Select-Object -First 1
            $warnSetting.CheckId | Should -BeLike 'POWERBI-COLLECTOR-000*'
        }

        AfterAll {
            Remove-Item -Path Function:\Update-CheckProgress -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Import-Module -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
        }
    }

    Context 'when Power BI API is unavailable (generic error)' {
        BeforeAll {
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
            function global:Update-CheckProgress { param($CheckId, $Status) }
            function global:Import-Module { }
            function global:Get-PowerBIAccessToken { return @{ 'Authorization' = 'Bearer test' } }
            function global:Invoke-PowerBIRestMethod { throw 'API unavailable' }

            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            . $PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1
            $script:failResult = @($settings)
        }

        It 'returns at least one setting instead of empty result' {
            $script:failResult.Count | Should -BeGreaterThan 0
        }
        It 'returns Warning status when API unavailable' {
            $script:failResult | Where-Object { $_.Status -eq 'Warning' } | Should -Not -BeNullOrEmpty
        }
        It 'does not return only non-Warning/non-Review checks' {
            $unexpected = $script:failResult | Where-Object { $_.Status -ne 'Review' -and $_.Status -ne 'Warning' }
            $unexpected | Should -BeNullOrEmpty
        }

        AfterAll {
            Remove-Item -Path Function:\Update-CheckProgress -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Import-Module -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
        }
    }

    Context 'when a child-process run writes its CSV output (T-0937)' {
        BeforeAll {
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
            function global:Update-CheckProgress { param($CheckId, $Status) }
            function global:Import-Module { }
            function global:Get-PowerBIAccessToken { return @{ 'Authorization' = 'Bearer test' } }
            function global:Invoke-PowerBIRestMethod { throw '403 Forbidden' }

            $script:childCsv = Join-Path -Path $TestDrive -ChildPath '22-PowerBI-Security-Config.csv'
            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            . $PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1 -OutputPath $script:childCsv
        }

        It 'writes the collector outcome beside the CSV for the orchestrator to read' {
            $sidecar = "$script:childCsv.status.json"
            $sidecar | Should -Exist
            $outcome = Get-Content -LiteralPath $sidecar -Raw | ConvertFrom-Json
            $outcome.Outcome | Should -Be 'Failed'
            $outcome.Reason | Should -Match '403'
        }

        AfterAll {
            Remove-Item -Path Function:\Update-CheckProgress -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Import-Module -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
        }
    }

    Context 'when invoked with -NotLicensed for a tenant without Power BI or Fabric licenses' {
        BeforeAll {
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
            function global:Update-CheckProgress { param($CheckId, $Status) }
            function global:Import-Module { }
            $script:tokenCalled = $false
            $script:apiCalled = $false
            function global:Get-PowerBIAccessToken { $script:tokenCalled = $true; throw 'Should not connect when NotLicensed' }
            function global:Invoke-PowerBIRestMethod { $script:apiCalled = $true; throw 'Should not call API when NotLicensed' }

            $script:unlicensedCsv = Join-Path -Path $TestDrive -ChildPath '22-PowerBI-NotLicensed.csv'
            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            $script:unlicensedOutput = @(. $PSScriptRoot/../../src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1 -OutputPath $script:unlicensedCsv -NotLicensed)
            $script:unlicensedRows = @(Import-Csv -Path $script:unlicensedCsv)
        }

        It 'does not attempt Power BI authentication or call the Fabric API' {
            $script:tokenCalled | Should -Be $false
            $script:apiCalled | Should -Be $false
        }

        It 'emits all 12 CIS 9.1.x checks as NotLicensed without a sentinel warning' {
            $script:unlicensedRows.Count | Should -Be 12
            @($script:unlicensedRows | Where-Object { $_.CheckId -like 'POWERBI-COLLECTOR-000*' }).Count | Should -Be 0
            @($script:unlicensedRows | Where-Object { $_.Status -ne 'NotLicensed' }).Count | Should -Be 0
            $script:unlicensedRows[0].CurrentValue | Should -Match 'No Power BI or Microsoft Fabric license'
        }

        It 'does not emit a Failed collector outcome sidecar' {
            "$script:unlicensedCsv.status.json" | Should -Not -Exist
            @($script:unlicensedOutput | Where-Object {
                $_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome'
            }).Count | Should -Be 0
        }

        AfterAll {
            Remove-Item -Path Function:\Update-CheckProgress -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Import-Module -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Get-PowerBIAccessToken -ErrorAction SilentlyContinue
            Remove-Item -Path Function:\Invoke-PowerBIRestMethod -ErrorAction SilentlyContinue
        }
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}
