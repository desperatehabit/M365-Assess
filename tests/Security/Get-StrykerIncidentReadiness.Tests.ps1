BeforeDiscovery {
    # Nothing needed at discovery time
}

Describe 'Get-StrykerIncidentReadiness' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"

        function Get-MgContext { return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated' } }
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        # Stub Mg cmdlets so Pester's Mock can find them even when
        # Microsoft.Graph isn't imported (local runs); CI has them anyway.
        function Get-MgDirectoryRole { param($Filter) }
        function Get-MgDirectoryRoleMemberAsUser { param($DirectoryRoleId, [switch]$All) }
        function Get-MgIdentityConditionalAccessPolicy { param([switch]$All) }
        function Get-MgServicePrincipal { param($Filter, [switch]$All) }
        function Invoke-MgGraphRequest { param($Method, $Uri, $Body, $ErrorAction) }

        Mock Import-Module { }

        # Mock Graph calls for admin role checks
        Mock Get-MgDirectoryRole {
            return @(
                [PSCustomObject]@{ Id = 'ga-role-id'; DisplayName = 'Global Administrator'; RoleTemplateId = '62e90394-69f5-4237-9190-012177145e10' }
            )
        }
        Mock Get-MgDirectoryRoleMemberAsUser {
            return @(
                [PSCustomObject]@{
                    Id                = 'user-1'
                    DisplayName       = 'Admin One'
                    UserPrincipalName = 'admin1@contoso.com'
                    SignInActivity    = @{
                        LastSignInDateTime                = (Get-Date).AddDays(-10)
                        LastNonInteractiveSignInDateTime   = (Get-Date).AddDays(-5)
                    }
                    OnPremisesSyncEnabled = $false
                }
            )
        }

        # Mock CA policies
        Mock Get-MgIdentityConditionalAccessPolicy {
            return @(
                [PSCustomObject]@{
                    DisplayName   = 'Require MFA for admins'
                    State         = 'enabled'
                    Conditions    = @{
                        Users = @{
                            IncludeRoles    = @('62e90394-69f5-4237-9190-012177145e10')
                            ExcludeUsers    = @()
                            ExcludeGroups   = @()
                        }
                    }
                    GrantControls = @{
                        BuiltInControls        = @('mfa')
                        AuthenticationStrength = $null
                    }
                }
            )
        }

        # Mock Intune checks
        Mock Invoke-MgGraphRequest { return @{ value = @() } }

        # Mock service principal check
        Mock Get-MgServicePrincipal { return @() }

        . "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
    }

    It 'Should produce a non-empty settings list' {
        $settings.Count | Should -BeGreaterThan 0
    }

    It 'Should have required properties on all settings' {
        foreach ($s in $settings) {
            $s.PSObject.Properties.Name | Should -Contain 'Category'
            $s.PSObject.Properties.Name | Should -Contain 'Setting'
            $s.PSObject.Properties.Name | Should -Contain 'Status'
        }
    }

    It 'Should include Stale Admin Detection category' {
        $categories = $settings | Select-Object -ExpandProperty Category -Unique
        $categories | Should -Contain 'Stale Admin Detection'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

# Issue #891: dedicated tests for ENTRA-BREAKGLASS-001 threshold logic.
# After #888 consolidation, the threshold became:
#   0 detected            -> Fail
#   1 detected            -> Warning (single point of failure)
#   2+ high confidence    -> Pass (name match)
#   2+ medium confidence  -> Warning (CA-exclusion-only)
# Each scenario re-mocks Get-MgDirectoryRoleMemberAsUser + (sometimes) the
# CA policy excludes, then dot-sources the collector and inspects the
# emitted ENTRA-BREAKGLASS-001 setting.

Describe 'ENTRA-BREAKGLASS-001 threshold (0 break-glass)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        function Get-MgContext { return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated' } }
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        # Stub Mg cmdlets so Pester's Mock can find them even when
        # Microsoft.Graph isn't imported (local runs); CI has them anyway.
        function Get-MgDirectoryRole { param($Filter) }
        function Get-MgDirectoryRoleMemberAsUser { param($DirectoryRoleId, [switch]$All) }
        function Get-MgIdentityConditionalAccessPolicy { param([switch]$All) }
        function Get-MgServicePrincipal { param($Filter, [switch]$All) }
        function Invoke-MgGraphRequest { param($Method, $Uri, $Body, $ErrorAction) }
        Mock Import-Module { }
        Mock Get-MgDirectoryRole {
            @([PSCustomObject]@{ Id = 'ga-role-id'; DisplayName = 'Global Administrator'; RoleTemplateId = '62e90394-69f5-4237-9190-012177145e10' })
        }
        Mock Get-MgDirectoryRoleMemberAsUser {
            @(
                [PSCustomObject]@{ Id = 'user-1'; DisplayName = 'Daren Maranya';   UserPrincipalName = 'daren@contoso.com'; SignInActivity = @{ LastSignInDateTime = (Get-Date).AddDays(-1); LastNonInteractiveSignInDateTime = (Get-Date).AddDays(-1) }; OnPremisesSyncEnabled = $false }
                [PSCustomObject]@{ Id = 'user-2'; DisplayName = 'Admin Account';    UserPrincipalName = 'admin@contoso.com'; SignInActivity = @{ LastSignInDateTime = (Get-Date).AddDays(-1); LastNonInteractiveSignInDateTime = (Get-Date).AddDays(-1) }; OnPremisesSyncEnabled = $false }
            )
        }
        Mock Get-MgIdentityConditionalAccessPolicy { @() }
        Mock Invoke-MgGraphRequest { @{ value = @() } }
        Mock Get-MgServicePrincipal { @() }
        . "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
    }

    It 'is Fail when no break-glass-named admin exists' {
        $bg = $settings | Where-Object { $_.CheckId -like 'ENTRA-BREAKGLASS-001*' -and $_.Setting -eq 'Break-glass emergency access account' } | Select-Object -First 1
        $bg | Should -Not -BeNullOrEmpty
        $bg.Status | Should -Be 'Fail'
        $bg.CurrentValue | Should -Match 'No break-glass account detected'
    }

    AfterAll { Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue }
}

