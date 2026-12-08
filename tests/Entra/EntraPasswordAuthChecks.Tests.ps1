BeforeDiscovery {
    # Nothing needed at discovery time
}

Describe 'EntraPasswordAuthChecks' {
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        function global:Get-MgContext {
            return @{ TenantId = 'test-tenant-id' }
        }

        Mock Import-Module { }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri, $Headers, $ErrorAction)
            switch -Wildcard ($Uri) {
                '*/identitySecurityDefaultsEnforcementPolicy' {
                    return @{ isEnabled = $false }
                }
                '*/identity/conditionalAccess/policies' {
                    return @{ value = @(
                        @{
                            id           = 'ca-1'
                            displayName  = 'Require MFA for all users'
                            state        = 'enabled'
                            conditions   = @{
                                users            = @{ includeUsers = @('All') }
                                clientAppTypes   = @()
                                applications     = @{ includeApplications = @() }
                            }
                            grantControls = @{ builtInControls = @('mfa') }
                        }
                        @{
                            id           = 'ca-2'
                            displayName  = 'Block legacy auth'
                            state        = 'enabled'
                            conditions   = @{
                                users          = @{ includeUsers = @('All') }
                                clientAppTypes = @('exchangeActiveSync', 'other')
                                applications   = @{ includeApplications = @() }
                            }
                            grantControls = @{ builtInControls = @('block') }
                        }
                        @{
                            id           = 'ca-3'
                            displayName  = 'Admin MFA'
                            state        = 'enabled'
                            conditions   = @{
                                users          = @{ includeRoles = @('62e90394-69f5-4237-9190-012177145e10') }
                                clientAppTypes = @()
                                applications   = @{ includeApplications = @() }
                            }
                            grantControls = @{ builtInControls = @('mfa') }
                        }
                        @{
                            id           = 'ca-4'
                            displayName  = 'Azure Management MFA'
                            state        = 'enabled'
                            conditions   = @{
                                users          = @{ includeUsers = @('All') }
                                clientAppTypes = @()
                                applications   = @{ includeApplications = @('797f4846-ba00-4fd7-ba43-dac1f8f63013') }
                            }
                            grantControls = @{ builtInControls = @('mfa') }
                        }
                    )}
                }
                '*/policies/authenticationMethodsPolicy' {
                    return @{
                        authenticationMethodConfigurations = @(
                            @{
                                id    = 'MicrosoftAuthenticator'
                                state = 'enabled'
                                '@odata.type' = '#microsoft.graph.microsoftAuthenticatorAuthenticationMethodConfiguration'
                                # Modern Graph shape: number matching has been enforced tenant-wide
                                # since May 2023, so Graph no longer returns numberMatchingRequiredState
                                # under featureSettings. Only the admin-controllable context toggles remain.
                                featureSettings = @{
                                    displayAppInformationRequiredState = @{ state = 'enabled' }
                                }
                            }
                            @{ id = 'Sms'; state = 'disabled'; '@odata.type' = '#microsoft.graph.smsAuthenticationMethodConfiguration' }
                            @{ id = 'Voice'; state = 'disabled'; '@odata.type' = '#microsoft.graph.voiceAuthenticationMethodConfiguration' }
                            @{ id = 'Email'; state = 'disabled'; '@odata.type' = '#microsoft.graph.emailAuthenticationMethodConfiguration' }
                        )
                        registrationEnforcement = @{
                            authenticationMethodsRegistrationCampaign = @{
                                state          = 'enabled'
                                includeTargets = @( @{ id = 'all_users'; targetType = 'group' } )
                            }
                        }
                        # Modern Graph shape: system-preferred MFA is GA and default-on, so Graph
                        # omits systemCredentialPreferences unless it has been explicitly changed.
                    }
                }
                '*/v1.0/groupSettings' {
                    return @{ value = @(
                        @{
                            displayName = 'Password Rule Settings'
                            values      = @(
                                @{ name = 'EnableBannedPasswordCheck'; value = 'True' }
                                @{ name = 'BannedPasswordList'; value = 'password1,letmein,welcome1' }
                                @{ name = 'LockoutThreshold'; value = '10' }
                                @{ name = 'EnableBannedPasswordCheckOnPremises'; value = 'True' }
                            )
                        }
                    )}
                }
                '*/v1.0/domains' {
                    return @{ value = @(
                        @{ id = 'contoso.com'; isVerified = $true; passwordValidityPeriodInDays = 2147483647 }
                    )}
                }
                '*/v1.0/organization' {
                    return @{ value = @(
                        @{ onPremisesSyncEnabled = $false; onPremisesLastPasswordSyncDateTime = $null }
                    )}
                }
                '*/beta/reports/authenticationMethods/userRegistrationDetails*' {
                    return @{ value = @() }
                }
                '*/organization/*/branding' {
                    return @{ loginPageTextVisibilitySettings = @{ hideKeepMeSignedIn = $true } }
                }
                default {
                    return @{ value = @() }
                }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Common/SecurityConfigHelper.ps1"

        $ctx            = Initialize-SecurityConfig
        $settings       = $ctx.Settings
        $checkIdCounter = $ctx.CheckIdCounter

        function Add-Setting {
            param([string]$Category, [string]$Setting, [string]$CurrentValue,
                  [string]$RecommendedValue, [string]$Status,
                  [string]$CheckId = '', [string]$Remediation = '')
            Add-SecuritySetting -Settings $settings -CheckIdCounter $checkIdCounter `
                -Category $Category -Setting $Setting -CurrentValue $CurrentValue `
                -RecommendedValue $RecommendedValue -Status $Status `
                -CheckId $CheckId -Remediation $Remediation
        }

        $sspr       = $null
        $orgSettings = $null
        $pwSettings  = $null
        $context     = @{ TenantId = 'test-tenant-id' }

        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraPasswordAuthChecks.ps1"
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
        $validStatuses = @('Pass', 'Fail', 'Warning', 'Review', 'Info', 'N/A', 'NotApplicable', 'NotLicensed')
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

    It 'Auth method registration campaign passes when enabled' {
        $check = $settings | Where-Object { $_.Setting -eq 'Auth Method Registration Campaign' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'SMS authentication passes when disabled' {
        $check = $settings | Where-Object { $_.Setting -eq 'SMS Authentication' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'Email OTP authentication passes when disabled' {
        $check = $settings | Where-Object { $_.Setting -eq 'Email OTP Authentication' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'Authenticator fatigue protection passes when both enabled' {
        $check = $settings | Where-Object { $_.Setting -eq 'Authenticator Fatigue Protection' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'System-preferred MFA passes when enabled' {
        $check = $settings | Where-Object { $_.Setting -eq 'System-Preferred MFA' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'Password expiration passes when set to never expire' {
        $check = $settings | Where-Object { $_.Setting -like 'Password Expiration:*' }
        $check | Should -Not -BeNullOrEmpty
        $check[0].Status | Should -Be 'Pass'
    }

    It 'Custom banned password list passes when enforced' {
        $check = $settings | Where-Object { $_.Setting -eq 'Custom Banned Password List Enforced' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'Security defaults enabled check passes when SD is off but CA policies are active' {
        $check = $settings | Where-Object { $_.Setting -eq 'Security Defaults Enabled' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass' -Because 'CA policies provide equivalent coverage'
        $check.CurrentValue | Should -Match 'Conditional Access active'
    }

    It 'Security defaults gap analysis passes when all areas covered by CA' {
        $check = $settings | Where-Object { $_.Setting -eq 'Security Defaults Gap Analysis' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It "'Stay signed in' option passes when hidden in company branding (CIS 5.1.2.5)" {
        $check = $settings | Where-Object { $_.Setting -eq 'Option to Remain Signed In Hidden' }
        $check | Should -Not -BeNullOrEmpty
        $check.CheckId | Should -Match '^ENTRA-SESSION-001\.\d+$'
        $check.Status | Should -Be 'Pass'
    }

    It 'All checks use ENTRA- prefix' {
        $withCheckId = $settings | Where-Object { $_.CheckId -and $_.CheckId.Trim() -ne '' }
        foreach ($s in $withCheckId) {
            $s.CheckId | Should -Match '^ENTRA-' `
                -Because "CheckId '$($s.CheckId)' should start with ENTRA-"
        }
    }

    It 'ENTRA-HYBRID-001 reads the single organization object (T-0950)' {
        # /organization returns exactly one item. An unrolled `if` assignment made
        # $orgValue[0] a hashtable key lookup that returned $null, so the check reported
        # "Organization data not available" for every tenant.
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-HYBRID-001*' }
        $check | Should -Not -BeNullOrEmpty
        $check.CurrentValue | Should -Not -Be 'Organization data not available'
        $check.CurrentValue | Should -Be 'Cloud-only tenant (no directory sync)'
        $check.Status | Should -Be 'NotApplicable'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
    }
}

