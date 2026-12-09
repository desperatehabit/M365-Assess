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

        # Builders for small synthetic Settings Catalog policies (invented setting ids).
        function New-TestSimpleInstance {
            param([Parameter(Mandatory)][string]$Id, [Parameter()][AllowNull()][object]$Value)
            @{ settingDefinitionId = $Id; simpleSettingValue = @{ value = $Value } }
        }
        function New-TestCollectionInstance {
            param([Parameter(Mandatory)][string]$Id, [Parameter()][AllowEmptyCollection()][object[]]$Value = @())
            @{ settingDefinitionId = $Id; simpleSettingCollectionValue = @($Value | ForEach-Object { @{ value = $_ } }) }
        }
        function New-TestGroupInstance {
            # Each group is a hashtable of child settingDefinitionId -> value.
            param([Parameter(Mandatory)][string]$Id, [Parameter()][AllowEmptyCollection()][hashtable[]]$Group = @())
            $instances = [System.Collections.Generic.List[object]]::new()
            foreach ($members in $Group) {
                $instances.Add(@{ children = @($members.Keys | Sort-Object | ForEach-Object { New-TestSimpleInstance -Id $_ -Value $members[$_] }) })
            }
            @{ settingDefinitionId = $Id; groupSettingCollectionValue = $instances.ToArray() }
        }
        function New-TestCatalogPolicy {
            param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][object[]]$Instance)
            @{
                name         = $Name
                platforms    = 'windows10'
                technologies = 'mdm'
                settings     = @($Instance | ForEach-Object { @{ settingInstance = $_ } })
            }
        }
        function Import-TestPolicy {
            param([Parameter(Mandatory)][object]$Policy, [Parameter(Mandatory)][string]$FileName)
            $file = Join-Path -Path $TestDrive -ChildPath $FileName
            Set-Content -Path $file -Value ($Policy | ConvertTo-Json -Depth 30)
            & $script:importScript -Path $file
        }
        function Invoke-TestUnderCulture {
            param([Parameter(Mandatory)][string]$Culture, [Parameter(Mandatory)][scriptblock]$Script)
            $original = [cultureinfo]::CurrentCulture
            try {
                [cultureinfo]::CurrentCulture = [cultureinfo]::GetCultureInfo($Culture)
                & $Script
            }
            finally {
                [cultureinfo]::CurrentCulture = $original
            }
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

        It 'skips a live object that cannot be read and still compares the rest' {
            # A self-referencing object never ends; a FileInfo nests through its parent folders.
            $loop = @{ name = 'SYNTHETIC Self Reference' }
            $loop['self'] = $loop
            $fileObject = Get-Item -LiteralPath $script:compareScript
            $warnings = @()
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($loop, (Get-LiveCompliancePolicy), $fileObject, (Get-LiveCatalogPolicy)) -WarningVariable warnings -WarningAction SilentlyContinue
            $report.skippedLivePolicies -is [array] | Should -BeTrue
            $report.skippedLivePolicies.Count | Should -Be 2
            $report.skippedLivePolicies[0].policy | Should -Be 'LivePolicy[0]'
            $report.skippedLivePolicies[0].reason | Should -Match '^unreadable object: .*nesting exceeds 64 levels'
            $report.skippedLivePolicies[1].policy | Should -Be 'LivePolicy[2]'
            $report.skippedLivePolicies[1].reason | Should -Not -BeNullOrEmpty
            ($warnings -join ' ') | Should -Match "Live policy 'LivePolicy\[0\]' was not compared"
            $report.summary.identical | Should -BeTrue
            $report.summary.aligned | Should -Be 12
            $report.summary.policiesCompared | Should -Be 2
        }

        It 'skips an object shaped like a typed Graph SDK model instead of comparing it wrongly' {
            # SDK model objects keep the setting value under AdditionalProperties.
            $sdkShaped = [PSCustomObject]@{
                Id           = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
                Name         = 'SYNTHETIC Example Baseline - Device Lock'
                Platforms    = 'windows10'
                Technologies = 'mdm'
                Settings     = @(
                    [PSCustomObject]@{
                        Id              = '0'
                        SettingInstance = [PSCustomObject]@{
                            SettingDefinitionId  = 'synthetic_example_devicelock_enabled'
                            AdditionalProperties = @{
                                '@odata.type'      = '#microsoft.graph.deviceManagementConfigurationChoiceSettingInstance'
                                choiceSettingValue = @{ value = 'synthetic_example_devicelock_enabled_1'; children = @() }
                            }
                        }
                    }
                )
            }
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($sdkShaped) -WarningAction SilentlyContinue
            @($report.skippedLivePolicies).Count | Should -Be 1
            $report.skippedLivePolicies[0].policy | Should -Be 'SYNTHETIC Example Baseline - Device Lock'
            $report.skippedLivePolicies[0].reason | Should -Match 'no recognised setting value'
            ($report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }).status | Should -Be 'Missing'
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

        It 'reports no -PolicyMap issues when every entry resolves' {
            $policyMap = @{}
            $policyMap[$script:catalogKey] = '11111111-1111-1111-1111-111111111111'
            $warnings = @()
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($script:renamed) -PolicyMap $policyMap -WarningVariable warnings -WarningAction SilentlyContinue
            @($report.policyMapIssues).Count | Should -Be 0
            @($warnings | Where-Object { "$_" -match 'PolicyMap' }).Count | Should -Be 0
        }

        It 'warns and records a -PolicyMap entry whose live policy does not exist' {
            # The live policy has the baseline's own name, so matching by name would pair it.
            $policyMap = @{}
            $policyMap[$script:catalogKey] = 'no-such-live-policy'
            $warnings = @()
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @((Get-LiveCatalogPolicy)) -PolicyMap $policyMap -WarningVariable warnings -WarningAction SilentlyContinue
            $row = $report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }
            $row.status | Should -Be 'Missing'
            $row.matchedBy | Should -BeNullOrEmpty
            $row.livePolicyId | Should -BeNullOrEmpty
            $report.policyMapIssues -is [array] | Should -BeTrue
            $report.policyMapIssues.Count | Should -Be 1
            $report.policyMapIssues[0].baselinePolicy | Should -Be $script:catalogKey
            $report.policyMapIssues[0].livePolicy | Should -Be 'no-such-live-policy'
            $report.policyMapIssues[0].reason | Should -Be 'live-policy-not-found'
            ($warnings -join ' ') | Should -Match "-PolicyMap pairs baseline policy '$($script:catalogKey)' with live policy 'no-such-live-policy'"
            $report.summary.livePoliciesUnmatched | Should -Be 1
        }

        It 'does not fall back to overlap matching for an unresolved -PolicyMap entry' {
            $policyMap = @{}
            $policyMap[$script:catalogKey] = 'no-such-live-policy'
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @($script:renamed) -PolicyMap $policyMap -MatchBy BestOverlap -WarningAction SilentlyContinue
            ($report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }).status | Should -Be 'Missing'
        }

        It 'warns and records a -PolicyMap entry whose baseline policy does not exist' {
            $policyMap = @{ 'no-such-baseline-policy' = '11111111-1111-1111-1111-111111111111' }
            $warnings = @()
            $report = & $script:compareScript -Baseline $script:baseline -LivePolicy @((Get-LiveCatalogPolicy)) -PolicyMap $policyMap -WarningVariable warnings -WarningAction SilentlyContinue
            $report.policyMapIssues.Count | Should -Be 1
            $report.policyMapIssues[0].baselinePolicy | Should -Be 'no-such-baseline-policy'
            $report.policyMapIssues[0].reason | Should -Be 'baseline-policy-not-found'
            ($warnings -join ' ') | Should -Match "-PolicyMap names baseline policy 'no-such-baseline-policy', which is not in the baseline package"
            # The entry is ignored; the real baseline policy still pairs by name.
            $row = $report.policies | Where-Object { $_.policyKey -eq $script:catalogKey }
            $row.matchedBy | Should -Be 'name'
            $row.status | Should -Be 'Aligned'
        }

        It 'records the -PolicyMap issues in the -OutputPath file' {
            $policyMap = @{}
            $policyMap[$script:catalogKey] = 'no-such-live-policy'
            $outFile = Join-Path -Path $TestDrive -ChildPath 'map-issues.json'
            $null = & $script:compareScript -Baseline $script:baseline -LivePolicy @((Get-LiveCatalogPolicy)) -PolicyMap $policyMap -OutputPath $outFile -WarningAction SilentlyContinue
            $saved = Get-Content -Path $outFile -Raw | ConvertFrom-Json
            @($saved.policyMapIssues).Count | Should -Be 1
            $saved.policyMapIssues[0].reason | Should -Be 'live-policy-not-found'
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
            # Group instance keys carry a content signature, so these rows are found by definition id.
            $groupRows = @($script:mapped.findings | Where-Object { $_.settingDefinitionId -eq 'synthetic_example_rules_action' })
            $groupRows.Count | Should -Be 2
            foreach ($row in $groupRows) { $row.checkId | Should -Be 'SYN-DEF-001' }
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

    Context 'date-time values' {
        BeforeAll {
            $script:dateText = '2026-03-03T08:30:00Z'
            $script:dateId = 'synthetic_example_start_time'
            $script:datePolicyName = 'SYNTHETIC Date Values'
            $policy = New-TestCatalogPolicy -Name $script:datePolicyName -Instance @(New-TestSimpleInstance -Id $script:dateId -Value $script:dateText)
            $script:dateBaseline = Import-TestPolicy -Policy $policy -FileName 'date-baseline.json'

            function Compare-TestDateValue {
                param([Parameter(Mandatory)][object]$Value, [Parameter()][object]$Baseline = $script:dateBaseline)
                $live = New-TestCatalogPolicy -Name $script:datePolicyName -Instance @(New-TestSimpleInstance -Id $script:dateId -Value $Value)
                $report = & $script:compareScript -Baseline $Baseline -LivePolicy @($live)
                Get-Finding -Report $report -SettingKey $script:dateId
            }
        }

        It 'keeps the baseline value as the string the file carried' {
            $script:dateBaseline.policies[0].settings[0].value | Should -BeOfType [string]
            $script:dateBaseline.policies[0].settings[0].value | Should -BeExactly $script:dateText
        }

        It 'is Aligned with the same instant as a UTC DateTime' {
            $finding = Compare-TestDateValue -Value ([datetime]::new(2026, 3, 3, 8, 30, 0, [System.DateTimeKind]::Utc))
            $finding.driftStatus | Should -Be 'Aligned'
        }

        It 'is Aligned with the same instant as a local DateTime' {
            $local = [datetime]::new(2026, 3, 3, 8, 30, 0, [System.DateTimeKind]::Utc).ToLocalTime()
            (Compare-TestDateValue -Value $local).driftStatus | Should -Be 'Aligned'
        }

        It 'is Aligned with the same instant as a DateTimeOffset in another zone' {
            $offset = [datetimeoffset]::new(2026, 3, 3, 10, 30, 0, [timespan]::FromHours(2))
            (Compare-TestDateValue -Value $offset).driftStatus | Should -Be 'Aligned'
        }

        It 'is Aligned with the same instant written as <Text>' -ForEach @(
            @{ Text = '2026-03-03T08:30:00.000Z' }
            @{ Text = '2026-03-03T08:30:00+00:00' }
            @{ Text = '2026-03-03T10:30:00+02:00' }
            @{ Text = '2026-03-03T08:30:00' }
        ) {
            (Compare-TestDateValue -Value $Text).driftStatus | Should -Be 'Aligned'
        }

        It 'is Aligned with a live policy read the way Graph and ConvertFrom-Json read it' {
            $json = New-TestCatalogPolicy -Name $script:datePolicyName -Instance @(New-TestSimpleInstance -Id $script:dateId -Value $script:dateText) | ConvertTo-Json -Depth 30
            $live = $json | ConvertFrom-Json -AsHashtable
            # The reader has already turned the string into a DateTime.
            $live.settings[0].settingInstance.simpleSettingValue.value | Should -BeOfType [datetime]
            $report = & $script:compareScript -Baseline $script:dateBaseline -LivePolicy @($live)
            (Get-Finding -Report $report -SettingKey $script:dateId).driftStatus | Should -Be 'Aligned'
            $report.summary.identical | Should -BeTrue
        }

        It 'is Aligned when the baseline itself was reloaded with ConvertFrom-Json' {
            $outFile = Join-Path -Path $TestDrive -ChildPath 'date-baseline-out.json'
            $null = & $script:importScript -Path (Join-Path -Path $TestDrive -ChildPath 'date-baseline.json') -OutputPath $outFile
            $reloaded = Get-Content -Path $outFile -Raw | ConvertFrom-Json
            $reloaded.policies[0].settings[0].value | Should -BeOfType [datetime]
            $live = New-TestCatalogPolicy -Name $script:datePolicyName -Instance @(New-TestSimpleInstance -Id $script:dateId -Value $script:dateText)
            $report = & $script:compareScript -Baseline $reloaded -LivePolicy @($live)
            (Get-Finding -Report $report -SettingKey $script:dateId).driftStatus | Should -Be 'Aligned'
            # Provenance reads the same as from the importer's own object.
            $report.baseline.importedAt | Should -BeOfType [string]
            $report.baseline.importedAt | Should -Match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
            $report.baseline.sha256 | Should -Be $reloaded.sha256
        }

        It 'reports a different instant as Drifted' {
            $finding = Compare-TestDateValue -Value ([datetime]::new(2026, 3, 3, 8, 31, 0, [System.DateTimeKind]::Utc))
            $finding.driftStatus | Should -Be 'Drifted'
            $finding.left | Should -BeExactly $script:dateText
            $finding.recommendedValue | Should -BeExactly $script:dateText
        }

        It 'does not read a string with trailing text as a date' {
            $policy = New-TestCatalogPolicy -Name $script:datePolicyName -Instance @(New-TestSimpleInstance -Id $script:dateId -Value '2026-03-03T08:30:00Z synthetic note')
            $baseline = Import-TestPolicy -Policy $policy -FileName 'date-with-text.json'
            (Compare-TestDateValue -Value '2026-03-03T08:30:00Z synthetic note' -Baseline $baseline).driftStatus | Should -Be 'Aligned'
            # The same instant spelled differently: equal as dates, but these are not dates.
            (Compare-TestDateValue -Value '2026-03-03T08:30:00.000Z synthetic note' -Baseline $baseline).driftStatus | Should -Be 'Drifted'
        }

        It 'does not read a date without a time, or other text, as a date-time' {
            $policy = New-TestCatalogPolicy -Name $script:datePolicyName -Instance @(New-TestSimpleInstance -Id $script:dateId -Value '2026-03-03')
            $baseline = Import-TestPolicy -Policy $policy -FileName 'date-only.json'
            (Compare-TestDateValue -Value '2026-03-03' -Baseline $baseline).driftStatus | Should -Be 'Aligned'
            (Compare-TestDateValue -Value '2026-03-03T00:00:00Z' -Baseline $baseline).driftStatus | Should -Be 'Drifted'
            (Compare-TestDateValue -Value '03/03/2026' -Baseline $baseline).driftStatus | Should -Be 'Drifted'
        }
    }

    Context 'collection values keep their shape' {
        BeforeAll {
            $script:shapeName = 'SYNTHETIC Collection Shapes'
            $policy = New-TestCatalogPolicy -Name $script:shapeName -Instance @(
                (New-TestCollectionInstance -Id 'synthetic_example_single_list' -Value @('only-item'))
                (New-TestCollectionInstance -Id 'synthetic_example_empty_list')
            )
            $script:shapeBaseline = Import-TestPolicy -Policy $policy -FileName 'shapes.json'
            $script:shapeAligned = & $script:compareScript -Baseline $script:shapeBaseline -LivePolicy @($policy)
            $script:shapeDriftedLive = New-TestCatalogPolicy -Name $script:shapeName -Instance @(
                (New-TestCollectionInstance -Id 'synthetic_example_single_list' -Value @('other-item'))
                (New-TestCollectionInstance -Id 'synthetic_example_empty_list' -Value @('added-item'))
            )
            $script:shapeDrifted = & $script:compareScript -Baseline $script:shapeBaseline -LivePolicy @($script:shapeDriftedLive)
        }

        It 'keeps a one-item collection an array in left and right' {
            $finding = Get-Finding -Report $script:shapeAligned -SettingKey 'synthetic_example_single_list'
            $finding.driftStatus | Should -Be 'Aligned'
            ($finding.left -is [array]) | Should -BeTrue
            ($finding.right -is [array]) | Should -BeTrue
            $finding.left.Count | Should -Be 1
            $finding.right.Count | Should -Be 1
            $finding.left[0] | Should -Be 'only-item'
            # The text fields describe the same shape.
            $finding.recommendedValue | Should -Be '["only-item"]'
            $finding.currentValue | Should -Be '["only-item"]'
        }

        It 'keeps an empty collection an empty array, not null' {
            $finding = Get-Finding -Report $script:shapeAligned -SettingKey 'synthetic_example_empty_list'
            $finding.driftStatus | Should -Be 'Aligned'
            ($finding.left -is [array]) | Should -BeTrue
            ($finding.right -is [array]) | Should -BeTrue
            $finding.left.Count | Should -Be 0
            $finding.right.Count | Should -Be 0
            $finding.recommendedValue | Should -Be '[]'
            $finding.currentValue | Should -Be '[]'
        }

        It 'keeps the shape on a Drifted row' {
            $single = Get-Finding -Report $script:shapeDrifted -SettingKey 'synthetic_example_single_list'
            $single.driftStatus | Should -Be 'Drifted'
            ($single.left -is [array]) | Should -BeTrue
            ($single.right -is [array]) | Should -BeTrue
            $single.right[0] | Should -Be 'other-item'
            $empty = Get-Finding -Report $script:shapeDrifted -SettingKey 'synthetic_example_empty_list'
            $empty.driftStatus | Should -Be 'Drifted'
            ($empty.left -is [array]) | Should -BeTrue
            $empty.left.Count | Should -Be 0
            $empty.recommendedValue | Should -Be '[]'
            ($empty.right -is [array]) | Should -BeTrue
            $empty.currentValue | Should -Be '["added-item"]'
        }

        It 'writes the same shapes to the -OutputPath file' {
            $outFile = Join-Path -Path $TestDrive -ChildPath 'shapes-drift.json'
            $null = & $script:compareScript -Baseline $script:shapeBaseline -LivePolicy @($script:shapeDriftedLive) -OutputPath $outFile
            $text = Get-Content -Path $outFile -Raw
            $saved = $text | ConvertFrom-Json
            $single = $saved.findings | Where-Object { $_.settingKey -eq 'synthetic_example_single_list' }
            ($single.left -is [array]) | Should -BeTrue
            ($single.right -is [array]) | Should -BeTrue
            $empty = $saved.findings | Where-Object { $_.settingKey -eq 'synthetic_example_empty_list' }
            ($empty.left -is [array]) | Should -BeTrue
            $empty.left.Count | Should -Be 0
            $text | Should -Match '"left":\s*\[\s*"only-item"\s*\]'
            $text | Should -Match '"left":\s*\[\s*\]'
            $text | Should -Match '"right":\s*\[\s*"added-item"\s*\]'
        }
    }

    Context 'ordering does not depend on case or culture' {
        It 'is Aligned when a collection holds the same members in another order' {
            $policy = New-TestCatalogPolicy -Name 'SYNTHETIC Order' -Instance @(New-TestCollectionInstance -Id 'synthetic_example_order_list' -Value @('a', 'A', 'b', 'B'))
            $baseline = Import-TestPolicy -Policy $policy -FileName 'order.json'
            foreach ($order in @('A', 'a', 'B', 'b'), @('B', 'b', 'A', 'a'), @('b', 'a', 'B', 'A')) {
                $live = New-TestCatalogPolicy -Name 'SYNTHETIC Order' -Instance @(New-TestCollectionInstance -Id 'synthetic_example_order_list' -Value $order)
                $report = & $script:compareScript -Baseline $baseline -LivePolicy @($live)
                $report.summary.identical | Should -BeTrue -Because "order $($order -join ',') holds the same members"
            }
        }

        It 'still reports a member that differs only in case as Drifted' {
            $policy = New-TestCatalogPolicy -Name 'SYNTHETIC Order' -Instance @(New-TestCollectionInstance -Id 'synthetic_example_order_list' -Value @('a', 'b'))
            $baseline = Import-TestPolicy -Policy $policy -FileName 'order-case.json'
            $live = New-TestCatalogPolicy -Name 'SYNTHETIC Order' -Instance @(New-TestCollectionInstance -Id 'synthetic_example_order_list' -Value @('A', 'b'))
            (& $script:compareScript -Baseline $baseline -LivePolicy @($live)).summary.drifted | Should -Be 1
        }

        It 'is Aligned when the baseline was imported under one culture and compared under another' {
            # Danish sorts "aa" after "z"; a culture-sensitive sort would reorder the collection.
            $policy = New-TestCatalogPolicy -Name 'SYNTHETIC Culture' -Instance @(
                (New-TestCollectionInstance -Id 'synthetic_example_culture_list' -Value @('z', 'aa', 'ab'))
                (New-TestGroupInstance -Id 'synthetic_example_culture_rules' -Group @(
                    @{ synthetic_example_culture_rule_name = 'aa' }
                    @{ synthetic_example_culture_rule_name = 'z' }
                ))
            )
            $baseline = Invoke-TestUnderCulture -Culture 'en-US' -Script { Import-TestPolicy -Policy $policy -FileName 'culture.json' }
            $again = Invoke-TestUnderCulture -Culture 'da-DK' -Script { Import-TestPolicy -Policy $policy -FileName 'culture-again.json' }
            $again.policies[0].contentHash | Should -Be $baseline.policies[0].contentHash
            @($again.policies[0].settings | ForEach-Object { $_.settingKey }) | Should -Be @($baseline.policies[0].settings | ForEach-Object { $_.settingKey })
            $report = Invoke-TestUnderCulture -Culture 'da-DK' -Script { & $script:compareScript -Baseline $baseline -LivePolicy @($policy) }
            $report.summary.identical | Should -BeTrue
            $report.summary.aligned | Should -Be 4
        }
    }

    Context 'group setting collections' {
        BeforeAll {
            $script:groupName = 'SYNTHETIC Group Rules'
            $script:groupId = 'synthetic_example_fw_rules'
            $script:alpha = @{ synthetic_example_fw_rule_name = 'alpha'; synthetic_example_fw_rule_action = 'block'; synthetic_example_fw_rule_level = 1 }
            $script:beta = @{ synthetic_example_fw_rule_name = 'beta'; synthetic_example_fw_rule_action = 'audit'; synthetic_example_fw_rule_level = 2 }
            $script:gamma = @{ synthetic_example_fw_rule_name = 'gamma'; synthetic_example_fw_rule_action = 'warn'; synthetic_example_fw_rule_level = 3 }

            function New-TestGroupPolicy {
                param([Parameter()][AllowEmptyCollection()][hashtable[]]$Group = @())
                New-TestCatalogPolicy -Name $script:groupName -Instance @(New-TestGroupInstance -Id $script:groupId -Group $Group)
            }
            $script:groupBaseline = Import-TestPolicy -Policy (New-TestGroupPolicy -Group @($script:alpha, $script:beta)) -FileName 'group-baseline.json'
        }

        It 'is Aligned with the same groups in either order' {
            foreach ($order in @($script:alpha, $script:beta), @($script:beta, $script:alpha)) {
                $report = & $script:compareScript -Baseline $script:groupBaseline -LivePolicy @((New-TestGroupPolicy -Group $order))
                $report.summary.identical | Should -BeTrue
                $report.summary.aligned | Should -Be 7
            }
        }

        It 'reports one changed child value as exactly one Drifted row on the right group' {
            $changed = $script:beta.Clone()
            $changed.synthetic_example_fw_rule_action = 'warn'
            foreach ($order in @($script:alpha, $changed), @($changed, $script:alpha)) {
                $report = & $script:compareScript -Baseline $script:groupBaseline -LivePolicy @((New-TestGroupPolicy -Group $order))
                $report.summary.drifted | Should -Be 1
                $report.summary.missing | Should -Be 0
                $report.summary.extra | Should -Be 0
                $report.summary.aligned | Should -Be 6
                $drifted = $report.findings | Where-Object { $_.driftStatus -eq 'Drifted' }
                $drifted.settingDefinitionId | Should -Be 'synthetic_example_fw_rule_action'
                $drifted.left | Should -Be 'audit'
                $drifted.right | Should -Be 'warn'
                # Attributed to the beta group: its unchanged siblings sit under the same group key.
                # The key holds [ ], so compare it as plain text, not as a wildcard pattern.
                $groupPrefix = ($drifted.settingKey -replace '/[^/]+$', '') + '/'
                $siblings = @($report.findings | Where-Object {
                        $_.driftStatus -eq 'Aligned' -and $_.settingKey.StartsWith($groupPrefix, [System.StringComparison]::Ordinal)
                    })
                $siblings.Count | Should -Be 2
                ($siblings | Where-Object { $_.settingDefinitionId -eq 'synthetic_example_fw_rule_name' }).left | Should -Be 'beta'
            }
        }

        It 'reports a group added in the tenant as Extra rows only' {
            foreach ($order in @($script:alpha, $script:beta, $script:gamma), @($script:gamma, $script:alpha, $script:beta), @($script:alpha, $script:gamma, $script:beta)) {
                $report = & $script:compareScript -Baseline $script:groupBaseline -LivePolicy @((New-TestGroupPolicy -Group $order))
                $report.summary.drifted | Should -Be 0
                $report.summary.missing | Should -Be 0
                $report.summary.extra | Should -Be 3
                $report.summary.aligned | Should -Be 7
                $extra = @($report.findings | Where-Object { $_.driftStatus -eq 'Extra' })
                ($extra | Where-Object { $_.settingDefinitionId -eq 'synthetic_example_fw_rule_name' }).right | Should -Be 'gamma'
                ($extra | Where-Object { $_.settingDefinitionId -eq 'synthetic_example_fw_rule_action' }).right | Should -Be 'warn'
                ($extra | Where-Object { $_.settingDefinitionId -eq 'synthetic_example_fw_rule_level' }).right | Should -Be 3
            }
        }

        It 'reports a group removed from the tenant as Missing rows only' {
            $report = & $script:compareScript -Baseline $script:groupBaseline -LivePolicy @((New-TestGroupPolicy -Group @($script:beta)))
            $report.summary.drifted | Should -Be 0
            $report.summary.extra | Should -Be 0
            $report.summary.missing | Should -Be 3
            $report.summary.aligned | Should -Be 4
            $missing = @($report.findings | Where-Object { $_.driftStatus -eq 'Missing' })
            ($missing | Where-Object { $_.settingDefinitionId -eq 'synthetic_example_fw_rule_name' }).left | Should -Be 'alpha'
        }

        It 'handles a changed group next to an added group' {
            $changed = $script:beta.Clone()
            $changed.synthetic_example_fw_rule_level = 9
            $report = & $script:compareScript -Baseline $script:groupBaseline -LivePolicy @((New-TestGroupPolicy -Group @($script:gamma, $changed, $script:alpha)))
            $report.summary.drifted | Should -Be 1
            $report.summary.missing | Should -Be 0
            $report.summary.extra | Should -Be 3
            $report.summary.aligned | Should -Be 6
            ($report.findings | Where-Object { $_.driftStatus -eq 'Drifted' }).right | Should -Be 9
            @($report.findings | Where-Object { $_.driftStatus -eq 'Extra' -and $_.right -eq 'gamma' }).Count | Should -Be 1
        }

        It 'pairs equally close groups the same way every time and never reports a changed value Aligned' {
            # Both baseline groups share only the action with both live groups, so the
            # pairing is a best guess. It must be stable, and every name is still a change.
            $baseline = Import-TestPolicy -FileName 'group-ambiguous.json' -Policy (New-TestGroupPolicy -Group @(
                    @{ synthetic_example_fw_rule_name = 'alpha'; synthetic_example_fw_rule_action = 'block' }
                    @{ synthetic_example_fw_rule_name = 'beta'; synthetic_example_fw_rule_action = 'block' }
                ))
            $delta = @{ synthetic_example_fw_rule_name = 'delta'; synthetic_example_fw_rule_action = 'block' }
            $epsilon = @{ synthetic_example_fw_rule_name = 'epsilon'; synthetic_example_fw_rule_action = 'block' }
            $outcomes = foreach ($order in @($delta, $epsilon), @($epsilon, $delta)) {
                $report = & $script:compareScript -Baseline $baseline -LivePolicy @((New-TestGroupPolicy -Group $order))
                $report.summary.drifted | Should -Be 2
                $report.summary.missing | Should -Be 0
                $report.summary.extra | Should -Be 0
                $report.summary.aligned | Should -Be 3
                @($report.findings | Where-Object { $_.settingDefinitionId -eq 'synthetic_example_fw_rule_name' -and $_.driftStatus -eq 'Aligned' }).Count | Should -Be 0
                (@($report.findings | Where-Object { $_.driftStatus -eq 'Drifted' } | ForEach-Object { '{0}>{1}' -f $_.left, $_.right }) | Sort-Object) -join ';'
            }
            $outcomes[1] | Should -Be $outcomes[0]
        }

        It 'does not pair groups that share no child setting' {
            $other = @{ synthetic_example_fw_other_field = 'x' }
            $report = & $script:compareScript -Baseline $script:groupBaseline -LivePolicy @((New-TestGroupPolicy -Group @($script:alpha, $other)))
            $report.summary.drifted | Should -Be 0
            $report.summary.missing | Should -Be 3
            $report.summary.extra | Should -Be 1
        }

        It 'reports an emptied collection as Missing rows for every group' {
            $report = & $script:compareScript -Baseline $script:groupBaseline -LivePolicy @((New-TestGroupPolicy))
            $report.summary.missing | Should -Be 6
            $report.summary.aligned | Should -Be 1
            $report.summary.drifted | Should -Be 0
        }
    }

    Context 'duplicate setting definition ids' {
        It 'is Aligned when two settings with the same definition id swap places' {
            $first = New-TestSimpleInstance -Id 'synthetic_example_repeat' -Value 'one'
            $second = New-TestSimpleInstance -Id 'synthetic_example_repeat' -Value 'two'
            $other = New-TestSimpleInstance -Id 'synthetic_example_single' -Value 3
            $baseline = Import-TestPolicy -FileName 'duplicates.json' -Policy (New-TestCatalogPolicy -Name 'SYNTHETIC Duplicates' -Instance @($first, $other, $second))
            foreach ($order in @($first, $other, $second), @($second, $other, $first), @($second, $first, $other)) {
                $report = & $script:compareScript -Baseline $baseline -LivePolicy @((New-TestCatalogPolicy -Name 'SYNTHETIC Duplicates' -Instance $order))
                $report.summary.drifted | Should -Be 0
                $report.summary.missing | Should -Be 0
                $report.summary.extra | Should -Be 0
                $report.summary.aligned | Should -Be 3
            }
        }

        It 'is Aligned when duplicate children of a choice swap places' {
            $children = @(
                (New-TestSimpleInstance -Id 'synthetic_example_repeat_child' -Value 10)
                (New-TestSimpleInstance -Id 'synthetic_example_repeat_child' -Value 20)
            )
            $policy = New-TestCatalogPolicy -Name 'SYNTHETIC Duplicate Children' -Instance @(
                @{ settingDefinitionId = 'synthetic_example_parent'; choiceSettingValue = @{ value = 'synthetic_example_parent_1'; children = $children } }
            )
            $baseline = Import-TestPolicy -Policy $policy -FileName 'duplicate-children.json'
            $swapped = New-TestCatalogPolicy -Name 'SYNTHETIC Duplicate Children' -Instance @(
                @{ settingDefinitionId = 'synthetic_example_parent'; choiceSettingValue = @{ value = 'synthetic_example_parent_1'; children = @($children[1], $children[0]) } }
            )
            $report = & $script:compareScript -Baseline $baseline -LivePolicy @($swapped)
            $report.summary.identical | Should -BeTrue
            $report.summary.aligned | Should -Be 3
        }

        It 'still reports a changed duplicate as drift' {
            $first = New-TestSimpleInstance -Id 'synthetic_example_repeat' -Value 'one'
            $second = New-TestSimpleInstance -Id 'synthetic_example_repeat' -Value 'two'
            $baseline = Import-TestPolicy -FileName 'duplicates-changed.json' -Policy (New-TestCatalogPolicy -Name 'SYNTHETIC Duplicates' -Instance @($first, $second))
            $changed = New-TestSimpleInstance -Id 'synthetic_example_repeat' -Value 'three'
            $report = & $script:compareScript -Baseline $baseline -LivePolicy @((New-TestCatalogPolicy -Name 'SYNTHETIC Duplicates' -Instance @($changed, $first)))
            $report.summary.identical | Should -BeFalse
            $report.summary.drifted | Should -BeGreaterThan 0
        }
    }
}