Describe 'ENTRA-BREAKGLASS-001 threshold (1 break-glass — single point of failure)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        function Get-MgContext { return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated' } }
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        # Stub Mg cmdlets so Pester's Mock can find them even when
        # Microsoft.Graph isn't imported (local runs); CI has them anyway.
        function Get-MgDirectoryRole { param($Filter) }
        function Get-MgDirectoryRoleMemberAsUser { param($DirectoryRoleId, [switch]$All) }
        function Get-MgIdentityConditionalAccessPolicy { param([switch]$All) }
        function Get-MgServicePrincipal { param($Filter, [switch]$All) }
        function Invoke-MgGraphRequest { param($Method, $Uri, $Body, $ErrorAction) }
        Mock Import-Module { }
        Mock Get-MgDirectoryRole {
            @([PSCustomObject]@{ Id = 'ga-role-id'; DisplayName = 'Global Administrator'; RoleTemplateId = '62e90394-69f5-4237-9190-012177145e10' })
        }
        Mock Get-MgDirectoryRoleMemberAsUser {
            @(
                [PSCustomObject]@{ Id = 'user-1'; DisplayName = 'Daren Maranya'; UserPrincipalName = 'daren@contoso.com'; SignInActivity = @{ LastSignInDateTime = (Get-Date).AddDays(-1); LastNonInteractiveSignInDateTime = (Get-Date).AddDays(-1) }; OnPremisesSyncEnabled = $false }
                [PSCustomObject]@{ Id = 'user-2'; DisplayName = 'Break Glass Admin'; UserPrincipalName = 'bgadmin@contoso.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false }
            )
        }
        Mock Get-MgIdentityConditionalAccessPolicy { @() }
        Mock Invoke-MgGraphRequest { @{ value = @() } }
        Mock Get-MgServicePrincipal { @() }
        . "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
    }

    It 'is Warning with single-point-of-failure messaging when only 1 break-glass is detected' {
        $bg = $settings | Where-Object { $_.CheckId -like 'ENTRA-BREAKGLASS-001*' -and $_.Setting -eq 'Break-glass emergency access account' } | Select-Object -First 1
        $bg | Should -Not -BeNullOrEmpty
        $bg.Status | Should -Be 'Warning'
        $bg.CurrentValue | Should -Match 'single point of failure'
    }

    AfterAll { Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue }
}

