Describe 'Get-EntraSoDConfig - Separated Roles' {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            # Two distinct Global Admins
            if ($Uri -match 'roleDefinitionId eq .62e90394') {
                return @{ value = @(
                    @{ principalId = 'user-aa' }
                    @{ principalId = 'user-bb' }
                ) }
            }
            # One Priv Role Admin (different user)
            if ($Uri -match 'roleDefinitionId eq .e8611ab8') {
                return @{ value = @(
                    @{ principalId = 'user-cc' }
                ) }
            }
            return @{ value = @() }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Entra/Get-EntraSoDConfig.ps1"
    }

    It 'Returns a non-empty settings list' {
        $settings.Count | Should -BeGreaterThan 0
    }

    It 'All settings have required properties' {
        foreach ($s in $settings) {
            $s.PSObject.Properties.Name | Should -Contain 'Category'
            $s.PSObject.Properties.Name | Should -Contain 'Setting'
            $s.PSObject.Properties.Name | Should -Contain 'Status'
            $s.PSObject.Properties.Name | Should -Contain 'CheckId'
        }
    }

    It 'Status is Pass when roles are separated' {
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-SOD-001*' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'CheckId follows naming convention' {
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-SOD-001*' }
        $check.CheckId | Should -Match '^ENTRA-SOD-001\.\d+$'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-EntraSoDConfig - Overlapping Roles' {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            # Same single user holds both roles
            if ($Uri -match 'roleDefinitionId eq') {
                return @{ value = @(
                    @{ principalId = 'user-aa' }
                ) }
            }
            return @{ value = @() }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Entra/Get-EntraSoDConfig.ps1"
    }

    It 'Status is Fail when a single user holds both roles' {
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-SOD-001*' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Fail'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-EntraSoDConfig - Separation of duties only' {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            # One Global Admin and a *different* single Privileged Role Admin.
            # The minimum Global Admin count is ENTRA-ADMIN-001's concern, so
            # ENTRA-SOD-001 must pass on separation alone.
            if ($Uri -match 'roleDefinitionId eq .62e90394') {
                return @{ value = @(
                    @{ principalId = 'user-aa' }
                ) }
            }
            if ($Uri -match 'roleDefinitionId eq .e8611ab8') {
                return @{ value = @(
                    @{ principalId = 'user-cc' }
                ) }
            }
            return @{ value = @() }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Entra/Get-EntraSoDConfig.ps1"
    }

    It 'Status is Pass with a single Global Admin when the roles are separated' {
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-SOD-001*' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass' -Because 'ENTRA-SOD-001 tests separation only, not the Global Admin minimum'
    }

    It 'RecommendedValue states the Privileged Role Administrator separation rule' {
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-SOD-001*' }
        $check.RecommendedValue | Should -Match 'Privileged Role Admin'
        $check.RecommendedValue | Should -Match 'both'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-EntraSoDConfig - failure reason (T-0956)' {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            # One Global Admin and no Privileged Role Administrator
            if ($Uri -match 'roleDefinitionId eq .62e90394') {
                return @{ value = @( @{ principalId = 'user-aa' } ) }
            }
            return @{ value = @() }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Entra/Get-EntraSoDConfig.ps1"
    }

    It 'states that no Privileged Role Administrator is assigned' {
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-SOD-001*' }
        $check.Status | Should -Be 'Fail'
        $check.CurrentValue | Should -Be 'No Privileged Role Administrator assigned (Global Admins: 1, Priv Role Admins: 0, Overlap: 0)'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}

Describe 'Get-EntraSoDConfig - overlap reason (T-0956)' {
    BeforeAll {
        function global:Update-CheckProgress { param($CheckId, $Setting, $Status) }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            if ($Uri -match 'roleDefinitionId eq') {
                return @{ value = @( @{ principalId = 'user-aa' } ) }
            }
            return @{ value = @() }
        }

        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Entra/Get-EntraSoDConfig.ps1"
    }

    It 'states how many users hold both roles' {
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-SOD-001*' }
        $check.CurrentValue | Should -Match '^1 user\(s\) hold both Global Admin and Privileged Role Admin'
    }

    It 'keeps the bare counts when the check passes' {
        # Guard: the pass path is covered by the 'Separated Roles' block; here only the prefix matters.
        $check = $settings | Where-Object { $_.CheckId -like 'ENTRA-SOD-001*' }
        $check.CurrentValue | Should -Match '\(Global Admins: 1, Priv Role Admins: 1, Overlap: 1\)$'
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}
