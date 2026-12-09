#Requires -Modules Pester
<#
.SYNOPSIS
    Tests for Intune/Import-IntuneBaselinePackage.ps1 (EPIC-044).
.DESCRIPTION
    Every fixture is synthetic (tests/Fixtures/Intune/*.example): invented setting ids,
    repeating-digit GUIDs, and no benchmark content. The fixtures carry an .example
    extension so nothing mistakes them for a real export; each test copies them into
    TestDrive under the extension the importer reads.
#>

BeforeDiscovery {
    $script:exampleFixtures = @(
        Get-ChildItem -Path (Join-Path -Path $PSScriptRoot -ChildPath '../Fixtures/Intune') -Filter '*.example' |
            ForEach-Object { @{ Name = $_.Name; Path = $_.FullName } }
    )
}

Describe 'Import-IntuneBaselinePackage' {
    BeforeAll {
        $script:importScript = Join-Path -Path $PSScriptRoot -ChildPath '../../src/M365-Assess/Intune/Import-IntuneBaselinePackage.ps1'
        $script:fixtureRoot = Join-Path -Path $PSScriptRoot -ChildPath '../Fixtures/Intune'
        $script:catalogFixture = Join-Path -Path $script:fixtureRoot -ChildPath 'baseline-settings-catalog-synthetic.json.example'
        $script:complianceFixture = Join-Path -Path $script:fixtureRoot -ChildPath 'baseline-compliance-synthetic.json.example'
        $script:gpoFixture = Join-Path -Path $script:fixtureRoot -ChildPath 'baseline-gpreport-synthetic.xml.example'

        function New-TestBaselineFolder {
            param([Parameter(Mandatory)][string]$Name)
            $folder = Join-Path -Path $TestDrive -ChildPath $Name
            $null = New-Item -Path (Join-Path -Path $folder -ChildPath 'policies') -ItemType Directory -Force
            Copy-Item -Path $script:catalogFixture -Destination (Join-Path -Path $folder -ChildPath 'policies/device-lock.json')
            Copy-Item -Path $script:complianceFixture -Destination (Join-Path -Path $folder -ChildPath 'policies/compliance.json')
            Copy-Item -Path $script:gpoFixture -Destination (Join-Path -Path $folder -ChildPath 'gpreport.xml')
            Set-Content -Path (Join-Path -Path $folder -ChildPath 'readme.txt') -Value 'not a policy'
            $folder
        }

        function New-TestZip {
            param(
                [Parameter(Mandatory)][string]$ZipPath,
                [Parameter(Mandatory)][System.Collections.IDictionary]$Entries
            )
            $fileStream = [System.IO.File]::Open($ZipPath, [System.IO.FileMode]::Create)
            try {
                $zip = [System.IO.Compression.ZipArchive]::new($fileStream, [System.IO.Compression.ZipArchiveMode]::Create)
                try {
                    foreach ($entryName in $Entries.Keys) {
                        $entryStream = $zip.CreateEntry([string]$entryName).Open()
                        try {
                            $bytes = [System.Text.Encoding]::UTF8.GetBytes([string]$Entries[$entryName])
                            $entryStream.Write($bytes, 0, $bytes.Length)
                        }
                        finally { $entryStream.Dispose() }
                    }
                }
                finally { $zip.Dispose() }
            }
            finally { $fileStream.Dispose() }
        }

        function Get-TestFolderState {
            param([Parameter(Mandatory)][string]$Folder)
            @(Get-ChildItem -Path $Folder -Recurse -File -Force | Sort-Object -Property FullName | ForEach-Object {
                    '{0}|{1}|{2}' -f $_.FullName, $_.LastWriteTimeUtc.Ticks, (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash
                })
        }

        $script:catalogText = Get-Content -Path $script:catalogFixture -Raw
        $script:complianceText = Get-Content -Path $script:complianceFixture -Raw
        $script:gpoText = Get-Content -Path $script:gpoFixture -Raw
    }

    Context 'folder package' {
        BeforeAll {
            $script:folder = New-TestBaselineFolder -Name 'Synthetic-Kit-v1.2.3'
            $script:stateBefore = Get-TestFolderState -Folder $script:folder
            $script:package = & $script:importScript -Path $script:folder -SourceKind 'cis-intune-build-kit' -Level 'L1'
            $script:stateAfter = Get-TestFolderState -Folder $script:folder
            $script:packageJson = $script:package | ConvertTo-Json -Depth 100
            $script:catalog = $script:package.policies | Where-Object { $_.format -eq 'settingsCatalog' }
            $script:compliance = $script:package.policies | Where-Object { $_.format -eq 'compliancePolicy' }
            $script:gpo = $script:package.policies | Where-Object { $_.format -eq 'gpoReport' }
        }

        It 'returns a package with provenance metadata' {
            $script:package.schemaVersion | Should -Be '1.0.0'
            $script:package.sourceKind | Should -Be 'cis-intune-build-kit'
            $script:package.benchmarkVersion | Should -Be '1.2.3'
            $script:package.level | Should -Be 'L1'
            $script:package.sha256 | Should -Match '^[0-9a-f]{64}$'
            $script:package.importedAt | Should -Match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
            $script:package.sourceType | Should -Be 'folder'
            $script:package.name | Should -Be 'Synthetic-Kit-v1.2.3'
        }

        It 'imports each supported policy format' {
            $script:package.policyCount | Should -Be 3
            @($script:package.policies).Count | Should -Be 3
            $script:catalog.policyType | Should -Be 'configuration'
            $script:compliance.policyType | Should -Be 'compliance'
            $script:gpo.policyType | Should -Be 'configuration'
            $script:catalog.platform | Should -Be 'windows10'
            $script:compliance.platform | Should -Be 'windows10'
        }

        It 'stamps every policy with sourceKind, benchmarkVersion, sha256, and importedAt' {
            foreach ($policy in $script:package.policies) {
                $policy.provenance.sourceKind | Should -Be 'cis-intune-build-kit'
                $policy.provenance.benchmarkVersion | Should -Be '1.2.3'
                $policy.provenance.importedAt | Should -Be $script:package.importedAt
                $sourceFile = Join-Path -Path $script:folder -ChildPath $policy.provenance.sourceFile
                $policy.provenance.sha256 | Should -Be (Get-FileHash -Path $sourceFile -Algorithm SHA256).Hash.ToLowerInvariant()
            }
        }

        It 'ignores files that are not policy exports' {
            $script:package.ignoredFileCount | Should -Be 1
            @($script:package.skipped).Count | Should -Be 0
        }

        It 'leaves the package folder untouched' {
            $script:stateAfter | Should -Be $script:stateBefore
        }

        It 'strips ids, timestamps, scope tags, and OData context from the policy body' {
            $body = $script:catalog.policyJson
            foreach ($removed in 'id', 'createdDateTime', 'lastModifiedDateTime', 'roleScopeTagIds', 'settingCount', 'isAssigned', 'assignments', '@odata.context') {
                $body.Contains($removed) | Should -BeFalse -Because "'$removed' is tenant-specific"
            }
            foreach ($setting in $body['settings']) {
                $setting.Contains('id') | Should -BeFalse
            }
            $body['settings'][0]['@odata.type'] | Should -Be '#microsoft.graph.deviceManagementConfigurationSetting'
            $script:compliance.policyJson.Contains('version') | Should -BeFalse
        }

        It 'strips assignments and records how many were removed' {
            @($script:catalog.assignments).Count | Should -Be 0
            $script:catalog.stripped.assignments | Should -Be 1
            $script:catalog.stripped.scopeTags | Should -Be 2
        }

        It 'leaves no tenant identifier from the source anywhere in the output' {
            foreach ($guid in '11111111-1111', '22222222-2222', '33333333-3333', '44444444-4444', '55555555-5555', '66666666-6666', '77777777-7777', '88888888-8888', '99999999-9999') {
                $script:packageJson | Should -Not -Match $guid
            }
        }

        It 'does not import secret values or tenant-only references, and warns about them' {
            $script:packageJson | Should -Not -Match 'synthetic-encrypted-token-do-not-import'
            $secret = $script:catalog.settings | Where-Object { $_.settingKey -eq 'synthetic_example_shared_secret' }
            $secret.valueType | Should -Be 'secret'
            $reference = $script:catalog.settings | Where-Object { $_.settingKey -eq 'synthetic_example_reusable_group' }
            $reference.valueType | Should -Be 'reference'
            $script:catalog.stripped.secrets | Should -Be 1
            $script:catalog.stripped.tenantReferences | Should -Be 1
            ($script:package.warnings -join ' ') | Should -Match 'secret setting'
            ($script:package.warnings -join ' ') | Should -Match 'exist only in the source tenant'
        }

        It 'resets the compliance notification template and recipients' {
            $action = $script:compliance.policyJson['scheduledActionsForRule'][0]['scheduledActionConfigurations'][0]
            $action['notificationTemplateId'] | Should -Be '00000000-0000-0000-0000-000000000000'
            @($action['notificationMessageCCList']).Count | Should -Be 0
            $action['actionType'] | Should -Be 'block'
        }

        It 'flattens Settings Catalog settings, including children, into keyed leaf settings' {
            $script:catalog.settingCount | Should -Be 9
            @($script:catalog.settings).Count | Should -Be 9
            $choice = $script:catalog.settings | Where-Object { $_.settingKey -eq 'synthetic_example_devicelock_enabled' }
            $choice.valueType | Should -Be 'choice'
            $choice.value | Should -Be 'synthetic_example_devicelock_enabled_1'
            $child = $script:catalog.settings | Where-Object { $_.settingKey -eq 'synthetic_example_devicelock_enabled/synthetic_example_devicelock_minlength' }
            $child.value | Should -Be 14
            $child.settingDefinitionId | Should -Be 'synthetic_example_devicelock_minlength'
            $child.path | Should -Be 'settings[settingDefinitionId=synthetic_example_devicelock_enabled].settingInstance.choiceSettingValue.children[settingDefinitionId=synthetic_example_devicelock_minlength].simpleSettingValue.value'
        }

        It 'sorts collection values and indexes group instances by content' {
            $collection = $script:catalog.settings | Where-Object { $_.settingKey -eq 'synthetic_example_allowed_widgets' }
            $collection.value | Should -Be @('widget-a', 'widget-b')
            $first = $script:catalog.settings | Where-Object { $_.settingKey -eq 'synthetic_example_rules[0]/synthetic_example_rules_action' }
            $second = $script:catalog.settings | Where-Object { $_.settingKey -eq 'synthetic_example_rules[1]/synthetic_example_rules_action' }
            $first.value | Should -Be 'synthetic_example_rules_action_audit'
            $second.value | Should -Be 'synthetic_example_rules_action_block'
        }

        It 'keeps a date-looking string value verbatim' {
            $banner = $script:catalog.settings | Where-Object { $_.settingKey -eq 'synthetic_example_banner_text' }
            $banner.value | Should -BeOfType [string]
            $banner.value | Should -BeExactly '2026-03-03T00:00:00Z synthetic banner'
        }

        It 'reads configured compliance properties and drops unset ones' {
            $keys = @($script:compliance.settings | ForEach-Object { $_.settingKey })
            $keys | Should -Contain 'passwordrequired'
            $keys | Should -Contain 'passwordminimumlength'
            $keys | Should -Contain 'bitlockerenabled'
            $keys | Should -Not -Contain 'osminimumversion'
            $keys | Should -Not -Contain 'scheduledactionsforrule'
        }

        It 'reads the structured settings of a Group Policy report' {
            $script:gpo.name | Should -Be 'SYNTHETIC Example GPO Baseline'
            $script:gpo.settingCount | Should -Be 6
            $byKey = @{}
            foreach ($setting in $script:gpo.settings) { $byKey[$setting.settingKey] = $setting }
            $byKey['gpo/computer/account/syntheticminimumwidgetlength'].value | Should -Be '14'
            $byKey['gpo/computer/registry/software\policies\syntheticexample\widget\syntheticvalue'].value | Should -Be '1'
            $byKey['gpo/computer/audit/{aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa}'].value | Should -Be '3'
            $policy = $byKey['gpo/computer/policy/synthetic components/example/synthetic example policy alpha'].value
            $policy['state'] | Should -Be 'Enabled'
            $policy['option:Synthetic mode'] | Should -Be 'Strict'
            $policy['option:Synthetic limit'] | Should -Be '30'
        }

        It 'keeps no explanatory text, domain, or domain SID from a Group Policy report' {
            $gpoJson = $script:gpo | ConvertTo-Json -Depth 100
            $gpoJson | Should -Not -Match 'must not be imported'
            $gpoJson | Should -Not -Match 'synthetic\.example'
            $gpoJson | Should -Not -Match '1111111111-2222222222'
            $rights = $script:gpo.settings | Where-Object { $_.settingKey -eq 'gpo/computer/userright/sesyntheticexampleright' }
            $rights.value | Should -Be @('S-1-5-21-<domain>-512', 'S-1-5-32-544')
        }

        It 'produces the same hashes for the same content' {
            $again = & $script:importScript -Path $script:folder -SourceKind 'cis-intune-build-kit'
            $again.sha256 | Should -Be $script:package.sha256
            @($again.policies | ForEach-Object { $_.contentHash }) | Should -Be @($script:package.policies | ForEach-Object { $_.contentHash })
        }

        It 'changes the package hash when a policy file changes' {
            $changed = New-TestBaselineFolder -Name 'changed-kit'
            $same = & $script:importScript -Path $changed
            Add-Content -Path (Join-Path -Path $changed -ChildPath 'policies/compliance.json') -Value ' '
            $different = & $script:importScript -Path $changed
            $different.sha256 | Should -Not -Be $same.sha256
        }
    }

    Context 'provenance defaults' {
        It 'records unspecified when no version is given or found in the name' {
            $folder = New-TestBaselineFolder -Name 'no-version-here'
            $result = & $script:importScript -Path $folder
            $result.benchmarkVersion | Should -Be 'unspecified'
            $result.sourceKind | Should -Be 'custom'
            $result.level | Should -BeNullOrEmpty
        }

        It 'reads a release-style version from the package name' {
            $folder = New-TestBaselineFolder -Name 'Synthetic_Kit_V2R3_Example'
            (& $script:importScript -Path $folder).benchmarkVersion | Should -Be 'V2R3'
        }

        It 'prefers an explicit -BenchmarkVersion and -BaselineName' {
            $folder = New-TestBaselineFolder -Name 'Explicit-v9.9'
            $result = & $script:importScript -Path $folder -BenchmarkVersion '4.0.0' -BaselineName 'Synthetic Example Baseline'
            $result.benchmarkVersion | Should -Be '4.0.0'
            $result.name | Should -Be 'Synthetic Example Baseline'
        }

        It 'rejects an unknown -SourceKind' {
            $folder = New-TestBaselineFolder -Name 'bad-kind'
            { & $script:importScript -Path $folder -SourceKind 'made-up' } | Should -Throw
        }
    }

    Context 'zip package' {
        BeforeAll {
            $script:zipFolder = Join-Path -Path $TestDrive -ChildPath 'zips'
            $null = New-Item -Path $script:zipFolder -ItemType Directory -Force
            $script:zipPath = Join-Path -Path $script:zipFolder -ChildPath 'Synthetic-Kit-v2.0.zip'
            $entries = [ordered]@{
                'kit/policies/device-lock.json' = $script:catalogText
                'kit/policies/compliance.json'  = $script:complianceText
                'kit/gpreport.xml'              = $script:gpoText
                'kit/readme.txt'                = 'not a policy'
            }
            New-TestZip -ZipPath $script:zipPath -Entries $entries
            $script:zipPackage = & $script:importScript -Path $script:zipPath -SourceKind 'microsoft-security-baseline'
            $script:zipFolderItemsAfterImport = @(Get-ChildItem -Path $script:zipFolder -Recurse -Force).Count
        }

        It 'imports the policies from a zip' {
            $script:zipPackage.sourceType | Should -Be 'zip'
            $script:zipPackage.policyCount | Should -Be 3
            $script:zipPackage.benchmarkVersion | Should -Be '2.0'
            $script:zipPackage.name | Should -Be 'Synthetic-Kit-v2.0'
            @($script:zipPackage.policies | ForEach-Object { $_.provenance.sourceFile }) | Should -Contain 'kit/policies/device-lock.json'
        }

        It 'uses the SHA-256 of the zip file as the package hash' {
            $script:zipPackage.sha256 | Should -Be (Get-FileHash -Path $script:zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        }

        It 'reads the zip without extracting it' {
            $script:zipFolderItemsAfterImport | Should -Be 1
        }

        It 'normalises a zipped policy the same as the same file in a folder' {
            $folder = New-TestBaselineFolder -Name 'same-content'
            $fromFolder = & $script:importScript -Path $folder
            $zipCatalog = $script:zipPackage.policies | Where-Object { $_.format -eq 'settingsCatalog' }
            $folderCatalog = $fromFolder.policies | Where-Object { $_.format -eq 'settingsCatalog' }
            $zipCatalog.contentHash | Should -Be $folderCatalog.contentHash
        }

        It 'rejects entries whose path leaves the package' {
            $evilZip = Join-Path -Path $script:zipFolder -ChildPath 'traversal.zip'
            $entries = [ordered]@{
                '../evil.json'              = $script:catalogText
                'ok/../../evil2.json'       = $script:catalogText
                '/rooted.json'              = $script:catalogText
                'policies/compliance.json'  = $script:complianceText
            }
            New-TestZip -ZipPath $evilZip -Entries $entries
            $result = & $script:importScript -Path $evilZip -WarningAction SilentlyContinue
            $result.policyCount | Should -Be 1
            $result.policies[0].format | Should -Be 'compliancePolicy'
            @($result.skipped | Where-Object { $_.reason -eq 'unsafe-entry-path' }).Count | Should -Be 3
            Test-Path -Path (Join-Path -Path $TestDrive -ChildPath 'evil.json') | Should -BeFalse
            Test-Path -Path (Join-Path -Path $script:zipFolder -ChildPath 'evil.json') | Should -BeFalse
        }

        It 'skips an entry larger than -MaxFileSizeMB' {
            $bigZip = Join-Path -Path $script:zipFolder -ChildPath 'big.zip'
            $padding = 'x' * (1300 * 1024)
            $big = $script:catalogText -replace 'Synthetic fixture\. Not benchmark content\.', $padding
            $entries = [ordered]@{ 'big.json' = $big; 'compliance.json' = $script:complianceText }
            New-TestZip -ZipPath $bigZip -Entries $entries
            $result = & $script:importScript -Path $bigZip -MaxFileSizeMB 1 -WarningAction SilentlyContinue
            $result.policyCount | Should -Be 1
            @($result.skipped)[0].file | Should -Be 'big.json'
            @($result.skipped)[0].reason | Should -Match '^file-too-large'
        }

        It 'stops when the package has more entries than -MaxFileCount' {
            { & $script:importScript -Path $script:zipPath -MaxFileCount 2 } | Should -Throw -ExpectedMessage '*limit is 2*'
        }

        It 'stops when the content exceeds -MaxTotalSizeMB' {
            $totalZip = Join-Path -Path $script:zipFolder -ChildPath 'total.zip'
            $padding = 'x' * (700 * 1024)
            $big = $script:catalogText -replace 'Synthetic fixture\. Not benchmark content\.', $padding
            $entries = [ordered]@{ 'a.json' = $big; 'b.json' = $big }
            New-TestZip -ZipPath $totalZip -Entries $entries
            { & $script:importScript -Path $totalZip -MaxTotalSizeMB 1 } | Should -Throw -ExpectedMessage '*exceeds 1 MB*'
        }
    }

    Context 'single file and multi-policy files' {
        It 'imports one JSON file given directly' {
            $file = Join-Path -Path $TestDrive -ChildPath 'single-policy.json'
            Copy-Item -Path $script:catalogFixture -Destination $file
            $result = & $script:importScript -Path $file
            $result.sourceType | Should -Be 'file'
            $result.policyCount | Should -Be 1
            @($result.policies).Count | Should -Be 1
            $result.policies[0].provenance.sourceFile | Should -Be 'single-policy.json'
        }

        It 'imports every policy in a Graph list and keeps policy keys unique' {
            $folder = Join-Path -Path $TestDrive -ChildPath 'graph-list'
            $null = New-Item -Path $folder -ItemType Directory -Force
            $list = '{{ "@odata.context": "synthetic", "value": [ {0}, {0}, {1} ] }}' -f $script:catalogText, $script:complianceText
            Set-Content -Path (Join-Path -Path $folder -ChildPath 'export.json') -Value $list
            $result = & $script:importScript -Path $folder
            $result.policyCount | Should -Be 3
            $keys = @($result.policies | ForEach-Object { $_.policyKey })
            @($keys | Select-Object -Unique).Count | Should -Be 3
            $keys | Should -Contain 'synthetic-example-baseline-device-lock'
            $keys | Should -Contain 'synthetic-example-baseline-device-lock-2'
        }

        It 'imports a JSON array of policies' {
            $file = Join-Path -Path $TestDrive -ChildPath 'array.json'
            Set-Content -Path $file -Value ('[ {0} ]' -f $script:complianceText)
            $result = & $script:importScript -Path $file
            $result.policyCount | Should -Be 1
        }

        It 'reads an endpoint security intent export' {
            $file = Join-Path -Path $TestDrive -ChildPath 'intent.json'
            $intent = @{
                displayName   = 'SYNTHETIC Example Intent'
                templateId    = '11111111-1111-1111-1111-111111111111'
                id            = '22222222-2222-2222-2222-222222222222'
                settingsDelta = @(
                    @{ id = '33333333-3333-3333-3333-333333333333'; definitionId = 'synthetic--exampleIntent_widgetEnabled'; valueJson = 'true' }
                    @{ id = '44444444-4444-4444-4444-444444444444'; definitionId = 'synthetic--exampleIntent_widgetLimit'; value = 5 }
                )
            }
            Set-Content -Path $file -Value ($intent | ConvertTo-Json -Depth 10)
            $result = & $script:importScript -Path $file
            $policy = $result.policies[0]
            $policy.format | Should -Be 'endpointSecurityIntent'
            $policy.settingCount | Should -Be 2
            ($policy.settings | Where-Object { $_.settingKey -eq 'synthetic--exampleintent_widgetenabled' }).value | Should -BeTrue
            ($policy.settings | Where-Object { $_.settingKey -eq 'synthetic--exampleintent_widgetlimit' }).value | Should -Be 5
            # templateId is a global template reference, not a tenant identifier.
            $policy.policyJson['templateId'] | Should -Be '11111111-1111-1111-1111-111111111111'
            $policy.policyJson.Contains('id') | Should -BeFalse
        }
    }

    Context 'validation' {
        BeforeAll {
            function New-TestValidationFolder {
                param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][hashtable]$Files)
                $folder = Join-Path -Path $TestDrive -ChildPath $Name
                $null = New-Item -Path $folder -ItemType Directory -Force
                foreach ($fileName in $Files.Keys) {
                    Set-Content -Path (Join-Path -Path $folder -ChildPath $fileName) -Value $Files[$fileName]
                }
                $folder
            }
        }

        It 'skips a file that is not valid JSON and still imports the rest' {
            $folder = New-TestValidationFolder -Name 'bad-json' -Files @{ 'broken.json' = '{ "name": '; 'good.json' = $script:complianceText }
            $result = & $script:importScript -Path $folder -WarningAction SilentlyContinue
            $result.policyCount | Should -Be 1
            @($result.skipped).Count | Should -Be 1
            $result.skipped[0].file | Should -Be 'broken.json'
            $result.skipped[0].reason | Should -Match '^invalid-json'
        }

        It 'warns about each skipped file' {
            $folder = New-TestValidationFolder -Name 'warns' -Files @{ 'broken.json' = 'nope'; 'good.json' = $script:complianceText }
            $warnings = @()
            $null = & $script:importScript -Path $folder -WarningVariable warnings -WarningAction SilentlyContinue
            ($warnings -join ' ') | Should -Match "Skipped 'broken.json'"
        }

        It 'skips JSON that is not a policy export' {
            $folder = New-TestValidationFolder -Name 'not-policy' -Files @{ 'manifest.json' = '{ "kit": "synthetic", "files": 2 }'; 'good.json' = $script:complianceText }
            $result = & $script:importScript -Path $folder -WarningAction SilentlyContinue
            $result.skipped[0].reason | Should -Match '^invalid-policy: Not a recognised Intune policy export'
        }

        It 'rejects a Settings Catalog setting without a settingDefinitionId' {
            $broken = $script:catalogText -replace '"settingDefinitionId": "synthetic_example_banner_text",', ''
            $folder = New-TestValidationFolder -Name 'no-definition' -Files @{ 'broken.json' = $broken; 'good.json' = $script:complianceText }
            $result = & $script:importScript -Path $folder -WarningAction SilentlyContinue
            $result.policyCount | Should -Be 1
            $result.skipped[0].reason | Should -Match 'settingDefinitionId'
        }

        It 'rejects a Settings Catalog setting without a recognised value' {
            $broken = $script:catalogText -replace '"simpleSettingValue": \{\s*"@odata.type": "#microsoft.graph.deviceManagementConfigurationStringSettingValue",\s*"value": "2026-03-03T00:00:00Z synthetic banner"\s*\}', '"unexpectedValue": {}'
            $broken | Should -Match 'unexpectedValue'
            $folder = New-TestValidationFolder -Name 'no-value' -Files @{ 'broken.json' = $broken; 'good.json' = $script:complianceText }
            $result = & $script:importScript -Path $folder -WarningAction SilentlyContinue
            $result.skipped[0].reason | Should -Match 'no recognised setting value'
        }

        It 'rejects XML that declares a DTD' {
            $xxe = '<?xml version="1.0"?><!DOCTYPE GPO [<!ENTITY synthetic SYSTEM "file:///synthetic-example">]><GPO><Name>&synthetic;</Name></GPO>'
            $folder = New-TestValidationFolder -Name 'xxe' -Files @{ 'gpreport.xml' = $xxe; 'good.json' = $script:complianceText }
            $result = & $script:importScript -Path $folder -WarningAction SilentlyContinue
            $result.policyCount | Should -Be 1
            $result.skipped[0].reason | Should -Match '^invalid-xml'
        }

        It 'skips XML that is not a Group Policy report' {
            $folder = New-TestValidationFolder -Name 'other-xml' -Files @{ 'other.xml' = '<Synthetic><Item>1</Item></Synthetic>'; 'good.json' = $script:complianceText }
            $result = & $script:importScript -Path $folder -WarningAction SilentlyContinue
            $result.skipped[0].reason | Should -Be 'unsupported-xml-root: Synthetic'
        }

        It 'fails under -Strict when any file is skipped' {
            $folder = New-TestValidationFolder -Name 'strict' -Files @{ 'broken.json' = 'nope'; 'good.json' = $script:complianceText }
            { & $script:importScript -Path $folder -Strict } | Should -Throw -ExpectedMessage '*-Strict*broken.json*'
        }

        It 'fails when the package holds no importable policy' {
            $folder = New-TestValidationFolder -Name 'empty' -Files @{ 'notes.txt' = 'nothing here'; 'manifest.json' = '{}' }
            { & $script:importScript -Path $folder } | Should -Throw -ExpectedMessage '*No importable Intune baseline policies*'
        }

        It 'fails when the path does not exist' {
            { & $script:importScript -Path (Join-Path -Path $TestDrive -ChildPath 'missing-package') } | Should -Throw -ExpectedMessage '*not found*'
        }

        It 'fails for a file type it does not read' {
            $file = Join-Path -Path $TestDrive -ChildPath 'package.7z'
            Set-Content -Path $file -Value 'synthetic'
            { & $script:importScript -Path $file } | Should -Throw -ExpectedMessage '*Unsupported baseline package*'
        }
    }

    Context 'output file' {
        It 'writes the normalised package as JSON that reads back' {
            $folder = New-TestBaselineFolder -Name 'to-file'
            $outFile = Join-Path -Path $TestDrive -ChildPath 'baseline-out.json'
            $message = & $script:importScript -Path $folder -OutputPath $outFile
            $message | Should -Match 'Imported 3 baseline policies'
            $saved = Get-Content -Path $outFile -Raw | ConvertFrom-Json
            $saved.policyCount | Should -Be 3
            @($saved.policies).Count | Should -Be 3
            $saved.policies[0].provenance.sha256 | Should -Match '^[0-9a-f]{64}$'
        }
    }

    Context 'guardrails' {
        It 'makes no Graph or network calls' {
            $sources = 'Import-IntuneBaselinePackage.ps1', 'Compare-IntuneBaselineDrift.ps1', 'IntuneBaselineHelper.ps1' | ForEach-Object {
                Join-Path -Path $PSScriptRoot -ChildPath "../../src/M365-Assess/Intune/$_"
            }
            foreach ($source in $sources) {
                $tokens = $null
                $ast = [System.Management.Automation.Language.Parser]::ParseFile($source, [ref]$tokens, [ref]$null)
                $commands = @($ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.CommandAst] }, $true) |
                        ForEach-Object { $_.GetCommandName() })
                $commands | Should -Not -Contain 'Invoke-MgGraphRequest'
                $commands | Should -Not -Contain 'Invoke-RestMethod'
                $commands | Should -Not -Contain 'Invoke-WebRequest'
                @($commands | Where-Object { $_ -like '*-Mg*' }).Count | Should -Be 0
            }
        }

        It '<Name> is marked synthetic and carries no benchmark publisher text' -ForEach $script:exampleFixtures {
            $content = Get-Content -Path $Path -Raw
            $content | Should -Match '(?i)synthetic'
            $content | Should -Not -Match 'Center for Internet Security'
            $content | Should -Not -Match '(?i)\bCIS\b'
            $content | Should -Not -Match '(?i)\b(DISA|STIG)\b'
        }
    }
}
