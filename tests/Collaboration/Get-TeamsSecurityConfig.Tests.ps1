BeforeDiscovery {
    # Nothing needed at discovery time
}

Describe 'Get-TeamsSecurityConfig' {
    BeforeAll {
        # Stub the progress function so Add-Setting's guard passes
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        # Stub Get-MgContext so the connection check passes (delegated auth)
        function Get-MgContext {
            return @{
                TenantId = 'test-tenant-id'
                AuthType = 'Delegated'
                Account  = 'admin@contoso.com'
            }
        }

        # Stub Get-MgSubscribedSku to return a Teams-capable license
        function Get-MgSubscribedSku {
            return @(
                @{
                    SkuPartNumber = 'SPE_E5'
                    ConsumedUnits = 5
                    ServicePlans  = @(
                        @{ ServicePlanId = '57ff2da0-773e-42df-b2af-ffb7a2317929'; ProvisioningStatus = 'Success' }
                    )
                }
            )
        }

        # Mock Invoke-MgGraphRequest with realistic Teams data
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            switch -Wildcard ($Uri) {
                '*/v1.0/teamwork/teamsAppSettings' {
                    return @{
                        isChatResourceSpecificConsentEnabled = $false
                    }
                }
                '*/beta/teamwork/teamsClientConfiguration' {
                    return @{
                        allowTeamsConsumer        = $false
                        allowTeamsConsumerInbound = $false
                        allowDropBox              = $false
                        allowBox                  = $false
                        allowGoogleDrive          = $false
                        allowShareFile            = $false
                        allowEgnyte               = $false
                        allowEmailIntoChannel     = $false
                        allowFederatedUsers       = $false
                        allowedDomains            = @()
                        allowPublicUsers          = $false
                    }
                }
                '*/beta/teamwork/teamsMeetingPolicy' {
                    return @{
                        allowAnonymousUsersToJoinMeeting            = $false
                        allowAnonymousUsersToStartMeeting           = $false
                        autoAdmittedUsers                           = 'EveryoneInCompanyExcludingGuests'
                        allowPSTNUsersToBypassLobby                 = $false
                        allowExternalParticipantGiveRequestControl  = $false
                        meetingChatEnabledType                      = 'EnabledExceptAnonymous'
                        designatedPresenterRoleMode                 = 'OrganizerOnlyUserOverride'
                        allowExternalNonTrustedMeetingChat          = $false
                        allowCloudRecording                         = $false
                    }
                }
                '*/v1.0/teamwork' {
                    return @{ id = 'teamwork' }
                }
                default {
                    return @{ value = @() }
                }
            }
        }

        # Run the collector by dot-sourcing it
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Collaboration/Get-TeamsSecurityConfig.ps1"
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

    It 'All CheckIds use the TEAMS- prefix' {
        $withCheckId = $settings | Where-Object { $_.CheckId -and $_.CheckId.Trim() -ne '' }
        foreach ($s in $withCheckId) {
            $s.CheckId | Should -Match '^TEAMS-' `
                -Because "CheckId '$($s.CheckId)' should use TEAMS- prefix"
        }
    }

    It 'Chat resource-specific consent passes when disabled' {
        $appCheck = $settings | Where-Object {
            $_.CheckId -like 'TEAMS-APPS-001*' -and $_.Setting -eq 'Chat Resource-Specific Consent'
        }
        $appCheck | Should -Not -BeNullOrEmpty
        $appCheck.Status | Should -Be 'Pass'
    }

    It 'Communication with unmanaged Teams users passes when disabled' {
        $consumerCheck = $settings | Where-Object {
            $_.CheckId -like 'TEAMS-EXTACCESS-001*' -and $_.Setting -eq 'Communication with Unmanaged Teams Users'
        }
        $consumerCheck | Should -Not -BeNullOrEmpty
        $consumerCheck.Status | Should -Be 'Pass'
    }

    It 'Anonymous users join meeting passes when disabled' {
        $anonCheck = $settings | Where-Object {
            $_.CheckId -like 'TEAMS-MEETING-001*' -and $_.Setting -eq 'Anonymous Users Can Join Meeting'
        }
        $anonCheck | Should -Not -BeNullOrEmpty
        $anonCheck.Status | Should -Be 'Pass'
    }

    It 'Third-party cloud storage passes when all disabled' {
        $cloudCheck = $settings | Where-Object {
            $_.CheckId -like 'TEAMS-CLIENT-001*' -and $_.Setting -eq 'Third-Party Cloud Storage'
        }
        $cloudCheck | Should -Not -BeNullOrEmpty
        $cloudCheck.Status | Should -Be 'Pass'
    }

    It 'External domain access passes when disabled' {
        $extDomain = $settings | Where-Object {
            $_.CheckId -like 'TEAMS-EXTACCESS-003*' -and $_.Setting -eq 'External Domain Access'
        }
        $extDomain | Should -Not -BeNullOrEmpty
        $extDomain.Status | Should -Be 'Pass'
    }

    It 'Default presenter role passes when OrganizerOnlyUserOverride' {
        $presenterCheck = $settings | Where-Object {
            $_.CheckId -like 'TEAMS-MEETING-007*' -and $_.Setting -eq 'Default Presenter Role'
        }
        $presenterCheck | Should -Not -BeNullOrEmpty
        $presenterCheck.Status | Should -Be 'Pass'
    }

    It 'Produces settings across multiple categories' {
        $categories = $settings | Select-Object -ExpandProperty Category -Unique
        $categories.Count | Should -BeGreaterOrEqual 3
    }

    It 'Returns at least 17 checks' {
        $settings.Count | Should -BeGreaterOrEqual 17
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-TeamsSecurityConfig - sovereign-cloud endpoint gaps emit Skipped (#940)' {
    # In GCC High the beta /teamwork/teamsClientConfiguration and
    # /teamwork/teamsMeetingPolicy endpoints return 400 (no v1.0 equivalent exists,
    # confirmed against Microsoft's Graph v1.0 Teams API reference). Rather than
    # WARN-and-omit, the dependent checks must emit Skipped so they appear in the
    # report's not-assessed group. The v1.0 endpoints (teamsAppSettings, teamwork)
    # still return data and their checks must still run.
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }
        function global:Get-MgContext {
            return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated'; Account = 'admin@contoso.com' }
        }
        function global:Get-MgSubscribedSku {
            return @(
                @{
                    SkuPartNumber = 'SPE_E5_USGOV_GCCHIGH'
                    ConsumedUnits = 5
                    ServicePlans  = @(
                        @{ ServicePlanId = '9953b155-8aef-4c56-92f3-72b0487fce41'; ProvisioningStatus = 'Success' }
                    )
                }
            )
        }
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            switch -Wildcard ($Uri) {
                '*teamsClientConfiguration*' { throw 'Response status code does not indicate success: BadRequest (Bad Request).' }
                '*teamsMeetingPolicy*'       { throw 'Response status code does not indicate success: BadRequest (Bad Request).' }
                '*/v1.0/teamwork/teamsAppSettings' { return @{ isChatResourceSpecificConsentEnabled = $false } }
                '*/v1.0/teamwork'                  { return @{ id = 'teamwork' } }
                default                            { return @{ value = @() } }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        $script:collectorOutput = . "$PSScriptRoot/../../src/M365-Assess/Collaboration/Get-TeamsSecurityConfig.ps1"
    }

    It 'emits Skipped for every meeting-policy check when the endpoint 400s' {
        $meeting = $settings | Where-Object { $_.CheckId -like 'TEAMS-MEETING-*' }
        $meeting | Should -Not -BeNullOrEmpty
        ($meeting | Where-Object { $_.Status -ne 'Skipped' }) | Should -BeNullOrEmpty
    }

    It 'emits Skipped for every client-configuration check when the endpoint 400s' {
        $clientChecks = $settings | Where-Object {
            $_.CheckId -like 'TEAMS-EXTACCESS-*' -or $_.CheckId -like 'TEAMS-CLIENT-*'
        }
        $clientChecks | Should -Not -BeNullOrEmpty
        ($clientChecks | Where-Object { $_.Status -ne 'Skipped' }) | Should -BeNullOrEmpty
    }

    It 'still runs checks from v1.0 endpoints that work (teamsAppSettings -> Pass)' {
        $apps = $settings | Where-Object { $_.CheckId -like 'TEAMS-APPS-001*' }
        $apps | Should -Not -BeNullOrEmpty
        $apps.Status | Should -Be 'Pass'
    }

    It 'reports the collector outcome as Partial when endpoints were unavailable (T-0937)' {
        $outcome = @($script:collectorOutput | Where-Object {
            $_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome'
        })
        $outcome.Count | Should -Be 1
        $outcome[0].Outcome | Should -Be 'Partial'
        $outcome[0].Reason | Should -Match 'teamsMeetingPolicy'
        $outcome[0].Reason | Should -Match 'teamsClientConfiguration'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgSubscribedSku -ErrorAction SilentlyContinue
    }
}

Describe 'Get-TeamsSecurityConfig - App-Only Auth (T-0937)' {
    # An app-only run cannot read the Graph /teamwork/* endpoints (HTTP 412). The
    # collector must list every Teams check as Skipped with the reason and report
    # itself as Skipped -- never as a clean Complete run with no items.
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        # Stub Get-MgContext as app-only auth (no Account, has AppName)
        function Get-MgContext {
            return @{
                TenantId = 'test-tenant-id'
                AuthType = 'AppOnly'
                AppName  = 'TestApp'
            }
        }

        # Capture the output from the collector
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        $script:collectorOutput = . "$PSScriptRoot/../../src/M365-Assess/Collaboration/Get-TeamsSecurityConfig.ps1"
        $script:outcome = @($script:collectorOutput | Where-Object {
            $_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome'
        })
        $script:rows = @($script:collectorOutput | Where-Object {
            -not ($_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome')
        })
    }

    It 'emits each Teams check as Skipped with app-only-not-supported reason' {
        $script:rows.Count | Should -BeGreaterThan 0
        foreach ($row in $script:rows) {
            $row.CheckId | Should -Match '^TEAMS-'
            $row.Status | Should -Be 'Skipped' -Because "check $($row.CheckId) must not report a result it never collected"
            $row.CurrentValue | Should -Be 'Not assessed'
            $row.Remediation | Should -Match 'app-only not supported'
        }
    }

    It 'does not return an empty result (no Complete with 0 items)' {
        @($script:rows | Where-Object { $_.CheckId -like 'TEAMS-MEETING-*' }).Count | Should -Be 9
    }

    It 'reports the collector outcome as Skipped with a reason' {
        $script:outcome.Count | Should -Be 1
        $script:outcome[0].Outcome | Should -Be 'Skipped'
        $script:outcome[0].Reason | Should -Match 'app-only not supported'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-TeamsSecurityConfig - Sovereign Cloud Teams Licenses (#940 gate)' {
    # The 2026-06-12 GCC High live run showed the license gate false-negativing on a
    # tenant with 5 assigned SPE_E5_USGOV_GCCHIGH seats: the gate only knew the
    # commercial TEAMS1 plan id (plus a GUID that is actually WHITEBOARD_PLAN3).
    # Sovereign clouds use distinct Teams service plans, verified against Microsoft's
    # licensing-service-plan-reference CSV:
    #   GCC      TEAMS_GOV         304767db-7d23-49e8-a945-4a7eb65f9f28
    #   GCC High TEAMS_AR_GCCHIGH  9953b155-8aef-4c56-92f3-72b0487fce41
    #   DoD      TEAMS_AR_DOD      fd500458-c24c-478e-856c-a6067a8376cd

    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        function global:Get-MgContext {
            return @{
                TenantId = 'test-tenant-id'
                AuthType = 'Delegated'
                Account  = 'admin@contoso.com'
            }
        }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            return @{ value = @() }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
    }

    It 'should proceed with Teams checks when the tenant has <CloudName> licensing' -ForEach @(
        @{ CloudName = 'GCC';      SkuPart = 'M365_G5_GOV';          PlanId = '304767db-7d23-49e8-a945-4a7eb65f9f28' }
        @{ CloudName = 'GCC High'; SkuPart = 'SPE_E5_USGOV_GCCHIGH'; PlanId = '9953b155-8aef-4c56-92f3-72b0487fce41' }
        @{ CloudName = 'DoD';      SkuPart = 'SPE_E5_USGOV_DOD';     PlanId = 'fd500458-c24c-478e-856c-a6067a8376cd' }
    ) {
        $localSkuPart = $SkuPart
        $localPlanId  = $PlanId
        function global:Get-MgSubscribedSku {
            return @(
                @{
                    SkuPartNumber = $localSkuPart
                    ConsumedUnits = 5
                    ServicePlans  = @(
                        @{ ServicePlanId = $localPlanId; ProvisioningStatus = 'Success' }
                    )
                }
            )
        }

        $output = . "$PSScriptRoot/../../src/M365-Assess/Collaboration/Get-TeamsSecurityConfig.ps1"

        # The license gate must not skip — the collector should reach the checks
        # and emit settings (mocked Graph responses produce Review/Fail results).
        @($output).Count | Should -BeGreaterThan 0 `
            -Because "a $CloudName tenant with an assigned Teams service plan must not be skipped"
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgSubscribedSku -ErrorAction SilentlyContinue
    }
}

Describe 'Get-TeamsSecurityConfig - No Teams License' {
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        # Stub Get-MgContext as delegated auth
        function Get-MgContext {
            return @{
                TenantId = 'test-tenant-id'
                AuthType = 'Delegated'
                Account  = 'admin@contoso.com'
            }
        }

        # Return SKUs with no Teams service plans
        function Get-MgSubscribedSku {
            return @(
                @{
                    SkuPartNumber = 'EXCHANGESTANDARD'
                    ConsumedUnits = 5
                    ServicePlans  = @(
                        @{ ServicePlanId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'; ProvisioningStatus = 'Success' }
                    )
                }
            )
        }

        # Capture the output from the collector
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        $script:collectorOutput = . "$PSScriptRoot/../../src/M365-Assess/Collaboration/Get-TeamsSecurityConfig.ps1"
    }

    It 'Returns no check rows when no Teams license is detected' {
        $checkRows = @($script:collectorOutput | Where-Object {
            -not ($_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome')
        })
        $checkRows.Count | Should -Be 0
    }

    It 'reports the collector outcome as Skipped (T-0937)' {
        $outcome = @($script:collectorOutput | Where-Object {
            $_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome'
        })
        $outcome.Count | Should -Be 1
        $outcome[0].Outcome | Should -Be 'Skipped'
        $outcome[0].Reason | Should -Match 'No Teams licenses'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-TeamsSecurityConfig - certificate sign-in reads through Teams PowerShell (T-0982)' {
    # Graph /teamwork/* rejects app-only tokens. When a Teams PowerShell session is open
    # the collector reads the same settings with the Get-Cs* cmdlets instead.
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        function Get-MgContext {
            return @{ TenantId = 'test-tenant-id'; AuthType = 'AppOnly'; AppName = 'TestApp' }
        }

        function Get-MgSubscribedSku {
            return @(@{
                    SkuPartNumber = 'SPE_E5'
                    ConsumedUnits = 5
                    ServicePlans  = @(@{ ServicePlanId = '57ff2da0-773e-42df-b2af-ffb7a2317929'; ProvisioningStatus = 'Success' })
                })
        }

        # Graph as it answers an app-only token: the app settings are refused, the
        # workload probe works.
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            if ($Uri -like '*/teamwork/teamsAppSettings') { throw 'HTTP 412 Precondition Failed: not supported in application-only context' }
            if ($Uri -like '*/beta/teamwork/*') { throw 'HTTP 400 Bad Request' }
            return @{ id = 'teamwork'; isTeamsEnabled = $true }
        }

        # The tenant as Teams PowerShell returns it. Tests change these objects in place.
        $TeamsTenant = @{
            Federation = [PSCustomObject]@{
                AllowFederatedUsers            = $true
                AllowTeamsConsumer             = $false
                AllowTeamsConsumerInbound      = $false
                AllowedDomains                 = 'AllowAllKnownDomains'
                ExternalAccessWithTrialTenants = 'Blocked'
            }
            Client     = [PSCustomObject]@{
                AllowDropBox = $false; AllowBox = $false; AllowGoogleDrive = $false; AllowShareFile = $false; AllowEgnyte = $false
                AllowEmailIntoChannel = $false
            }
            Meeting    = [PSCustomObject]@{
                AllowAnonymousUsersToJoinMeeting           = $false
                AllowAnonymousUsersToStartMeeting          = $false
                AutoAdmittedUsers                          = 'EveryoneInCompanyExcludingGuests'
                AllowPSTNUsersToBypassLobby                = $false
                AllowExternalParticipantGiveRequestControl = $false
                MeetingChatEnabledType                     = 'EnabledExceptAnonymous'
                DesignatedPresenterRoleMode                = 'OrganizerOnlyUserOverride'
                AllowExternalNonTrustedMeetingChat         = $false
                AllowCloudRecording                        = $false
            }
            Messaging  = [PSCustomObject]@{ AllowSecurityEndUserReporting = $true }
            Apps       = [PSCustomObject]@{ GlobalCatalogAppsType = 'AllowedAppList'; GlobalCatalogApps = @() }
        }
        function Get-CsTenantFederationConfiguration { param($Identity) $TeamsTenant.Federation }
        function Get-CsTeamsClientConfiguration { param($Identity) $TeamsTenant.Client }
        function Get-CsTeamsMeetingPolicy { param($Identity) $TeamsTenant.Meeting }
        function Get-CsTeamsMessagingPolicy { param($Identity) $TeamsTenant.Messaging }
        function Get-CsTeamsAppPermissionPolicy { param($Identity) $TeamsTenant.Apps }

        function Invoke-TeamsCollector {
            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            $output = @(. "$PSScriptRoot/../../src/M365-Assess/Collaboration/Get-TeamsSecurityConfig.ps1")
            [PSCustomObject]@{
                Rows    = @($output | Where-Object { -not ($_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome') })
                Outcome = @($output | Where-Object { $_.PSObject.TypeNames -contains 'M365Assess.CollectorOutcome' })
            }
        }
    }

    Context 'a tenant set the way CIS asks' {
        BeforeAll {
            $TeamsTenant.Federation.AllowFederatedUsers = $false
            $script:run = Invoke-TeamsCollector
        }

        It 'assesses every CIS Teams check instead of skipping it' {
            $cis = @($script:run.Rows | Where-Object { $_.CheckId -notlike 'TEAMS-APPS-001*' -and $_.CheckId -notlike 'TEAMS-INFO-001*' })
            $cis.Count | Should -Be 17
            $cis | Where-Object { $_.Status -ne 'Pass' } | ForEach-Object { "$($_.CheckId): $($_.Status)" } | Should -BeNullOrEmpty
        }

        It 'lists the one Graph-only check as Skipped with the reason, without marking the collector Partial' {
            $row = $script:run.Rows | Where-Object { $_.CheckId -like 'TEAMS-APPS-001*' }
            $row.Status | Should -Be 'Skipped'
            $row.Remediation | Should -Match 'certificate \(app-only\) sign-in'
            $script:run.Outcome.Count | Should -Be 0
        }

        It 'reports the Teams workload as active' {
            ($script:run.Rows | Where-Object { $_.CheckId -like 'TEAMS-INFO-001*' }).Status | Should -Be 'Info'
        }

        It 'evaluates app permission policy and security reporting, which Graph cannot read' {
            $apps = $script:run.Rows | Where-Object { $_.CheckId -like 'TEAMS-APPS-002*' }
            $apps.Status | Should -Be 'Pass'
            $apps.CurrentValue | Should -Be 'Third-party apps blocked'
            ($script:run.Rows | Where-Object { $_.CheckId -like 'TEAMS-REPORTING-001*' }).CurrentValue | Should -Be 'Enabled in the Global messaging policy'
        }
    }

    Context 'a tenant with settings left open' {
        BeforeAll {
            $TeamsTenant.Federation.AllowFederatedUsers = $true
            $TeamsTenant.Federation.AllowedDomains = 'AllowAllKnownDomains'
            $TeamsTenant.Federation.ExternalAccessWithTrialTenants = 'Allowed'
            $TeamsTenant.Federation.AllowTeamsConsumer = $true
            $TeamsTenant.Client.AllowDropBox = $true
            $TeamsTenant.Meeting.AllowAnonymousUsersToJoinMeeting = $true
            $TeamsTenant.Meeting.AutoAdmittedUsers = 'Everyone'
            $TeamsTenant.Messaging.AllowSecurityEndUserReporting = $false
            $TeamsTenant.Apps.GlobalCatalogAppsType = 'BlockedAppList'
            $script:run = Invoke-TeamsCollector
        }

        It 'fails <CheckId> with the value <Value>' -ForEach @(
            @{ CheckId = 'TEAMS-EXTACCESS-001'; Value = 'True' }
            @{ CheckId = 'TEAMS-EXTACCESS-003'; Value = 'Open to all domains' }
            @{ CheckId = 'TEAMS-EXTACCESS-004'; Value = 'Allowed' }
            @{ CheckId = 'TEAMS-CLIENT-001'; Value = 'Enabled: DropBox' }
            @{ CheckId = 'TEAMS-MEETING-001'; Value = 'True' }
            @{ CheckId = 'TEAMS-MEETING-003'; Value = 'Everyone' }
            @{ CheckId = 'TEAMS-APPS-002'; Value = 'All third-party apps allowed' }
            @{ CheckId = 'TEAMS-REPORTING-001'; Value = 'Disabled in the Global messaging policy' }
        ) {
            $row = $script:run.Rows | Where-Object { $_.CheckId -like "$CheckId*" }
            $row.Status | Should -Be 'Fail'
            $row.CurrentValue | Should -Be $Value
        }

        It 'still passes the settings that were not changed' {
            ($script:run.Rows | Where-Object { $_.CheckId -like 'TEAMS-MEETING-009*' }).Status | Should -Be 'Pass'
        }
    }

    Context 'external access limited to an allow list' {
        BeforeAll {
            $TeamsTenant.Federation.AllowFederatedUsers = $true
            $TeamsTenant.Federation.AllowedDomains = [PSCustomObject]@{
                AllowedDomain = @([PSCustomObject]@{ Domain = 'partner.example' }, [PSCustomObject]@{ Domain = 'supplier.example' })
            }
            $script:run = Invoke-TeamsCollector
        }

        It 'passes 8.2.1 and counts the domains' {
            $row = $script:run.Rows | Where-Object { $_.CheckId -like 'TEAMS-EXTACCESS-003*' }
            $row.Status | Should -Be 'Pass'
            $row.CurrentValue | Should -Be 'Restricted to 2 domains'
        }
    }

    Context 'one Teams cmdlet fails' {
        BeforeAll {
            function Get-CsTeamsMeetingPolicy { param($Identity) throw 'Access denied' }
            $script:run = Invoke-TeamsCollector
        }

        It 'skips the meeting checks, names the cmdlet, and reports Partial' {
            $meeting = @($script:run.Rows | Where-Object { $_.CheckId -like 'TEAMS-MEETING-*' })
            $meeting.Count | Should -Be 9
            $meeting | ForEach-Object { $_.Status | Should -Be 'Skipped' }
            $meeting[0].Remediation | Should -Match 'Get-CsTeamsMeetingPolicy'
            $script:run.Outcome[0].Outcome | Should -Be 'Partial'
            $script:run.Outcome[0].Reason | Should -Match 'Get-CsTeamsMeetingPolicy'
        }

        It 'still assesses the settings other cmdlets returned' {
            ($script:run.Rows | Where-Object { $_.CheckId -like 'TEAMS-CLIENT-002*' }).Status | Should -Be 'Pass'
        }
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-TeamsSecurityConfig - CIS 8.2.4 is the trial-tenant setting (T-0981)' {
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }
        function Get-MgContext {
            return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated'; Account = 'admin@contoso.com' }
        }
        function Get-MgSubscribedSku {
            return @(@{
                    SkuPartNumber = 'SPE_E5'
                    ConsumedUnits = 5
                    ServicePlans  = @(@{ ServicePlanId = '57ff2da0-773e-42df-b2af-ffb7a2317929'; ProvisioningStatus = 'Success' })
                })
        }
        $GraphClientConfig = @{ allowTeamsConsumer = $false; allowFederatedUsers = $false; allowedDomains = @(); allowPublicUsers = $false }
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            if ($Uri -like '*/beta/teamwork/teamsClientConfiguration') { return $GraphClientConfig }
            return @{ id = 'teamwork' }
        }
        function Get-TrialTenantRow {
            . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
            . "$PSScriptRoot/../../src/M365-Assess/Collaboration/Get-TeamsSecurityConfig.ps1" | Out-Null
            $settings | Where-Object { $_.CheckId -like 'TEAMS-EXTACCESS-004*' }
        }
    }

    It 'is Review, not Pass, when the source does not return the setting' {
        $row = Get-TrialTenantRow
        $row.Setting | Should -Be 'Communication with Trial Teams Tenants'
        $row.Status | Should -Be 'Review'
    }

    It 'passes when trial tenants are blocked and fails when they are allowed' {
        $GraphClientConfig['externalAccessWithTrialTenants'] = 'Blocked'
        (Get-TrialTenantRow).Status | Should -Be 'Pass'
        $GraphClientConfig['externalAccessWithTrialTenants'] = 'Allowed'
        (Get-TrialTenantRow).Status | Should -Be 'Fail'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}
