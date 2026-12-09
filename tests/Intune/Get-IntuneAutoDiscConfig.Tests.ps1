Describe 'Get-IntuneAutoDiscConfig - MDM auto-enrollment configured' {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }

        Mock Invoke-MgGraphRequest -ParameterFilter { $Uri -match 'deviceEnrollmentConfigurations' } {
            return @{ value = @(
                @{ '@odata.type' = '#microsoft.graph.deviceEnrollmentWindowsAutoEnrollment'; displayName = 'MDM Auto Enrollment' }
            ) }
        }
        Mock Invoke-MgGraphRequest -ParameterFilter { $Uri -match 'windowsAutopilotDeploymentProfiles' } {
            return @{ value = @() }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneAutoDiscConfig.ps1"
    }

    It 'Returns one Pass row for the enrollment config' {
        $settings.Count | Should -Be 1
        $settings[0].Status | Should -Be 'Pass'
    }

    It 'Setting includes config name' {
        $settings[0].Setting | Should -Match 'MDM Auto Enrollment'
    }

    It 'CheckId follows naming convention' {
        $settings[0].CheckId | Should -Match '^INTUNE-AUTODISC-001\.\d+$'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-IntuneAutoDiscConfig - Autopilot profiles configured' {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }

        Mock Invoke-MgGraphRequest -ParameterFilter { $Uri -match 'deviceEnrollmentConfigurations' } {
            return @{ value = @() }
        }
        Mock Invoke-MgGraphRequest -ParameterFilter { $Uri -match 'windowsAutopilotDeploymentProfiles' } {
            return @{ value = @(
                @{ displayName = 'Corp Autopilot Profile' }
                @{ displayName = 'BYOD Autopilot Profile' }
            ) }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneAutoDiscConfig.ps1"
    }

    It 'Returns one row per Autopilot profile' {
        $settings.Count | Should -Be 2
    }

    It 'All rows are Pass' {
        $settings | ForEach-Object { $_.Status | Should -Be 'Pass' }
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-IntuneAutoDiscConfig - No enrollment or Autopilot' {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }

        Mock Invoke-MgGraphRequest { return @{ value = @() } }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneAutoDiscConfig.ps1"
    }

    It 'Emits one Warning sentinel row' {
        $settings.Count | Should -Be 1
        $settings[0].Status | Should -Be 'Warning'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-IntuneAutoDiscConfig - MDM user scope (<Scope>)' -ForEach @(
    @{ Scope = 'all'; Status = 'Pass'; Setting = '^MDM User Scope'; Value = '^MDM user scope: All$' }
    @{ Scope = 'selected'; Status = 'Pass'; Setting = '^MDM User Scope'; Value = '^MDM user scope: Some' }
    @{ Scope = 'none'; Status = 'Warning'; Setting = '^Automatic Device Enrollment and Discovery$'; Value = '^MDM user scope is None' }
) {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }

        $scope = $Scope
        Mock Invoke-MgGraphRequest { return @{ value = @() } }
        Mock Invoke-MgGraphRequest -ParameterFilter { $Uri -match 'mobileDeviceManagementPolicies/0000000a-0000-0000-c000-000000000000$' } {
            return @{ id = '0000000a-0000-0000-c000-000000000000'; displayName = 'Microsoft Intune'; appliesTo = $scope }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneAutoDiscConfig.ps1"
    }

    It 'Emits one <Status> row from the MDM user scope' {
        $settings.Count | Should -Be 1
        $settings[0].Status | Should -Be $Status
        $settings[0].Setting | Should -Match $Setting
        $settings[0].CurrentValue | Should -Match $Value
        $settings[0].CheckId | Should -Match '^INTUNE-AUTODISC-001\.\d+$'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-IntuneAutoDiscConfig - MDM user scope cannot be read (app-only connection)' {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }

        Mock Invoke-MgGraphRequest { return @{ value = @() } }
        Mock Invoke-MgGraphRequest -ParameterFilter { $Uri -match 'mobileDeviceManagementPolicies' } {
            throw 'Response status code does not indicate success: Unauthorized (Unauthorized).'
        }
        Mock Invoke-MgGraphRequest -ParameterFilter { $Uri -match 'windowsAutopilotDeploymentProfiles' } {
            return @{ value = @(@{ displayName = 'Corporate Autopilot' }) }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Intune/Get-IntuneAutoDiscConfig.ps1"
    }

    It 'Keeps the Autopilot result and adds no row for the scope' {
        $settings.Count | Should -Be 1
        $settings[0].Status | Should -Be 'Pass'
        $settings[0].Setting | Should -Match 'Corporate Autopilot'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}
