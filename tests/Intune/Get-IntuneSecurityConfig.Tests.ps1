BeforeDiscovery {
    # Nothing needed at discovery time
}

Describe 'Get-IntuneSecurityConfig' {
    BeforeAll {
        # Stub the progress function so Add-Setting's guard passes
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        # Mock Invoke-MgGraphRequest with realistic Intune data
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            switch -Wildcard ($Uri) {
                '*/deviceManagement/settings' {
                    return @{ deviceComplianceCheckinThresholdDays = 14; secureByDefault = $true }
                }
                '*/deviceManagement/deviceEnrollmentConfigurations' {
                    return @{ value = @(
                        @{
                            '@odata.type' = '#microsoft.graph.deviceEnrollmentPlatformRestrictionsConfiguration'
                            iosRestriction = @{ personalDeviceEnrollmentBlocked = $true }
                            androidRestriction = @{ personalDeviceEnrollmentBlocked = $true }
                            windowsRestriction = @{ personalDeviceEnrollmentBlocked = $true }
                        }
                    )}
                }
                default {
                    return @{ value = @() }
                }
            }
        }

        # Run the collector by dot-sourcing it
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneSecurityConfig.ps1"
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

    It 'All CheckIds use the INTUNE- prefix' {
        $withCheckId = $settings | Where-Object { $_.CheckId -and $_.CheckId.Trim() -ne '' }
        foreach ($s in $withCheckId) {
            $s.CheckId | Should -Match '^INTUNE-' `
                -Because "CheckId '$($s.CheckId)' should use INTUNE- prefix"
        }
    }

    It 'Non-compliant threshold check passes when threshold is 14 days' {
        $complianceCheck = $settings | Where-Object {
            $_.CheckId -like 'INTUNE-COMPLIANCE-001*' -and $_.Setting -eq 'Non-Compliant Default Threshold'
        }
        $complianceCheck | Should -Not -BeNullOrEmpty
        $complianceCheck.Status | Should -Be 'Pass'
    }

    It 'Personal device enrollment check passes when blocked on all platforms' {
        $enrollCheck = $settings | Where-Object {
            $_.CheckId -like 'INTUNE-ENROLL-001*' -and $_.Setting -eq 'Personal Device Enrollment Blocked'
        }
        $enrollCheck | Should -Not -BeNullOrEmpty
        $enrollCheck.Status | Should -Be 'Pass'
    }

    It 'Returns one row for each of the five checks' {
        $settings.Count | Should -Be 5
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-IntuneSecurityConfig - Personal Devices Allowed' {
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            switch -Wildcard ($Uri) {
                '*/deviceManagement/settings' {
                    return @{ deviceComplianceCheckinThresholdDays = 90; secureByDefault = $true }
                }
                '*/deviceManagement/deviceEnrollmentConfigurations' {
                    return @{ value = @(
                        @{
                            '@odata.type' = '#microsoft.graph.deviceEnrollmentPlatformRestrictionsConfiguration'
                            iosRestriction = @{ personalDeviceEnrollmentBlocked = $false }
                            androidRestriction = @{ personalDeviceEnrollmentBlocked = $true }
                            windowsRestriction = @{ personalDeviceEnrollmentBlocked = $true }
                        }
                    )}
                }
                default {
                    return @{ value = @() }
                }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneSecurityConfig.ps1"
    }

    It 'Non-compliant threshold check warns when threshold exceeds 30 days' {
        $complianceCheck = $settings | Where-Object {
            $_.CheckId -like 'INTUNE-COMPLIANCE-001*'
        }
        $complianceCheck | Should -Not -BeNullOrEmpty
        $complianceCheck.Status | Should -Be 'Warning'
    }

    It 'Personal device enrollment check fails when allowed on any platform' {
        $enrollCheck = $settings | Where-Object {
            $_.CheckId -like 'INTUNE-ENROLL-001*'
        }
        $enrollCheck | Should -Not -BeNullOrEmpty
        $enrollCheck.Status | Should -Be 'Fail'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-IntuneSecurityConfig - Devices without policy treated as compliant' {
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            switch -Wildcard ($Uri) {
                '*/deviceManagement/settings' {
                    # A short check-in threshold alone must not pass the check
                    return @{ deviceComplianceCheckinThresholdDays = 14; secureByDefault = $false }
                }
                default {
                    return @{ value = @() }
                }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneSecurityConfig.ps1"
    }

    It 'Non-compliant default fails when secureByDefault is false' {
        $check = $settings | Where-Object { $_.Setting -eq 'Non-Compliant Default Threshold' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Fail'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-IntuneSecurityConfig - device limit, compliance baseline and update ring (<Name>)' -ForEach @(
    @{
        Name       = 'all in place'
        Enrollment = @(
            # A custom restriction listed first must not be read as the default.
            @{ '@odata.type' = '#microsoft.graph.deviceEnrollmentLimitConfiguration'; priority = 1; limit = 15 }
            @{ '@odata.type' = '#microsoft.graph.deviceEnrollmentLimitConfiguration'; priority = 0; limit = 5 }
        )
        Compliance = @(
            @{ '@odata.type' = '#microsoft.graph.windows10CompliancePolicy'; displayName = 'Windows baseline'; bitLockerEnabled = $true; secureBootEnabled = $true; assignments = @(@{ id = 'a1' }) }
        )
        Rings      = @(
            @{ '@odata.type' = '#microsoft.graph.windowsUpdateForBusinessConfiguration'; displayName = 'Pilot ring'; qualityUpdatesDeferralPeriodInDays = 3; assignments = @(@{ id = 'a1' }) }
        )
        Expected   = @{ 'Default Device Enrollment Limit' = 'Pass'; 'Windows Compliance Policy Baseline' = 'Pass'; 'Windows Update Ring' = 'Pass' }
        ValueMatch = @{ 'Default Device Enrollment Limit' = '^5 devices'; 'Windows Compliance Policy Baseline' = 'Windows baseline'; 'Windows Update Ring' = 'Pilot ring' }
    }
    @{
        Name       = 'present but not assigned'
        Enrollment = @(@{ '@odata.type' = '#microsoft.graph.deviceEnrollmentLimitConfiguration'; priority = 0; limit = 10 })
        Compliance = @(
            @{ '@odata.type' = '#microsoft.graph.windows10CompliancePolicy'; displayName = 'Windows baseline'; bitLockerEnabled = $true; secureBootEnabled = $true; assignments = @() }
        )
        Rings      = @(
            # No assignments property at all: must not count as assigned.
            @{ '@odata.type' = '#microsoft.graph.windowsUpdateForBusinessConfiguration'; displayName = 'Pilot ring'; qualityUpdatesDeferralPeriodInDays = 3 }
        )
        Expected   = @{ 'Default Device Enrollment Limit' = 'Warning'; 'Windows Compliance Policy Baseline' = 'Fail'; 'Windows Update Ring' = 'Fail' }
        ValueMatch = @{ 'Default Device Enrollment Limit' = '^10 devices'; 'Windows Compliance Policy Baseline' = '^Not assigned'; 'Windows Update Ring' = '^Not assigned' }
    }
    @{
        Name       = 'assigned but too weak'
        Enrollment = @()
        Compliance = @(
            @{ '@odata.type' = '#microsoft.graph.windows10CompliancePolicy'; displayName = 'Password only'; bitLockerEnabled = $false; secureBootEnabled = $true; assignments = @(@{ id = 'a1' }) }
            @{ '@odata.type' = '#microsoft.graph.iosCompliancePolicy'; displayName = 'iOS'; assignments = @(@{ id = 'a1' }) }
        )
        Rings      = @(
            @{ '@odata.type' = '#microsoft.graph.windowsUpdateForBusinessConfiguration'; displayName = 'Slow ring'; qualityUpdatesDeferralPeriodInDays = 21; assignments = @(@{ id = 'a1' }) }
            # Returned by a tenant that ignores the type filter: must not be graded as a ring.
            @{ '@odata.type' = '#microsoft.graph.windows10GeneralConfiguration'; displayName = 'Restrictions'; assignments = @(@{ id = 'a1' }) }
        )
        Expected   = @{ 'Default Device Enrollment Limit' = 'Review'; 'Windows Compliance Policy Baseline' = 'Fail'; 'Windows Update Ring' = 'Warning' }
        ValueMatch = @{ 'Default Device Enrollment Limit' = 'No device limit'; 'Windows Compliance Policy Baseline' = '^1 Windows compliance policies, none'; 'Windows Update Ring' = 'Slow ring \(21 days\)$' }
    }
    @{
        Name       = 'nothing configured'
        Enrollment = @(@{ '@odata.type' = '#microsoft.graph.deviceEnrollmentLimitConfiguration'; priority = 0; limit = 5 })
        Compliance = @()
        Rings      = @()
        Expected   = @{ 'Default Device Enrollment Limit' = 'Pass'; 'Windows Compliance Policy Baseline' = 'Fail'; 'Windows Update Ring' = 'Fail' }
        ValueMatch = @{ 'Default Device Enrollment Limit' = '^5 devices'; 'Windows Compliance Policy Baseline' = '^No Windows compliance policy'; 'Windows Update Ring' = '^No Windows Update ring' }
    }
) {
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        $case = $_
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            switch -Wildcard ($Uri) {
                '*/deviceManagement/settings' { return @{ deviceComplianceCheckinThresholdDays = 14; secureByDefault = $true } }
                '*/deviceManagement/deviceEnrollmentConfigurations' { return @{ value = @($case.Enrollment) } }
                '*/deviceManagement/deviceCompliancePolicies*' { return @{ value = @($case.Compliance) } }
                '*/deviceManagement/deviceConfigurations*' { return @{ value = @($case.Rings) } }
                default { throw "Unexpected request: $Uri" }
            }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneSecurityConfig.ps1"
    }

    It 'grades <_> as expected' -ForEach 'Default Device Enrollment Limit', 'Windows Compliance Policy Baseline', 'Windows Update Ring' {
        $row = @($settings | Where-Object Setting -EQ $_)
        $row | Should -HaveCount 1
        $row[0].Status | Should -Be $case.Expected[$_]
        $row[0].CurrentValue | Should -Match $case.ValueMatch[$_]
    }

    It 'uses the registry check ids' {
        ($settings | Where-Object Setting -EQ 'Default Device Enrollment Limit').CheckId | Should -Match '^INTUNE-ENROLLMENT-001\.\d+$'
        ($settings | Where-Object Setting -EQ 'Windows Compliance Policy Baseline').CheckId | Should -Match '^INTUNE-SECURITY-001\.\d+$'
        ($settings | Where-Object Setting -EQ 'Windows Update Ring').CheckId | Should -Match '^INTUNE-UPDATE-001\.\d+$'
    }

    It 'asks Graph for update rings only, with their assignments' {
        Should -Invoke Invoke-MgGraphRequest -Times 1 -Exactly -Scope Describe -ParameterFilter {
            $Uri -like "*/deviceConfigurations?`$filter=isof('microsoft.graph.windowsUpdateForBusinessConfiguration')&`$expand=assignments"
        }
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-IntuneSecurityConfig - follows paging and reports missing access' {
    BeforeAll {
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }
    }

    It 'reads the second page of compliance policies' {
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            if ($Uri -eq 'https://graph.example/page2') {
                return @{ value = @(@{ '@odata.type' = '#microsoft.graph.windows10CompliancePolicy'; displayName = 'On page two'; bitLockerEnabled = $true; secureBootEnabled = $true; assignments = @(@{ id = 'a1' }) }) }
            }
            if ($Uri -like '*/deviceCompliancePolicies*') {
                return @{ value = @(@{ '@odata.type' = '#microsoft.graph.iosCompliancePolicy'; displayName = 'iOS' }); '@odata.nextLink' = 'https://graph.example/page2' }
            }
            if ($Uri -like '*/deviceManagement/settings') { return @{ secureByDefault = $true } }
            return @{ value = @() }
        }
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneSecurityConfig.ps1"

        $row = $settings | Where-Object Setting -EQ 'Windows Compliance Policy Baseline'
        $row.Status | Should -Be 'Pass'
        $row.CurrentValue | Should -Match 'On page two'
    }

    It 'emits Review for every check when Graph answers 403' {
        Mock Invoke-MgGraphRequest { throw 'Response status code does not indicate success: Forbidden (403).' }
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneSecurityConfig.ps1"

        $settings | Should -HaveCount 5
        @($settings | Where-Object Status -NE 'Review') | Should -HaveCount 0
        @($settings | ForEach-Object { $_.CheckId -replace '\.\d+$' } | Sort-Object) |
            Should -Be @('INTUNE-COMPLIANCE-001', 'INTUNE-ENROLL-001', 'INTUNE-ENROLLMENT-001', 'INTUNE-SECURITY-001', 'INTUNE-UPDATE-001')
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}