Describe 'ENTRA-BREAKGLASS-001 threshold (2+ high-confidence name match)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        function Get-MgContext { return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated' } }
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        # Stub Mg cmdlets so Pester's Mock can find them even when
        # Microsoft.Graph isn't imported (local runs); CI has them anyway.
        function Get-MgDirectoryRole { param($Filter) }
        function Get-MgDirectoryRoleMemberAsUser { param($DirectoryRoleId, [switch]$All) }
        function Get-MgIdentityConditionalAccessPolicy { param([switch]$All) }
        function Get-MgServicePrincipal { param($Filter, [switch]$All) }
        function Invoke-MgGraphRequest { param($Method, $Uri, $Body, $ErrorAction) }
        Mock Import-Module { }
        Mock Get-MgDirectoryRole {
            @([PSCustomObject]@{ Id = 'ga-role-id'; DisplayName = 'Global Administrator'; RoleTemplateId = '62e90394-69f5-4237-9190-012177145e10' })
        }
        Mock Get-MgDirectoryRoleMemberAsUser {
            @(
                [PSCustomObject]@{ Id = 'user-1'; DisplayName = 'Break Glass Admin 1'; UserPrincipalName = 'bgadmin1@contoso.onmicrosoft.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false }
                [PSCustomObject]@{ Id = 'user-2'; DisplayName = 'Emergency Access 02';  UserPrincipalName = 'bgadmin2@contoso.onmicrosoft.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false }
            )
        }
        Mock Get-MgIdentityConditionalAccessPolicy { @() }
        Mock Invoke-MgGraphRequest { @{ value = @() } }
        Mock Get-MgServicePrincipal { @() }
        . "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
    }

    It 'is Pass when 2+ name-matched break-glass accounts are detected' {
        $bg = $settings | Where-Object { $_.CheckId -like 'ENTRA-BREAKGLASS-001*' -and $_.Setting -eq 'Break-glass emergency access account' } | Select-Object -First 1
        $bg | Should -Not -BeNullOrEmpty
        $bg.Status | Should -Be 'Pass'
        $bg.CurrentValue | Should -Match 'confidence: High'
        $bg.CurrentValue | Should -Match 'bgadmin1@contoso.onmicrosoft.com'
        $bg.CurrentValue | Should -Match 'bgadmin2@contoso.onmicrosoft.com'
    }

    It 'recommends at least 2 enabled break-glass accounts (post-#888)' {
        $bg = $settings | Where-Object { $_.CheckId -like 'ENTRA-BREAKGLASS-001*' -and $_.Setting -eq 'Break-glass emergency access account' } | Select-Object -First 1
        $bg.RecommendedValue | Should -Match '^At least 2'
    }

    AfterAll { Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue }
}

