#Requires -Modules Pester
<#
.SYNOPSIS
    Tests for Intune/Compare-IntuneBaselineDrift.ps1 (EPIC-044).
.DESCRIPTION
    Live Intune policies are mocked as objects built from the synthetic fixtures in
    tests/Fixtures/Intune/*.example; nothing here calls Graph. See
    Import-IntuneBaselinePackage.Tests.ps1 for why the fixtures are .example files.
#>

Describe 'Compare-IntuneBaselineDrift' {
    BeforeAll {
        $script:importScript = Join-Path -Path $PSScriptRoot -ChildPath '../../src/M365-Assess/Intune/Import-IntuneBaselinePackage.ps1'
        $script:compareScript = Join-Path -Path $PSScriptRoot -ChildPath '../../src/M365-Assess/Intune/Compare-IntuneBaselineDrift.ps1'
        $fixtureRoot = Join-Path -Path $PSScriptRoot -ChildPath '../Fixtures/Intune'
        $script:catalogText = Get-Content -Path (Join-Path -Path $fixtureRoot -ChildPath 'baseline-settings-catalog-synthetic.json.example') -Raw
        $script:complianceText = Get-Content -Path (Join-Path -Path $fixtureRoot -ChildPath 'baseline-compliance-synthetic.json.example') -Raw

        $script:packageFolder = Join-Path -Path $TestDrive -ChildPath 'Synthetic-Kit-v1.0.0'
        $null = New-Item -Path $script:packageFolder -ItemType Directory -Force
        Set-Content -Path (Join-Path -Path $script:packageFolder -ChildPath 'device-lock.json') -Value $script:catalogText
        Set-Content -Path (Join-Path -Path $script:packageFolder -ChildPath 'compliance.json') -Value $script:complianceText
        $script:baseline = & $script:importScript -Path $script:packageFolder -SourceKind 'custom'

        $script:catalogKey = 'synthetic-example-baseline-device-lock'
        $script:complianceKey = 'synthetic-example-baseline-compliance'
        $script:minLengthKey = 'synthetic_example_devicelock_enabled/synthetic_example_devicelock_minlength'

        # Fresh copies of the live policies, as Invoke-MgGraphRequest returns them (hashtables).
        function Get-LiveCatalogPolicy { $script:catalogText | ConvertFrom-Json -AsHashtable }
        function Get-LiveCompliancePolicy { $script:complianceText | ConvertFrom-Json -AsHashtable }
        function Get-Finding {
            param([Parameter(Mandatory)]$Report, [Parameter(Mandatory)][string]$SettingKey)
            $Report.findings | Where-Object { $_.scope -eq 'setting' -and $_.settingKey -eq $SettingKey }
        }
    }

    Context 'aligned tenant' {
        BeforeAll {
            $script:aligned = & $script:compareScript -Baseline $script:baseline -LivePolicy @((Get-LiveCatalogPolicy), (Get-LiveCompliancePolicy))
        }

        It 'reports every baseline setting as Aligned' {
            $script:aligned.summary.aligned | Should -Be 12
            $script:aligned.summary.drifted | Should -Be 0
            $script:aligned.summary.missing | Should -Be 0
            $script:aligned.summary.extra | Should -Be 0
            $script:aligned.summary.identical | Should -BeTrue
            @($script:aligned.findings | Where-Object { $_.driftStatus -ne 'Aligned' }).Count | Should -Be 0
        }

        It 'pairs each baseline policy with its live policy by name' {
            $script:aligned.summary.policiesCompared | Should -Be 2
            $script:aligned.summary.policiesMissing | Should -Be 0
            foreach ($row in $script:aligned.policies) {
                $row.status | Should -Be 'Aligned'
                $row.matchedBy | Should -Be 'name'
            }
            ($script:aligned.policies | Where-Object { $_.policyKey -eq $script:catalogKey }).livePolicyId | Should -Be '11111111-1111-1111-1111-111111111111'
        }

        It 'records which baseline the comparison used' {
            $script:aligned.schemaVersion | Should -Be '1.0.0'
            $script:aligned.baseline.sha256 | Should -Be $script:baseline.sha256
            $script:aligned.baseline.sourceKind | Should -Be 'custom'
            $script:aligned.baseline.benchmarkVersion | Should -Be '1.0.0'
            $script:aligned.baseline.policyCount | Should -Be 2
            $script:aligned.comparedAt | Should -Match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
        }

        It 'emits an Aligned finding as a passing control finding' {
            $finding = Get-Finding -Report $script:aligned -SettingKey $script:minLengthKey
            $finding.driftStatus | Should -Be 'Aligned'
            $finding.status | Should -Be 'Pass'
            $finding.kind | Should -BeNullOrEmpty
            $finding.currentValue | Should -Be '14'
            $finding.recommendedValue | Should -Be '14'
        }

        It 'treats a secret and a tenant reference as present, not comparable' {
            $live = Get-LiveCatalogPolicy
            $live.settings[4].settingInstance.simpleSettingValue.value = 'a-different-synthetic-token'
            $live.settings[5].settingInstance.simpleSettingValue.value = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($live)
            $secret = Get-Finding -Report $report -SettingKey 'synthetic_example_shared_secret'
            $secret.driftStatus | Should -Be 'Aligned'
            $secret.evidence.limitations | Should -Match 'only presence is checked'
            (Get-Finding -Report $report -SettingKey 'synthetic_example_reusable_group').driftStatus | Should -Be 'Aligned'
            ($report | ConvertTo-Json -Depth 100) | Should -Not -Match 'a-different-synthetic-token'
        }

        It 'does not report drift when settings and group instances are reordered' {
            $live = Get-LiveCatalogPolicy
            [array]::Reverse($live.settings)
            $rules = $live.settings | Where-Object { $_.settingInstance.settingDefinitionId -eq 'synthetic_example_rules' }
            [array]::Reverse($rules.settingInstance.groupSettingCollectionValue)
            $widgets = $live.settings | Where-Object { $_.settingInstance.settingDefinitionId -eq 'synthetic_example_allowed_widgets' }
            [array]::Reverse($widgets.settingInstance.simpleSettingCollectionValue)
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($live)
            ($report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }).status | Should -Be 'Aligned'
        }

        It 'ignores the case of a choice option id' {
            $live = Get-LiveCatalogPolicy
            $live.settings[0].settingInstance.choiceSettingValue.value = 'SYNTHETIC_EXAMPLE_DEVICELOCK_ENABLED_1'
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($live)
            (Get-Finding -Report $report -SettingKey 'synthetic_example_devicelock_enabled').driftStatus | Should -Be 'Aligned'
        }
    }

    Context 'drifted tenant' {
        BeforeAll {
            $live = Get-LiveCatalogPolicy
            # Drifted: a different value.
            $live.settings[0].settingInstance.choiceSettingValue.children[0].simpleSettingValue.value = 8
            # Missing: the banner setting is removed.
            $live.settings = @($live.settings | Where-Object { $_.settingInstance.settingDefinitionId -ne 'synthetic_example_banner_text' })
            # Extra: a setting the baseline does not define.
            $live.settings += @{
                '@odata.type'   = '#microsoft.graph.deviceManagementConfigurationSetting'
                id              = '9'
                settingInstance = @{
                    '@odata.type'       = '#microsoft.graph.deviceManagementConfigurationSimpleSettingInstance'
                    settingDefinitionId = 'synthetic_example_unplanned_setting'
                    simpleSettingValue  = @{ '@odata.type' = '#microsoft.graph.deviceManagementConfigurationIntegerSettingValue'; value = 1 }
                }
            }
            $script:driftedLive = $live
            $script:drifted = & $script:compareScript -Baseline $script:baseline -LivePolicy @($live)
        }

        It 'counts each kind of drift' {
            $script:drifted.summary.aligned | Should -Be 7
            $script:drifted.summary.drifted | Should -Be 1
            $script:drifted.summary.missing | Should -Be 4
            $script:drifted.summary.extra | Should -Be 1
            $script:drifted.summary.identical | Should -BeFalse
            $script:drifted.summary.policiesCompared | Should -Be 1
            $script:drifted.summary.policiesMissing | Should -Be 1
        }

        It 'reports a changed value as Drifted with both sides' {
            $finding = Get-Finding -Report $script:drifted -SettingKey $script:minLengthKey
            $finding.driftStatus | Should -Be 'Drifted'
            $finding.kind | Should -Be 'changed'
            $finding.left | Should -Be 14
            $finding.right | Should -Be 8
            $finding.status | Should -Be 'Fail'
            $finding.currentValue | Should -Be '8'
            $finding.recommendedValue | Should -Be '14'
            $finding.remediation | Should -Match 'back to the baseline value'
            $finding.livePolicyId | Should -Be '11111111-1111-1111-1111-111111111111'
            $finding.path | Should -Match '^settings\[settingDefinitionId=synthetic_example_devicelock_enabled\]'
        }

        It 'reports a setting absent from the live policy as Missing' {
            $finding = Get-Finding -Report $script:drifted -SettingKey 'synthetic_example_banner_text'
            $finding.driftStatus | Should -Be 'Missing'
            $finding.kind | Should -Be 'removed'
            $finding.status | Should -Be 'Fail'
            $finding.currentValue | Should -Be 'Not configured'
            $finding.right | Should -BeNullOrEmpty
            $finding.remediation | Should -Match 'Add this setting'
        }

        It 'reports a live setting the baseline does not define as Extra' {
            $finding = Get-Finding -Report $script:drifted -SettingKey 'synthetic_example_unplanned_setting'
            $finding.driftStatus | Should -Be 'Extra'
            $finding.kind | Should -Be 'added'
            $finding.status | Should -Be 'Info'
            $finding.left | Should -BeNullOrEmpty
            $finding.right | Should -Be 1
            $finding.recommendedValue | Should -Be 'Not defined by the baseline'
        }

        It 'reports a baseline policy with no live counterpart as Missing, policy and settings' {
            $row = $script:drifted.policies | Where-Object { $_.policyKey -eq $script:complianceKey }
            $row.status | Should -Be 'Missing'
            $row.missing | Should -Be 3
            $row.livePolicyId | Should -BeNullOrEmpty
            $policyFinding = $script:drifted.findings | Where-Object { $_.scope -eq 'policy' -and $_.policyKey -eq $script:complianceKey }
            $policyFinding.driftStatus | Should -Be 'Missing'
            $policyFinding.currentValue | Should -Be 'Policy not deployed'
            $policyFinding.remediation | Should -Match 'Deploy the baseline policy'
            $settingFinding = Get-Finding -Report $script:drifted -SettingKey 'passwordminimumlength'
            $settingFinding.driftStatus | Should -Be 'Missing'
            $settingFinding.recommendedValue | Should -Be '14'
        }

        It 'marks a matched policy with failing settings as Drifted' {
            $row = $script:drifted.policies | Where-Object { $_.policyKey -eq $script:catalogKey }
            $row.status | Should -Be 'Drifted'
            $row.aligned | Should -Be 7
            $row.drifted | Should -Be 1
            $row.missing | Should -Be 1
            $row.extra | Should -Be 1
        }

        It 'gives every finding the control-finding and evidence fields' {
            foreach ($finding in $script:drifted.findings) {
                foreach ($field in 'checkId', 'status', 'setting', 'currentValue', 'recommendedValue', 'category', 'source', 'collector', 'collectedAt', 'evidence', 'path', 'kind', 'left', 'right') {
                    $finding.PSObject.Properties.Name | Should -Contain $field
                }
                $finding.status | Should -BeIn @('Pass', 'Fail', 'Info')
                $finding.driftStatus | Should -BeIn @('Aligned', 'Drifted', 'Missing', 'Extra')
                $finding.source | Should -Be 'intune'
                $finding.collector | Should -Be 'IntuneBaselineDrift'
                $finding.evidence.collectionMethod | Should -Match 'Compare-IntuneBaselineDrift'
                $finding.evidence.raw.baselineSha256 | Should -Be $script:baseline.sha256
            }
        }

        It 'omits Aligned findings with -ExcludeAligned but still counts them' {
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($script:driftedLive) -ExcludeAligned
            @($report.findings | Where-Object { $_.driftStatus -eq 'Aligned' }).Count | Should -Be 0
            @($report.findings).Count | Should -BeGreaterThan 0
            $report.summary.aligned | Should -Be 7
        }

        It 'writes the report to -OutputPath as JSON' {
            $outFile = Join-Path -Path $TestDrive -ChildPath 'drift-out.json'
            $message = & $script:compareScript -Baseline $script:baseline -LivePolicy @($script:driftedLive) -OutputPath $outFile
            $message | Should -Match '1 drifted, 4 missing, 1 extra'
            $saved = Get-Content -Path $outFile -Raw | ConvertFrom-Json
            $saved.summary.drifted | Should -Be 1
            @($saved.findings).Count | Should -Be @($script:drifted.findings).Count
        }
    }

    Context 'live policy shapes' {
        It 'reports everything Missing when the tenant has no policies' {
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @()
            $report.summary.missing | Should -Be 12
            $report.summary.aligned | Should -Be 0
            $report.summary.policiesMissing | Should -Be 2
            @($report.findings | Where-Object { $_.scope -eq 'policy' }).Count | Should -Be 2
        }

        It 'accepts PSCustomObject policies as well as hashtables' {
            $live = $script:catalogText | ConvertFrom-Json
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($live)
            ($report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }).status | Should -Be 'Aligned'
        }

        It 'accepts the portal worker wrapper around a policy body' {
            $policy = Get-LiveCompliancePolicy
            $body = @{}
            foreach ($key in $policy.Keys) {
                if ($key -notin 'id', 'displayName') { $body[$key] = $policy[$key] }
            }
            $wrapper = @{
                id          = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
                displayName = 'SYNTHETIC Example Baseline - Compliance'
                platform    = 'windows'
                body        = $body
                assignments = @()
            }
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($wrapper)
            $row = $report.policies | Where-Object { $_.policyKey -eq $script:complianceKey }
            $row.status | Should -Be 'Aligned'
            $row.livePolicyId | Should -Be 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
        }

        It 'accepts a single live policy that is not wrapped in an array' {
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy (Get-LiveCompliancePolicy)
            ($report.policies | Where-Object { $_.policyKey -eq $script:complianceKey }).status | Should -Be 'Aligned'
            $report.summary.aligned | Should -Be 3
        }

        It 'compares a baseline against its own normalised policies' {
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($script:baseline.policies)
            $report.summary.identical | Should -BeTrue
            $report.summary.aligned | Should -Be 12
        }

        It 'skips a live object that is not a policy without failing' {
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @(@{ unrelated = 'object' }, (Get-LiveCompliancePolicy)) -WarningAction SilentlyContinue
            @($report.skippedLivePolicies).Count | Should -Be 1
            $report.skippedLivePolicies[0].reason | Should -Match 'Not a recognised Intune policy export'
            ($report.policies | Where-Object { $_.policyKey -eq $script:complianceKey }).status | Should -Be 'Aligned'
        }

        It 'keeps findings an array when there is exactly one' {
            $single = '{ "@odata.type": "#microsoft.graph.windows10CompliancePolicy", "displayName": "SYNTHETIC Single Setting", "passwordRequired": true }'
            $file = Join-Path -Path $TestDrive -ChildPath 'single-setting.json'
            Set-Content -Path $file -Value $single
            $baseline = & $script:importScript -Path $file
            $report = & $script:compareScript -Baseline $baseline -LivePolicy @(($single | ConvertFrom-Json -AsHashtable))
            $report.findings -is [array] | Should -BeTrue
            $report.findings.Count | Should -Be 1
            $report.policies -is [array] | Should -BeTrue
            $report.policies.Count | Should -Be 1
            $report.findings[0].driftStatus | Should -Be 'Aligned'
        }
    }

    Context 'policy matching' {
        BeforeAll {
            $script:renamed = Get-LiveCatalogPolicy
            $script:renamed.name = 'Client Prefix - Device Lock (pilot ring)'
        }

        It 'does not pair a renamed policy when matching by name' {
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($script:renamed)
            ($report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }).status | Should -Be 'Missing'
            $report.summary.livePoliciesUnmatched | Should -Be 1
        }

        It 'matches names regardless of case and spacing' {
            $live = Get-LiveCatalogPolicy
            $live.name = '  synthetic   example baseline - DEVICE LOCK '
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($live)
            ($report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }).matchedBy | Should -Be 'name'
        }

        It 'pairs a renamed policy by shared settings with -MatchBy BestOverlap' {
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($script:renamed) -MatchBy BestOverlap
            $row = $report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }
            $row.matchedBy | Should -Be 'overlap'
            $row.status | Should -Be 'Aligned'
            $row.livePolicyName | Should -Be 'Client Prefix - Device Lock (pilot ring)'
        }

        It 'does not pair policies that share too few settings' {
            $live = Get-LiveCatalogPolicy
            $live.name = 'Unrelated'
            $live.settings = @($live.settings[1])
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($live) -MatchBy BestOverlap
            ($report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }).status | Should -Be 'Missing'
        }

        It 'never pairs a configuration baseline with a compliance policy' {
            $live = Get-LiveCompliancePolicy
            $live.displayName = 'SYNTHETIC Example Baseline - Device Lock'
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($live) -MatchBy BestOverlap
            ($report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }).status | Should -Be 'Missing'
        }

        It 'honours an explicit -PolicyMap by policy key and live id' {
            $policyMap = @{}
            $policyMap[$script:catalogKey] = '11111111-1111-1111-1111-111111111111'
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($script:renamed) -PolicyMap $policyMap
            $row = $report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }
            $row.matchedBy | Should -Be 'map'
            $row.status | Should -Be 'Aligned'
        }

        It 'reports an unmatched live policy as Extra only when asked' {
            $quiet = & $script:compareScript -Baseline $script:baseline -LivePolicy @($script:renamed)
            @($quiet.findings | Where-Object { $_.driftStatus -eq 'Extra' }).Count | Should -Be 0
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($script:renamed) -IncludeUnmatchedLivePolicy
            $extra = $report.findings | Where-Object { $_.driftStatus -eq 'Extra' -and $_.scope -eq 'policy' }
            $extra.livePolicyName | Should -Be 'Client Prefix - Device Lock (pilot ring)'
            $extra.status | Should -Be 'Info'
            $extra.policyKey | Should -BeNullOrEmpty
        }
    }

    Context 'control mapping' {
        BeforeAll {
            $live = Get-LiveCatalogPolicy
            $live.settings[0].settingInstance.choiceSettingValue.children[0].simpleSettingValue.value = 8
            $script:mappedLive = @($live, (Get-LiveCompliancePolicy))
            # One entry per lookup level: a full setting key, a leaf definition id (shared
            # by both group instances), and a whole baseline policy.
            $map = @{}
            $map[$script:minLengthKey] = 'SYN-KEY-001'
            $map['synthetic_example_rules_action'] = 'SYN-DEF-001'
            $map[$script:complianceKey] = 'SYN-POLICY-001'
            $script:mapped = & $script:compareScript -Baseline $script:baseline -LivePolicy $script:mappedLive -CheckIdMap $map -DefaultCheckId 'SYN-DEFAULT-001'
        }

        It 'resolves checkId from setting key, then definition id, then policy, then default' {
            (Get-Finding -Report $script:mapped -SettingKey $script:minLengthKey).checkId | Should -Be 'SYN-KEY-001'
            (Get-Finding -Report $script:mapped -SettingKey 'synthetic_example_rules[0]/synthetic_example_rules_action').checkId | Should -Be 'SYN-DEF-001'
            (Get-Finding -Report $script:mapped -SettingKey 'synthetic_example_rules[1]/synthetic_example_rules_action').checkId | Should -Be 'SYN-DEF-001'
            (Get-Finding -Report $script:mapped -SettingKey 'passwordrequired').checkId | Should -Be 'SYN-POLICY-001'
            (Get-Finding -Report $script:mapped -SettingKey 'synthetic_example_devicelock_enabled').checkId | Should -Be 'SYN-DEFAULT-001'
        }

        It 'rolls findings up to one control finding per checkId' {
            $byCheck = @{}
            foreach ($control in $script:mapped.controlFindings) { $byCheck[$control.checkId] = $control }
            $byCheck.Keys.Count | Should -Be 4
            $byCheck['SYN-KEY-001'].status | Should -Be 'Fail'
            $byCheck['SYN-KEY-001'].currentValue | Should -Be '0 aligned, 1 drifted, 0 missing, 0 extra'
            $byCheck['SYN-POLICY-001'].status | Should -Be 'Pass'
            $byCheck['SYN-POLICY-001'].currentValue | Should -Be '3 aligned, 0 drifted, 0 missing, 0 extra'
            $byCheck['SYN-DEF-001'].status | Should -Be 'Pass'
            $byCheck['SYN-DEF-001'].currentValue | Should -Be '2 aligned, 0 drifted, 0 missing, 0 extra'
            $byCheck['SYN-DEFAULT-001'].recommendedValue | Should -Be 'All baseline settings aligned'
            $byCheck['SYN-DEFAULT-001'].source | Should -Be 'intune'
        }

        It 'leaves checkId empty and emits no control findings without a mapping' {
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy $script:mappedLive
            @($report.controlFindings).Count | Should -Be 0
            @($report.findings | Where-Object { $_.checkId }).Count | Should -Be 0
        }
    }

    Context 'baseline input' {
        It 'gives the same result from a saved baseline file as from the object' {
            $file = Join-Path -Path $TestDrive -ChildPath 'saved-baseline.json'
            $null = & $script:importScript -Path $script:packageFolder -OutputPath $file
            $live = Get-LiveCatalogPolicy
            $live.settings[0].settingInstance.choiceSettingValue.children[0].simpleSettingValue.value = 8
            $fromFile = & $script:compareScript -BaselinePath $file -LivePolicy @($live)
            $fromObject = & $script:compareScript -Baseline $script:baseline -LivePolicy @($live)
            ($fromFile.summary | ConvertTo-Json) | Should -Be ($fromObject.summary | ConvertTo-Json)
            $fromFile.baseline.sha256 | Should -Be $script:baseline.sha256
            (Get-Finding -Report $fromFile -SettingKey $script:minLengthKey).driftStatus | Should -Be 'Drifted'
        }

        It 'rejects an object that is not a baseline package' {
            { & $script:compareScript -Baseline ([PSCustomObject]@{ name = 'not a package' }) -LivePolicy @() } |
                Should -Throw -ExpectedMessage '*not a package produced by Import-IntuneBaselinePackage*'
        }

        It 'rejects a baseline package from an unsupported schema version' {
            $future = [PSCustomObject]@{ schemaVersion = '2.0.0'; policies = @() }
            { & $script:compareScript -Baseline $future -LivePolicy @() } | Should -Throw -ExpectedMessage '*schema 2.0.0 is not supported*'
        }

        It 'fails when the baseline file does not exist' {
            { & $script:compareScript -BaselinePath (Join-Path -Path $TestDrive -ChildPath 'missing.json') -LivePolicy @() } |
                Should -Throw -ExpectedMessage '*not found*'
        }
    }
}
