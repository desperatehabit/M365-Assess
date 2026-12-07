BeforeDiscovery {
    # Nothing needed at discovery time
}

Describe 'EntraAdminRoleChecks' {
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
                '*/directoryRoles?*Global Administrator*' {
                    return @{ value = @(
                        @{ id = 'ga-role-id'; displayName = 'Global Administrator' }
                    )}
                }
                '*/directoryRoles/ga-role-id/members' {
                    return @{ value = @(
                        @{ id = 'u1'; displayName = 'Admin One'; userPrincipalName = 'admin1@contoso.com'; '@odata.type' = '#microsoft.graph.user' }
                        @{ id = 'u2'; displayName = 'Admin Two'; userPrincipalName = 'admin2@contoso.com'; '@odata.type' = '#microsoft.graph.user' }
                        @{ id = 'u3'; displayName = 'Admin Three'; userPrincipalName = 'admin3@contoso.com'; '@odata.type' = '#microsoft.graph.user' }
                    )}
                }
                '*/directoryRoles/roleTemplateId=62e90394*/members?*onPremisesSyncEnabled*' {
                    return @{ value = @(
                        @{ id = 'u1'; displayName = 'Admin One'; userPrincipalName = 'admin1@contoso.com'; onPremisesSyncEnabled = $false }
                        @{ id = 'u2'; displayName = 'Admin Two'; userPrincipalName = 'admin2@contoso.com'; onPremisesSyncEnabled = $false }
                        @{ id = 'u3'; displayName = 'Admin Three'; userPrincipalName = 'admin3@contoso.com'; onPremisesSyncEnabled = $false }
                    )}
                }
                '*/directoryRoles/roleTemplateId=62e90394*/members?*assignedLicenses*' {
                    return @{ value = @(
                        @{ id = 'u1'; displayName = 'Admin One'; assignedLicenses = @() }
                        @{ id = 'u2'; displayName = 'Admin Two'; assignedLicenses = @() }
                        @{ id = 'u3'; displayName = 'Admin Three'; assignedLicenses = @() }
                    )}
                }
                '*/directoryRoles/roleTemplateId=62e90394*/members?*id,displayName*' {
                    return @{ value = @(
                        @{ id = 'u1'; displayName = 'Admin One'; userPrincipalName = 'admin1@contoso.com' }
                    )}
                }
                '*/subscribedSkus' {
                    return @{ value = @(
                        @{ skuId = '06ebc4ee-1bb5-47dd-8120-11324bc54e06'; skuPartNumber = 'SPE_E5'; capabilityStatus = 'Enabled' }
                    )}
                }
                '*/beta/roleManagement/directory/roleAssignmentScheduleInstances*' {
                    return @{ value = @() }
                }
                '*/beta/identityGovernance/accessReviews/definitions*' {
                    return @{ value = @() }
                }
                '*/beta/policies/roleManagementPolicies*' {
                    return @{ value = @() }
                }
                '*/users?*select=displayName*' {
                    return @{ value = @(
                        @{ displayName = 'Regular User'; userPrincipalName = 'user@contoso.com'; accountEnabled = $true }
                        @{ displayName = 'BreakGlass1'; userPrincipalName = 'breakglass1@contoso.com'; accountEnabled = $true }
                        @{ displayName = 'EmergencyAccess2'; userPrincipalName = 'emergency2@contoso.com'; accountEnabled = $true }
                    )}
                }
                '*/beta/reports/authenticationMethods/userRegistrationDetails*' {
                    return @{ value = @(
                        @{ id = 'u1'; userDisplayName = 'Admin One'; isMfaRegistered = $true; methodsRegistered = @('fido2') }
                    )}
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

        # authPolicy used for Entra Admin Center check
        $authPolicy = @{ restrictNonAdminUsers = $true }

        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraAdminRoleChecks.ps1"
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

    It 'Global admin count passes with 3 admins' {
        $check = $settings | Where-Object { $_.Setting -eq 'Global Administrator Count' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'Cloud-only admin check passes when no synced admins' {
        $check = $settings | Where-Object { $_.Setting -eq 'Cloud-Only Global Admins' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'Entra admin center restriction passes when enabled' {
        $check = $settings | Where-Object { $_.Setting -eq 'Entra Admin Center Restricted' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'All checks use ENTRA- prefix' {
        $withCheckId = $settings | Where-Object { $_.CheckId -and $_.CheckId.Trim() -ne '' }
        foreach ($s in $withCheckId) {
            $s.CheckId | Should -Match '^ENTRA-' `
                -Because "CheckId '$($s.CheckId)' should start with ENTRA-"
        }
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
    }
}

Describe 'EntraAdminRoleChecks - Too Many Admins' {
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
                '*/directoryRoles?*Global Administrator*' {
                    return @{ value = @(
                        @{ id = 'ga-role-id'; displayName = 'Global Administrator' }
                    )}
                }
                '*/directoryRoles/ga-role-id/members' {
                    return @{ value = @(
                        @{ id = 'u1'; displayName = 'Admin One'; userPrincipalName = 'admin1@contoso.com'; '@odata.type' = '#microsoft.graph.user' }
                        @{ id = 'u2'; displayName = 'Admin Two'; userPrincipalName = 'admin2@contoso.com'; '@odata.type' = '#microsoft.graph.user' }
                        @{ id = 'u3'; displayName = 'Admin Three'; userPrincipalName = 'admin3@contoso.com'; '@odata.type' = '#microsoft.graph.user' }
                        @{ id = 'u4'; displayName = 'Admin Four'; userPrincipalName = 'admin4@contoso.com'; '@odata.type' = '#microsoft.graph.user' }
                        @{ id = 'u5'; displayName = 'Admin Five'; userPrincipalName = 'admin5@contoso.com'; '@odata.type' = '#microsoft.graph.user' }
                        @{ id = 'u6'; displayName = 'Admin Six'; userPrincipalName = 'admin6@contoso.com'; '@odata.type' = '#microsoft.graph.user' }
                    )}
                }
                '*/subscribedSkus' { return @{ value = @() } }
                '*/beta/roleManagement/*' { return @{ value = @() } }
                '*/beta/identityGovernance/*' { return @{ value = @() } }
                '*/beta/policies/roleManagementPolicies*' { return @{ value = @() } }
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

        $authPolicy = @{ restrictNonAdminUsers = $false }

        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraAdminRoleChecks.ps1"
    }

    It 'Global admin count warns with 6 admins (above recommended maximum)' {
        $check = $settings | Where-Object { $_.Setting -eq 'Global Administrator Count' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Warning'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
    }
}

Describe 'EntraAdminRoleChecks - PIM approval via roleManagementPolicyAssignments (#978)' {
    # The old call /beta/policies/roleManagementPolicies?$expand=rules omitted the
    # REQUIRED $filter and used beta, so GCC High returned 400 MissingProvider and
    # the displayName match never resolved a role. The documented, GCC-High-GA path
    # is /v1.0/policies/roleManagementPolicyAssignments filtered by roleDefinitionId
    # with $expand=policy($expand=rules). GA requires approval here (Pass), PRA does
    # not (Fail).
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
                '*/directoryRoles?*Global Administrator*' {
                    return @{ value = @(@{ id = 'ga-role-id'; displayName = 'Global Administrator' }) }
                }
                '*/directoryRoles/ga-role-id/members' {
                    return @{ value = @(
                        @{ id = 'u1'; displayName = 'Admin One'; userPrincipalName = 'admin1@contoso.us'; '@odata.type' = '#microsoft.graph.user' }
                    )}
                }
                # P2 present so PIM is considered available and the policy calls run
                '*/subscribedSkus' {
                    return @{ value = @(
                        @{ skuPartNumber = 'SPE_E5_USGOV_GCCHIGH'; capabilityStatus = 'Enabled'
                           servicePlans = @(
                               @{ servicePlanId = 'eec0eb4f-6444-4f95-aba0-50c24d67f998'; provisioningStatus = 'Success' }
                           ) }
                    )}
                }
                '*/beta/roleManagement/directory/roleAssignmentScheduleInstances*' {
                    return @{ value = @() }
                }
                # GA (62e90394...) policy: approval IS required -> Pass
                '*roleManagementPolicyAssignments*62e90394*' {
                    return @{ value = @(@{
                        policy = @{ rules = @(
                            @{ '@odata.type' = '#microsoft.graph.unifiedRoleManagementPolicyApprovalRule'; setting = @{ isApprovalRequired = $true } }
                        )}
                    })}
                }
                # PRA (e8611ab8...) policy: approval NOT required -> Fail
                '*roleManagementPolicyAssignments*e8611ab8*' {
                    return @{ value = @(@{
                        policy = @{ rules = @(
                            @{ '@odata.type' = '#microsoft.graph.unifiedRoleManagementPolicyApprovalRule'; setting = @{ isApprovalRequired = $false } }
                        )}
                    })}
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

        $authPolicy = @{ restrictNonAdminUsers = $true }

        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraAdminRoleChecks.ps1"
    }

    It 'ENTRA-PIM-004 passes when GA activation requires approval' {
        # Pass here can only come from parsing the approval rule returned by the
        # roleManagementPolicyAssignments call keyed on the GA roleDefinitionId,
        # proving the corrected v1.0 + filter endpoint was queried.
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-PIM-004*' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Be 'Yes'
    }

    It 'ENTRA-PIM-005 fails when PRA activation does not require approval' {
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-PIM-005*' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Fail'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
    }
}

Describe 'EntraAdminRoleChecks - single Global Admin (T-0950)' {
    # Graph returns one member. An `if` used as an assignment value unrolled the one-item
    # array to the member hashtable, so .Count reported its key count (4) instead of 1.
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
                '*/directoryRoles/roleTemplateId=62e90394*/members?*onPremisesSyncEnabled*' {
                    return @{ value = @(
                        @{ '@odata.type' = '#microsoft.graph.user'; displayName = 'Only Admin'; userPrincipalName = 'admin@contoso.com'; onPremisesSyncEnabled = $null }
                    )}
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

        $authPolicy = @{ restrictNonAdminUsers = $true }

        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraAdminRoleChecks.ps1"
    }

    It 'counts one cloud-only Global Admin as 1, not the member key count' {
        $check = $settings | Where-Object { $_.Setting -eq 'Cloud-Only Global Admins' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Be 'All 1 GA accounts are cloud-only'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
        Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
        Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
    }
}

Describe 'EntraAdminRoleChecks - Unassigned Entra ID P2 SKU and Access Reviews 403' {
    Context 'when Entra ID P2 SKU exists with 0 assigned seats' {
        BeforeAll {
            function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
            function global:Get-MgContext { return @{ TenantId = 'test-tenant-id' } }
            Mock Import-Module { }
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Headers, $ErrorAction)
                switch -Wildcard ($Uri) {
                    '*/subscribedSkus' {
                        return @{ value = @(
                            @{
                                skuPartNumber    = 'AAD_PREMIUM_P2'
                                capabilityStatus = 'Enabled'
                                consumedUnits    = 0
                                appliesTo        = 'User'
                                servicePlans     = @(
                                    @{ servicePlanId = 'eec0eb4f-6444-4f95-aba0-50c24d67f998'; servicePlanName = 'AAD_PREMIUM_P2'; provisioningStatus = 'Success' }
                                )
                            }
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
            $script:authPolicy = @{ restrictNonAdminUsers = $true }
            . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraHelpers.ps1"
            . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraAdminRoleChecks.ps1"
        }

        It 'reports non-empty 0-assigned-seats reason for ENTRA-PIM-002 through ENTRA-PIM-005' {
            foreach ($id in @('ENTRA-PIM-002', 'ENTRA-PIM-003', 'ENTRA-PIM-004', 'ENTRA-PIM-005')) {
                $row = $settings | Where-Object { $_.CheckId -like "$id.*" }
                $row | Should -Not -BeNullOrEmpty
                $row.Status | Should -Be 'Review'
                $row.CurrentValue | Should -Match '0 assigned seats'
            }
        }

        AfterAll {
            Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
            Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
            Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
        }
    }

    Context 'when Entra ID P2 is assigned but Access Reviews endpoint returns 403' {
        BeforeAll {
            function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }
            function global:Get-MgContext { return @{ TenantId = 'test-tenant-id' } }
            Mock Import-Module { }
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Headers, $ErrorAction)
                switch -Wildcard ($Uri) {
                    '*/subscribedSkus' {
                        return @{ value = @(
                            @{
                                skuPartNumber    = 'AAD_PREMIUM_P2'
                                capabilityStatus = 'Enabled'
                                consumedUnits    = 5
                                appliesTo        = 'User'
                                servicePlans     = @(
                                    @{ servicePlanId = 'eec0eb4f-6444-4f95-aba0-50c24d67f998'; servicePlanName = 'AAD_PREMIUM_P2'; provisioningStatus = 'Success' }
                                )
                            }
                        )}
                    }
                    '*/beta/identityGovernance/accessReviews/definitions*' {
                        throw 'HTTP 403 Forbidden'
                    }
                    '*/v1.0/policies/roleManagementPolicyAssignments*' {
                        return @{ value = @(
                            @{
                                policy = @{
                                    rules = @(
                                        @{
                                            '@odata.type' = '#microsoft.graph.unifiedRoleManagementPolicyApprovalRule'
                                            setting       = @{ isApprovalRequired = $true }
                                        }
                                    )
                                }
                            }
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
            $script:authPolicy = @{ restrictNonAdminUsers = $true }
            . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraHelpers.ps1"
            . "$PSScriptRoot/../../src/M365-Assess/Entra/EntraAdminRoleChecks.ps1"
        }

        It 'emits a non-empty Review reason for Access Reviews checks without blanking them' {
            foreach ($id in @('ENTRA-PIM-002', 'ENTRA-PIM-003')) {
                $row = $settings | Where-Object { $_.CheckId -like "$id.*" }
                $row | Should -Not -BeNullOrEmpty
                $row.Status | Should -Be 'Review'
                $row.CurrentValue | Should -Not -BeNullOrEmpty
                $row.CurrentValue | Should -Match 'AccessReview\.Read\.All'
            }
        }

        It 'still evaluates PIM activation approval checks (ENTRA-PIM-004 and ENTRA-PIM-005)' {
            foreach ($id in @('ENTRA-PIM-004', 'ENTRA-PIM-005')) {
                $row = $settings | Where-Object { $_.CheckId -like "$id.*" }
                $row | Should -Not -BeNullOrEmpty
                $row.Status | Should -Be 'Pass'
                $row.CurrentValue | Should -Be 'Yes'
            }
        }

        AfterAll {
            Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
            Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
            Remove-Item Function:\Add-Setting -ErrorAction SilentlyContinue
        }
    }
}