Describe 'ENTRA-BREAKGLASS-001 threshold (2+ medium-confidence CA-exclusion fallback)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        function Get-MgContext { return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated' } }
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        # Stub Mg cmdlets so Pester's Mock can find them even when
        # Microsoft.Graph isn't imported (local runs); CI has them anyway.
        function Get-MgDirectoryRole { param($Filter) }
        function Get-MgDirectoryRoleMemberAsUser { param($DirectoryRoleId, [switch]$All) }
        function Get-MgIdentityConditionalAccessPolicy { param([switch]$All) }
        function Get-MgServicePrincipal { param($Filter, [switch]$All) }
        function Invoke-MgGraphRequest { param($Method, $Uri, $Body, $ErrorAction) }
        Mock Import-Module { }
        Mock Get-MgDirectoryRole {
            @([PSCustomObject]@{ Id = 'ga-role-id'; DisplayName = 'Global Administrator'; RoleTemplateId = '62e90394-69f5-4237-9190-012177145e10' })
        }
        # 2 GAs with non-break-glass-looking names → name-match fails, fallback
        # to CA-exclusion pattern. Both are excluded from the active CA policy.
        Mock Get-MgDirectoryRoleMemberAsUser {
            @(
                [PSCustomObject]@{ Id = 'user-1'; DisplayName = 'Service Account A'; UserPrincipalName = 'svc-a@contoso.onmicrosoft.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false }
                [PSCustomObject]@{ Id = 'user-2'; DisplayName = 'Service Account B'; UserPrincipalName = 'svc-b@contoso.onmicrosoft.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false }
            )
        }
        Mock Get-MgIdentityConditionalAccessPolicy {
            @([PSCustomObject]@{
                DisplayName   = 'Require MFA for all'
                State         = 'enabled'
                Conditions    = @{ Users = @{ IncludeRoles = @(); ExcludeUsers = @('user-1','user-2'); ExcludeGroups = @() } }
                GrantControls = @{ BuiltInControls = @('mfa'); AuthenticationStrength = $null }
            })
        }
        Mock Invoke-MgGraphRequest { @{ value = @() } }
        Mock Get-MgServicePrincipal { @() }
        . "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
    }

    It 'is Warning when 2+ break-glass detected only via CA-exclusion pattern' {
        $bg = $settings | Where-Object { $_.CheckId -like 'ENTRA-BREAKGLASS-001*' -and $_.Setting -eq 'Break-glass emergency access account' } | Select-Object -First 1
        $bg | Should -Not -BeNullOrEmpty
        $bg.Status | Should -Be 'Warning'
        $bg.CurrentValue | Should -Match 'confidence: Medium'
        $bg.CurrentValue | Should -Match 'CA exclusion pattern'
    }

    AfterAll { Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue }
}