Describe 'EntraPasswordAuthChecks - Modern schema with disabled states' {
    # Guards the #998/#999 fix against over-loosening: when Graph explicitly returns a
    # disabled state (rather than omitting the property), the checks must still Fail.
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        function global:Get-MgContext {
            return @{ TenantId = 'test-tenant-id' }
        }

        Mock Import-Module { }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri, $Headers, $ErrorAction)
            switch -Wildcard ($Uri) {
                '*/identitySecurityDefaultsEnforcementPolicy' {
                    return @{ isEnabled = $false }
                }
                '*/identity/conditionalAccess/policies' {
                    return @{ value = @() }
                }
                '*/policies/authenticationMethodsPolicy' {
                    return @{
                        authenticationMethodConfigurations = @(
                            @{
                                id    = 'MicrosoftAuthenticator'
                                state = 'enabled'
                                '@odata.type' = '#microsoft.graph.microsoftAuthenticatorAuthenticationMethodConfiguration'
                                # numberMatchingRequiredState omitted (enforced), but the admin
                                # explicitly turned OFF application context display.
                                featureSettings = @{
                                    displayAppInformationRequiredState = @{ state = 'disabled' }
                                }
                            }
                        )
                        registrationEnforcement = @{
                            authenticationMethodsRegistrationCampaign = @{
                                state          = 'disabled'
                                includeTargets = @()
                            }
                        }
                        # System-preferred MFA explicitly disabled by the admin.
                        systemCredentialPreferences = @{ state = 'disabled' }
                    }
                }
                '*/v1.0/groupSettings' { return @{ value = @() } }
                '*/v1.0/domains' {
                    return @{ value = @(
                        @{ id = 'contoso.com'; isVerified = $true; passwordValidityPeriodInDays = 2147483647 }
                    )}
                }
                '*/v1.0/organization' {
                    return @{ value = @(
                        @{ onPremisesSyncEnabled = $false; onPremisesLastPasswordSyncDateTime = $null }
                    )}
                }
                default { return @{ value = @() } }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Common/SecurityConfigHelper.ps1"

        $ctx            = Initialize-SecurityConfig
        $settings       = $ctx.Settings
        $checkIdCounter = $ctx.CheckIdCounter

        function Add-Setting {
            param([string]$Category, [string]$Setting, [string]$CurrentValue,
                  [string]$RecommendedValue, [string]$Status,
                  [string]$CheckId = '', [string]$Remediation = '')
            Add-SecuritySetting -Settings $settings -CheckIdCounter $checkIdCounter `
                -Category $Category -Setting $Setting -CurrentValue $CurrentValue `
                -RecommendedValue $RecommendedValue -Status $Status `
                -CheckId $CheckId -Remediation $Remediation
        }

        $sspr       = $null
        $orgSettings = $null
        $pwSettings  = $null

        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraPasswordAuthChecks.ps1"
    }

    It 'Authenticator fatigue protection fails when application context is explicitly disabled' {
        $check = $settings | Where-Object { $_.Setting -eq 'Authenticator Fatigue Protection' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Fail' -Because 'application context display is off even though number matching is enforced'
    }

    It 'System-preferred MFA fails when explicitly disabled' {
        $check = $settings | Where-Object { $_.Setting -eq 'System-Preferred MFA' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Fail' -Because 'the admin explicitly turned it off'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
    }
}

Describe 'EntraPasswordAuthChecks - Security Defaults ON' {
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        function global:Get-MgContext {
            return @{ TenantId = 'test-tenant-id' }
        }

        Mock Import-Module { }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri, $Headers, $ErrorAction)
            switch -Wildcard ($Uri) {
                '*/identitySecurityDefaultsEnforcementPolicy' {
                    return @{ isEnabled = $true }
                }
                '*/policies/authenticationMethodsPolicy' {
                    return @{
                        authenticationMethodConfigurations = @()
                        registrationEnforcement            = @{
                            authenticationMethodsRegistrationCampaign = @{
                                state          = 'disabled'
                                includeTargets = @()
                            }
                        }
                    }
                }
                '*/v1.0/groupSettings' { return @{ value = @() } }
                '*/v1.0/domains' {
                    return @{ value = @(
                        @{ id = 'contoso.com'; isVerified = $true; passwordValidityPeriodInDays = 90 }
                    )}
                }
                '*/v1.0/organization' {
                    return @{ value = @(
                        @{ onPremisesSyncEnabled = $false }
                    )}
                }
                '*/organization/*/branding' {
                    throw 'Response status code does not indicate success: 404 (Not Found).'
                }
                default { return @{ value = @() } }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Common/SecurityConfigHelper.ps1"

        $ctx            = Initialize-SecurityConfig
        $settings       = $ctx.Settings
        $checkIdCounter = $ctx.CheckIdCounter

        function Add-Setting {
            param([string]$Category, [string]$Setting, [string]$CurrentValue,
                  [string]$RecommendedValue, [string]$Status,
                  [string]$CheckId = '', [string]$Remediation = '')
            Add-SecuritySetting -Settings $settings -CheckIdCounter $checkIdCounter `
                -Category $Category -Setting $Setting -CurrentValue $CurrentValue `
                -RecommendedValue $RecommendedValue -Status $Status `
                -CheckId $CheckId -Remediation $Remediation
        }

        $sspr       = $null
        $orgSettings = $null
        $pwSettings  = $null

        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraPasswordAuthChecks.ps1"
    }

    It 'Security defaults passes when enabled' {
        $check = $settings | Where-Object { $_.Setting -eq 'Security Defaults Enabled' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It "'Stay signed in' option fails when no company branding is configured" {
        $check = $settings | Where-Object { $_.Setting -eq 'Option to Remain Signed In Hidden' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Fail'
        $check.CurrentValue | Should -Match 'no company branding'
    }

    It 'Password expiration fails when not set to never expire' {
        $check = $settings | Where-Object { $_.Setting -like 'Password Expiration:*' }
        $check | Should -Not -BeNullOrEmpty
        $check[0].Status | Should -Be 'Fail'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
    }
}

Describe 'EntraPasswordAuthChecks - Security Defaults OFF no CA' {
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        function global:Get-MgContext {
            return @{ TenantId = 'test-tenant-id' }
        }

        Mock Import-Module { }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri, $Headers, $ErrorAction)
            switch -Wildcard ($Uri) {
                '*/identitySecurityDefaultsEnforcementPolicy' {
                    return @{ isEnabled = $false }
                }
                '*/identity/conditionalAccess/policies' {
                    return @{ value = @() }
                }
                '*/policies/authenticationMethodsPolicy' {
                    return @{
                        authenticationMethodConfigurations = @()
                        registrationEnforcement            = @{
                            authenticationMethodsRegistrationCampaign = @{
                                state          = 'disabled'
                                includeTargets = @()
                            }
                        }
                    }
                }
                '*/v1.0/groupSettings' { return @{ value = @() } }
                '*/v1.0/domains' {
                    return @{ value = @(
                        @{ id = 'contoso.com'; isVerified = $true; passwordValidityPeriodInDays = 2147483647 }
                    )}
                }
                '*/v1.0/organization' {
                    return @{ value = @(
                        @{ onPremisesSyncEnabled = $false; onPremisesLastPasswordSyncDateTime = $null }
                    )}
                }
                default { return @{ value = @() } }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Common/SecurityConfigHelper.ps1"

        $ctx            = Initialize-SecurityConfig
        $settings       = $ctx.Settings
        $checkIdCounter = $ctx.CheckIdCounter

        function Add-Setting {
            param([string]$Category, [string]$Setting, [string]$CurrentValue,
                  [string]$RecommendedValue, [string]$Status,
                  [string]$CheckId = '', [string]$Remediation = '')
            Add-SecuritySetting -Settings $settings -CheckIdCounter $checkIdCounter `
                -Category $Category -Setting $Setting -CurrentValue $CurrentValue `
                -RecommendedValue $RecommendedValue -Status $Status `
                -CheckId $CheckId -Remediation $Remediation
        }

        $sspr       = $null
        $orgSettings = $null
        $pwSettings  = $null

        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraPasswordAuthChecks.ps1"
    }

    It 'Security defaults enabled check fails when SD is off and no CA policies exist' {
        $check = $settings | Where-Object { $_.Setting -eq 'Security Defaults Enabled' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Fail' -Because 'no MFA control is active'
        $check.CurrentValue | Should -Be 'False'
    }

    It 'Security defaults gap analysis fails when no CA areas are covered' {
        $check = $settings | Where-Object { $_.Setting -eq 'Security Defaults Gap Analysis' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Fail'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
    }
}

Describe 'EntraPasswordAuthChecks - Modern schema with default states' {
    # Graph can return a control at the advancedConfigState value 'default' (Microsoft-managed)
    # instead of omitting it. For number matching and system-preferred MFA, 'default' means ON,
    # so both checks must Pass. Guards consistency between the two fixes.
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        function global:Get-MgContext {
            return @{ TenantId = 'test-tenant-id' }
        }

        Mock Import-Module { }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri, $Headers, $ErrorAction)
            switch -Wildcard ($Uri) {
                '*/identitySecurityDefaultsEnforcementPolicy' {
                    return @{ isEnabled = $false }
                }
                '*/identity/conditionalAccess/policies' {
                    return @{ value = @() }
                }
                '*/policies/authenticationMethodsPolicy' {
                    return @{
                        authenticationMethodConfigurations = @(
                            @{
                                id    = 'MicrosoftAuthenticator'
                                state = 'enabled'
                                '@odata.type' = '#microsoft.graph.microsoftAuthenticatorAuthenticationMethodConfiguration'
                                # 'default' = Microsoft-managed = on. Microsoft enables both
                                # number matching and application context by default, so the
                                # check must treat both the same way.
                                featureSettings = @{
                                    numberMatchingRequiredState        = @{ state = 'default' }
                                    displayAppInformationRequiredState = @{ state = 'default' }
                                }
                            }
                        )
                        registrationEnforcement = @{
                            authenticationMethodsRegistrationCampaign = @{
                                state          = 'disabled'
                                includeTargets = @()
                            }
                        }
                        systemCredentialPreferences = @{ state = 'default' }
                    }
                }
                '*/v1.0/groupSettings' { return @{ value = @() } }
                '*/v1.0/domains' {
                    return @{ value = @(
                        @{ id = 'contoso.com'; isVerified = $true; passwordValidityPeriodInDays = 2147483647 }
                    )}
                }
                '*/v1.0/organization' {
                    return @{ value = @(
                        @{ onPremisesSyncEnabled = $false; onPremisesLastPasswordSyncDateTime = $null }
                    )}
                }
                default { return @{ value = @() } }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Common/SecurityConfigHelper.ps1"

        $ctx            = Initialize-SecurityConfig
        $settings       = $ctx.Settings
        $checkIdCounter = $ctx.CheckIdCounter

        function Add-Setting {
            param([string]$Category, [string]$Setting, [string]$CurrentValue,
                  [string]$RecommendedValue, [string]$Status,
                  [string]$CheckId = '', [string]$Remediation = '')
            Add-SecuritySetting -Settings $settings -CheckIdCounter $checkIdCounter `
                -Category $Category -Setting $Setting -CurrentValue $CurrentValue `
                -RecommendedValue $RecommendedValue -Status $Status `
                -CheckId $CheckId -Remediation $Remediation
        }

        $sspr       = $null
        $orgSettings = $null
        $pwSettings  = $null

        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraPasswordAuthChecks.ps1"
    }

    It 'Authenticator fatigue protection passes when number matching and app context are at default (Microsoft-managed)' {
        $check = $settings | Where-Object { $_.Setting -eq 'Authenticator Fatigue Protection' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass' -Because "'default' means on for both number matching and app context"
        $check.CurrentValue | Should -Match 'App context: default'
    }

    It 'System-preferred MFA passes when at default' {
        $check = $settings | Where-Object { $_.Setting -eq 'System-Preferred MFA' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass' -Because "'default' system-preferred MFA is on"
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
    }
}

Describe 'EntraPasswordAuthChecks - ENTRA-PASSWORD-005 without directory settings (T-0956)' {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        function global:Get-MgContext { return @{ TenantId = 'test-tenant-id' } }

        Mock Import-Module { }

        # Hybrid tenant whose directory has no 'Password Rule Settings' object.
        $script:syncEnabled = $true
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri, $Headers, $ErrorAction)
            switch -Wildcard ($Uri) {
                '*/identitySecurityDefaultsEnforcementPolicy' { return @{ isEnabled = $false } }
                '*/v1.0/groupSettings' { return @{ value = @() } }
                '*/v1.0/organization' {
                    return @{ value = @( @{ onPremisesSyncEnabled = $script:syncEnabled } ) }
                }
                default { return @{ value = @() } }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Common/SecurityConfigHelper.ps1"

        function Invoke-PasswordChecks {
            $ctx            = Initialize-SecurityConfig
            $settings       = $ctx.Settings
            $checkIdCounter = $ctx.CheckIdCounter
            function Add-Setting {
                param([string]$Category, [string]$Setting, [string]$CurrentValue,
                      [string]$RecommendedValue, [string]$Status,
                      [string]$CheckId = '', [string]$Remediation = '')
                Add-SecuritySetting -Settings $settings -CheckIdCounter $checkIdCounter -Category $Category -Setting $Setting -CurrentValue $CurrentValue -RecommendedValue $RecommendedValue -Status $Status -CheckId $CheckId -Remediation $Remediation
            }
            # Matches Get-EntraSecurityConfig: section 14 has not run yet, so $orgSettings is $null.
            $sspr        = $null
            $orgSettings = $null
            $pwSettings  = $null
            . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraPasswordAuthChecks.ps1" -WarningAction SilentlyContinue
            return , $settings
        }

        $hybrid = Invoke-PasswordChecks
        $script:syncEnabled = $false
        $cloudOnly = Invoke-PasswordChecks
    }

    It 'reports PASSWORD-005 as Info with the PASSWORD-002 wording on a hybrid tenant' {
        $check = $hybrid | Where-Object { $_.Setting -eq 'Password Protection On-Premises' }
        $check.Status | Should -Be 'Info'
        $check.CurrentValue | Should -Be 'Directory settings not configured (using Entra defaults)'
    }

    It 'reports PASSWORD-002 as Info when the settings list has no Password Rule Settings' {
        $check = $hybrid | Where-Object { $_.Setting -eq 'Custom Banned Password Protection' }
        $check.Status | Should -Be 'Info'
        $check.CurrentValue | Should -Be 'Directory settings not configured (using Entra defaults)'
    }

    It 'reads the organization itself and reports PASSWORD-005 not applicable on a cloud-only tenant' {
        $check = $cloudOnly | Where-Object { $_.Setting -eq 'Password Protection On-Premises' }
        $check.Status | Should -Be 'NotApplicable'
        $check.CurrentValue | Should -Be 'Not applicable (cloud-only tenant)'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Invoke-PasswordChecks -ErrorAction SilentlyContinue
    }
}

Describe 'ENTRA-HYBRID-001 (CIS 5.1.8.1 Password Hash Sync via /beta/organization)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Common/SecurityConfigHelper.ps1"
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        function global:Get-MgContext { return @{ TenantId = 'test-tenant-id' } }
        Mock Import-Module { }

        function Invoke-HybridPhsCheck {
            param(
                [bool]$OnPremSync = $true,
                $BetaPhsTimestamp = '2026-12-07T20:45:00Z'
            )
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri)
                switch -Wildcard ($Uri) {
                    '*/beta/organization' {
                        return @{ value = @(
                            @{
                                onPremisesSyncEnabled              = $OnPremSync
                                onPremisesLastSyncDateTime         = '2026-12-07T21:00:00Z'
                                onPremisesLastPasswordSyncDateTime = $BetaPhsTimestamp
                            }
                        )}
                    }
                    '*/v1.0/organization' {
                        # Real Graph v1.0 omits onPremisesLastPasswordSyncDateTime
                        return @{ value = @(
                            @{
                                onPremisesSyncEnabled      = $OnPremSync
                                onPremisesLastSyncDateTime = '2026-12-07T21:00:00Z'
                            }
                        )}
                    }
                    default { return @{ value = @() } }
                }
            }
            $ctx = Initialize-SecurityConfig
            $settings = $ctx.Settings
            $checkIdCounter = $ctx.CheckIdCounter
            $sspr = $null
            $orgSettings = $null
            $pwSettings = $null
            . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraPasswordAuthChecks.ps1" -WarningAction SilentlyContinue
            return ($settings | Where-Object { $_.CheckId -like 'ENTRA-HYBRID-001*' } | Select-Object -First 1)
        }
    }

    It 'passes on a hybrid tenant when /beta/organization returns onPremisesLastPasswordSyncDateTime even though /v1.0 omits it' {
        $check = Invoke-HybridPhsCheck -OnPremSync $true -BetaPhsTimestamp '2026-12-07T20:45:00Z'
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Match 'Enabled \(last sync: 2026-12-07T20:45:00Z\)'
        $check.EvidenceSource | Should -Be '/beta/organization'
        $check.Evidence.onPremisesLastPasswordSyncDateTime | Should -Be '2026-12-07T20:45:00Z'
    }

    It 'warns on a hybrid tenant when /beta/organization has no onPremisesLastPasswordSyncDateTime' {
        $check = Invoke-HybridPhsCheck -OnPremSync $true -BetaPhsTimestamp $null
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Warning'
        $check.CurrentValue | Should -Match 'no PHS timestamp found'
    }

    It 'reports NotApplicable on a cloud-only tenant' {
        $check = Invoke-HybridPhsCheck -OnPremSync $false -BetaPhsTimestamp $null
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'NotApplicable'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Invoke-HybridPhsCheck -ErrorAction SilentlyContinue
    }
}
