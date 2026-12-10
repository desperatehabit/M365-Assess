BeforeAll {
    $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
    $script:worker = Join-Path $script:repoRoot 'portal/workers/M365Portal.Workers/Sync-IntuneBaselineDrift.ps1'
    $script:entrypoint = Join-Path $script:repoRoot 'portal/workers/sync-intune-baseline-drift.ps1'

    function global:Invoke-MgGraphRequest {
        param($Method, $Uri, $Body)
    }

    . $script:worker

    function Get-SyntheticBaselineJson {
        return @{
            schemaVersion    = '1.0.0'
            name             = 'Synthetic Windows 11 CIS L1'
            sourceKind       = 'cis-intune-build-kit'
            benchmarkVersion = '3.0.1'
            sha256           = ('a' * 64)
            importedAt       = '2026-12-10T12:00:00.000Z'
            policies         = @(
                @{
                    policyKey  = 'win-bitlocker'
                    name       = 'Synthetic BitLocker Baseline'
                    platform   = 'windows10'
                    policyType = 'settingsCatalog'
                    format     = 'settingsCatalog'
                    settings   = @(
                        @{
                            settingKey          = 'device_vendor_msft_bitlocker_requiredeviceencryption'
                            settingDefinitionId = 'device_vendor_msft_bitlocker_requiredeviceencryption'
                            path                = 'device_vendor_msft_bitlocker_requiredeviceencryption'
                            valueType           = 'choice'
                            value               = 'device_vendor_msft_bitlocker_requiredeviceencryption_1'
                            checkId             = 'WIN-DISK-001'
                        }
                    )
                    checkIdMap = @{
                        'device_vendor_msft_bitlocker_requiredeviceencryption' = 'WIN-DISK-001'
                    }
                }
            )
        } | ConvertTo-Json -Depth 20
    }
}

AfterAll {
    Remove-Item -Path 'Function:\Invoke-MgGraphRequest' -ErrorAction SilentlyContinue
}

Describe 'Sync-IntuneBaselineDrift worker (Phase 6B / EPIC-044)' {
    It 'ships the worker module file and -JobFile entrypoint' {
        Test-Path -LiteralPath $script:worker | Should -BeTrue
        Test-Path -LiteralPath $script:entrypoint | Should -BeTrue
        (Get-Command Invoke-SyncIntuneBaselineDrift -CommandType Function) | Should -Not -BeNullOrEmpty
        (Get-Command Read-SyncIntuneBaselineDriftJob -CommandType Function) | Should -Not -BeNullOrEmpty
    }

    It 'reads a job envelope with defaults' {
        $path = Join-Path $TestDrive 'drift-job.json'
        @{
            tenantId            = 'tenant-1'
            baselinePackageJson = (Get-SyntheticBaselineJson)
        } | ConvertTo-Json | Set-Content -LiteralPath $path

        $job = Read-SyncIntuneBaselineDriftJob -Path $path
        $job['TenantId'] | Should -Be 'tenant-1'
        $job['MatchBy'] | Should -Be 'Name'
        $job['IncludeDevices'] | Should -BeTrue
    }

    It 'pages Graph policies, runs Track D Compare-IntuneBaselineDrift.ps1, and aggregates per-device status' {
        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            if ($Uri -like '/beta/deviceManagement/configurationPolicies?$expand=settings*') {
                return @{
                    value = @(
                        @{
                            id           = 'live-sc-1'
                            name         = 'Synthetic BitLocker Baseline'
                            platforms    = 'windows10'
                            technologies = 'mdm'
                            settings     = @(
                                @{
                                    id              = '0'
                                    settingInstance = @{
                                        '@odata.type'           = '#microsoft.graph.deviceManagementConfigurationChoiceSettingInstance'
                                        settingDefinitionId     = 'device_vendor_msft_bitlocker_requiredeviceencryption'
                                        choiceSettingValue      = @{
                                            value    = 'device_vendor_msft_bitlocker_requiredeviceencryption_1'
                                            children = @()
                                        }
                                    }
                                }
                            )
                        }
                    )
                }
            }
            if ($Uri -eq '/beta/deviceManagement/configurationPolicies/live-sc-1/deviceStatuses') {
                return @{
                    value = @(
                        @{
                            deviceId             = 'dev-1'
                            deviceDisplayName    = 'LAPTOP-01'
                            userPrincipalName    = 'alex@contoso.example'
                            platform             = 'Windows 11 24H2'
                            status               = 'compliant'
                            lastReportedDateTime = '2026-12-10T12:00:00Z'
                        },
                        @{
                            deviceId             = 'dev-2'
                            deviceDisplayName    = 'LAPTOP-02'
                            userPrincipalName    = 'pat@contoso.example'
                            platform             = 'Windows 11 24H2'
                            status               = 'noncompliant'
                            lastReportedDateTime = '2026-12-10T12:05:00Z'
                        }
                    )
                }
            }
            return @{ value = @() }
        }

        $res = Invoke-SyncIntuneBaselineDrift -TenantId 'tenant-1' -BaselinePackageJson (Get-SyntheticBaselineJson) -MatchBy 'Name' -IncludeDevices $true

        $res.tenantId | Should -Be 'tenant-1'
        $res.livePolicyCount | Should -Be 1
        $res.driftReport.summary.aligned | Should -Be 1
        $res.driftReport.summary.drifted | Should -Be 0
        $res.driftReport.controlFindings.Count | Should -Be 1
        $res.driftReport.controlFindings[0].checkId | Should -Be 'WIN-DISK-001'
        $res.driftReport.controlFindings[0].status | Should -Be 'Pass'
        $res.devices.Count | Should -Be 2
        $res.devices[0].deviceName | Should -Be 'LAPTOP-01'
        $res.devices[0].passRate | Should -Be 100
        $res.devices[1].deviceName | Should -Be 'LAPTOP-02'
        $res.devices[1].passRate | Should -Be 0
    }
}