# CIS 1.1.2 (ENTRA-ADMIN-003) and 2.2.1 (ENTRA-BREAKGLASS-002) reuse the
# ENTRA-BREAKGLASS-001 detection; these scenarios check both against it.
Describe 'ENTRA-ADMIN-003 and ENTRA-BREAKGLASS-002 (2 break-glass, monitored by an XDR detection)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        function Get-MgContext { return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated' } }
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        function Get-MgDirectoryRole { param($Filter) }
        function Get-MgDirectoryRoleMemberAsUser { param($DirectoryRoleId, [switch]$All) }
        function Get-MgIdentityConditionalAccessPolicy { param([switch]$All) }
        function Get-MgServicePrincipal { param($Filter, [switch]$All) }
        function Invoke-MgGraphRequest { param($Method, $Uri, $Body, $ErrorAction) }
        Mock Import-Module { }
        Mock Get-MgDirectoryRole {
            @([PSCustomObject]@{ Id = 'ga-role-id'; DisplayName = 'Global Administrator'; RoleTemplateId = '62e90394-69f5-4237-9190-012177145e10' })
        }
        Mock Get-MgDirectoryRoleMemberAsUser {
            @(
                [PSCustomObject]@{ Id = 'user-1'; DisplayName = 'Break Glass Admin 1'; UserPrincipalName = 'bgadmin1@contoso.onmicrosoft.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false }
                [PSCustomObject]@{ Id = 'user-2'; DisplayName = 'Emergency Access 02';  UserPrincipalName = 'bgadmin2@contoso.onmicrosoft.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false }
            )
        }
        Mock Get-MgIdentityConditionalAccessPolicy { @() }
        Mock Get-MgServicePrincipal { @() }
        Mock Invoke-MgGraphRequest { @{ value = @() } }
        Mock Invoke-MgGraphRequest -ParameterFilter { $Uri -like '*detectionRules*' } {
            @{ value = @(
                @{ displayName = 'Break-glass sign-in'; isEnabled = $true; queryCondition = @{ queryText = 'AADSignInEventsBeta | where AccountUpn =~ "bgadmin1@contoso.onmicrosoft.com"' } }
            ) }
        }
        . "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
    }

    It 'ENTRA-ADMIN-003 passes with two name-matched emergency access accounts' {
        $check = $settings | Where-Object { $_.Setting -eq 'Two emergency access accounts defined' } | Select-Object -First 1
        $check | Should -Not -BeNullOrEmpty
        $check.CheckId | Should -Match '^ENTRA-ADMIN-003\.\d+$'
        $check.Status | Should -Be 'Pass'
    }

    It 'ENTRA-BREAKGLASS-002 passes when an enabled XDR detection names a break-glass account' {
        $check = $settings | Where-Object { $_.Setting -eq 'Emergency access account sign-ins monitored' } | Select-Object -First 1
        $check | Should -Not -BeNullOrEmpty
        $check.CheckId | Should -Match '^ENTRA-BREAKGLASS-002\.\d+$'
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Match 'Break-glass sign-in'
    }

    AfterAll { Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue }
}

Describe 'ENTRA-ADMIN-003 and ENTRA-BREAKGLASS-002 (1 break-glass, no detection rule)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        function Get-MgContext { return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated' } }
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        function Get-MgDirectoryRole { param($Filter) }
        function Get-MgDirectoryRoleMemberAsUser { param($DirectoryRoleId, [switch]$All) }
        function Get-MgIdentityConditionalAccessPolicy { param([switch]$All) }
        function Get-MgServicePrincipal { param($Filter, [switch]$All) }
        function Invoke-MgGraphRequest { param($Method, $Uri, $Body, $ErrorAction) }
        Mock Import-Module { }
        Mock Get-MgDirectoryRole {
            @([PSCustomObject]@{ Id = 'ga-role-id'; DisplayName = 'Global Administrator'; RoleTemplateId = '62e90394-69f5-4237-9190-012177145e10' })
        }
        Mock Get-MgDirectoryRoleMemberAsUser {
            @(
                [PSCustomObject]@{ Id = 'user-1'; DisplayName = 'Break Glass Admin 1'; UserPrincipalName = 'bgadmin1@contoso.onmicrosoft.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false }
            )
        }
        Mock Get-MgIdentityConditionalAccessPolicy { @() }
        Mock Get-MgServicePrincipal { @() }
        Mock Invoke-MgGraphRequest { @{ value = @() } }
        . "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
    }

    It 'ENTRA-ADMIN-003 fails with a single emergency access account (CIS requires two)' {
        $check = $settings | Where-Object { $_.Setting -eq 'Two emergency access accounts defined' } | Select-Object -First 1
        $check.Status | Should -Be 'Fail'
    }

    It 'ENTRA-BREAKGLASS-002 is Review when no XDR detection references the account' {
        $check = $settings | Where-Object { $_.Setting -eq 'Emergency access account sign-ins monitored' } | Select-Object -First 1
        $check.Status | Should -Be 'Review'
        $check.CurrentValue | Should -Match 'Azure Monitor and Sentinel'
    }

    AfterAll { Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue }
}

Describe 'CA-EXCLUSION-001 with no enabled Conditional Access policies (T-0956)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"

        function Get-MgContext { return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated' } }
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        function Get-MgDirectoryRole { param($Filter) }
        function Get-MgDirectoryRoleMemberAsUser { param($DirectoryRoleId, [switch]$All) }
        function Get-MgIdentityConditionalAccessPolicy { param([switch]$All) }
        function Get-MgServicePrincipal { param($Filter, [switch]$All) }
        function Invoke-MgGraphRequest { param($Method, $Uri, $Body, $ErrorAction) }

        Mock Import-Module { }
        Mock Get-MgDirectoryRole { return @() }
        Mock Get-MgDirectoryRoleMemberAsUser { return @() }
        Mock Get-MgServicePrincipal { return @() }
        # Only a report-only policy: nothing is enabled.
        Mock Get-MgIdentityConditionalAccessPolicy {
            return @( [PSCustomObject]@{ DisplayName = 'Report-only MFA'; State = 'enabledForReportingButNotEnforced' } )
        }

        $script:securityDefaultsEnabled = $true
        Mock Invoke-MgGraphRequest {
            if ($Uri -like '*identitySecurityDefaultsEnforcementPolicy') {
                return @{ isEnabled = $script:securityDefaultsEnabled }
            }
            return @{ value = @() }
        }

        $scriptPath = "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
        . $scriptPath
        $withDefaults = $settings | Where-Object { $_.CheckId -like 'CA-EXCLUSION-001*' }

        $script:securityDefaultsEnabled = $false
        . $scriptPath
        $withoutDefaults = $settings | Where-Object { $_.CheckId -like 'CA-EXCLUSION-001*' }
    }

    It 'reports Info and points at security defaults when they are enabled' {
        $withDefaults.Status | Should -Be 'Info'
        $withDefaults.CurrentValue | Should -Match 'no exclusions; security defaults are enabled'
    }

    It 'keeps Warning when security defaults are off' {
        $withoutDefaults.Status | Should -Be 'Warning'
        $withoutDefaults.CurrentValue | Should -Be 'No enabled Conditional Access policies found and security defaults are not enabled'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'ENTRA-BREAKGLASS-002 license gating (MTP / Defender XDR)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        function Get-MgContext { return @{ TenantId = 'test-tenant-id'; AuthType = 'Delegated' } }
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
        function Get-MgDirectoryRole { param($Filter) }
        function Get-MgDirectoryRoleMemberAsUser { param($DirectoryRoleId, [switch]$All) }
        function Get-MgIdentityConditionalAccessPolicy { param([switch]$All) }
        function Get-MgServicePrincipal { param($Filter, [switch]$All) }
        function Invoke-MgGraphRequest { param($Method, $Uri, $Body, $ErrorAction) }
    }

    AfterEach {
        Remove-Variable -Name CheckProgressState -Scope Global -ErrorAction SilentlyContinue
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Variable -Name CheckProgressState -Scope Global -ErrorAction SilentlyContinue
    }

    It 'returns NotLicensed without querying detectionRules when CheckProgressState marks ENTRA-BREAKGLASS-002 as license-skipped' {
        Mock Import-Module { }
        Mock Get-MgDirectoryRole {
            @([PSCustomObject]@{ Id = 'ga-role-id'; DisplayName = 'Global Administrator'; RoleTemplateId = '62e90394-69f5-4237-9190-012177145e10' })
        }
        Mock Get-MgDirectoryRoleMemberAsUser {
            @([PSCustomObject]@{ Id = 'user-1'; DisplayName = 'Break Glass Admin 1'; UserPrincipalName = 'bgadmin1@contoso.onmicrosoft.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false })
        }
        Mock Get-MgIdentityConditionalAccessPolicy { @() }
        Mock Get-MgServicePrincipal { @() }
        Mock Invoke-MgGraphRequest { @{ value = @() } }

        $global:CheckProgressState = @{
            LicenseSkipped = @{
                'ENTRA-BREAKGLASS-002' = @{
                    Name          = 'Ensure emergency access account activity is monitored'
                    RequiredPlans = @('MTP')
                }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-BREAKGLASS-002*' } | Select-Object -First 1
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'NotLicensed'
        $check.CurrentValue | Should -Match 'Requires MTP, not licensed'
        Should -Not -Invoke Invoke-MgGraphRequest -ParameterFilter { $Uri -like '*detectionRules*' }
    }

    It 'returns NotLicensed when tenant subscribedSkus lack MTP (e.g. Business Premium)' {
        Mock Import-Module { }
        Mock Get-MgDirectoryRole {
            @([PSCustomObject]@{ Id = 'ga-role-id'; DisplayName = 'Global Administrator'; RoleTemplateId = '62e90394-69f5-4237-9190-012177145e10' })
        }
        Mock Get-MgDirectoryRoleMemberAsUser {
            @([PSCustomObject]@{ Id = 'user-1'; DisplayName = 'Break Glass Admin 1'; UserPrincipalName = 'bgadmin1@contoso.onmicrosoft.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false })
        }
        Mock Get-MgIdentityConditionalAccessPolicy { @() }
        Mock Get-MgServicePrincipal { @() }
        Mock Invoke-MgGraphRequest {
            if ($Uri -like '*subscribedSkus*') {
                return @{
                    value = @(
                        @{
                            skuPartNumber    = 'SPB'
                            capabilityStatus = 'Enabled'
                            consumedUnits    = 10
                            appliesTo        = 'User'
                            servicePlans     = @(
                                @{ servicePlanName = 'AAD_PREMIUM'; provisioningStatus = 'Success' }
                                @{ servicePlanName = 'ATP_ENTERPRISE'; provisioningStatus = 'Success' }
                            )
                        }
                    )
                }
            }
            return @{ value = @() }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-BREAKGLASS-002*' } | Select-Object -First 1
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'NotLicensed'
        $check.CurrentValue | Should -Match 'Requires MTP, not licensed'
        Should -Not -Invoke Invoke-MgGraphRequest -ParameterFilter { $Uri -like '*detectionRules*' }
    }

    It 'returns NotLicensed when MTP exists only on an unassigned user SKU (0 consumed seats)' {
        Mock Import-Module { }
        Mock Get-MgDirectoryRole {
            @([PSCustomObject]@{ Id = 'ga-role-id'; DisplayName = 'Global Administrator'; RoleTemplateId = '62e90394-69f5-4237-9190-012177145e10' })
        }
        Mock Get-MgDirectoryRoleMemberAsUser {
            @([PSCustomObject]@{ Id = 'user-1'; DisplayName = 'Break Glass Admin 1'; UserPrincipalName = 'bgadmin1@contoso.onmicrosoft.com'; SignInActivity = @{ LastSignInDateTime = $null; LastNonInteractiveSignInDateTime = $null }; OnPremisesSyncEnabled = $false })
        }
        Mock Get-MgIdentityConditionalAccessPolicy { @() }
        Mock Get-MgServicePrincipal { @() }
        Mock Invoke-MgGraphRequest {
            if ($Uri -like '*subscribedSkus*') {
                return @{
                    value = @(
                        @{
                            skuPartNumber    = 'SPE_E5'
                            capabilityStatus = 'Enabled'
                            consumedUnits    = 0
                            appliesTo        = 'User'
                            servicePlans     = @(
                                @{ servicePlanName = 'MTP'; provisioningStatus = 'Success' }
                            )
                        }
                    )
                }
            }
            return @{ value = @() }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Security/Get-StrykerIncidentReadiness.ps1"
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-BREAKGLASS-002*' } | Select-Object -First 1
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'NotLicensed'
        $check.CurrentValue | Should -Match '0 assigned seats'
        Should -Not -Invoke Invoke-MgGraphRequest -ParameterFilter { $Uri -like '*detectionRules*' }
    }
}
