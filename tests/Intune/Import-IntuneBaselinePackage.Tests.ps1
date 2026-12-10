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
                            $content = $Entries[$entryName]
                            [byte[]]$bytes = [byte[]]::new(0)
                            if ($content -is [byte[]]) { $bytes = $content }
                            else { $bytes = [System.Text.Encoding]::UTF8.GetBytes([string]$content) }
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

        It 'sorts collection values and keys group instances by their content' {
            $collection = $script:catalog.settings | Where-Object { $_.settingKey -eq 'synthetic_example_allowed_widgets' }
            $collection.value | Should -Be @('widget-a', 'widget-b')
            $actions = @($script:catalog.settings | Where-Object { $_.settingDefinitionId -eq 'synthetic_example_rules_action' })
            $actions.Count | Should -Be 2
            foreach ($action in $actions) {
                $action.settingKey | Should -Match '^synthetic_example_rules\[g:[0-9a-f]{12}\]/synthetic_example_rules_action$'
            }
            $actions[0].settingKey | Should -Not -Be $actions[1].settingKey
            # The path still points at the instance's position in the source file.
            ($actions | Where-Object { $_.value -eq 'synthetic_example_rules_action_block' }).path | Should -Match 'groupSettingCollectionValue\[0\]\.children'
            ($actions | Where-Object { $_.value -eq 'synthetic_example_rules_action_audit' }).path | Should -Match 'groupSettingCollectionValue\[1\]\.children'
            $container = $script:catalog.settings | Where-Object { $_.settingKey -eq 'synthetic_example_rules' }
            $container.valueType | Should -Be 'groupCollection'
        }

        It 'keys a group instance the same wherever it sits in the collection' {
            $reordered = Join-Path -Path $TestDrive -ChildPath 'group-order.json'
            $policy = $script:catalogText | ConvertFrom-Json -AsHashtable
            $rules = $policy.settings | Where-Object { $_.settingInstance.settingDefinitionId -eq 'synthetic_example_rules' }
            [array]::Reverse($rules.settingInstance.groupSettingCollectionValue)
            Set-Content -Path $reordered -Value ($policy | ConvertTo-Json -Depth 30)
            $again = & $script:importScript -Path $reordered
            $keysBefore = @($script:catalog.settings | ForEach-Object { $_.settingKey }) | Sort-Object
            $keysAfter = @($again.policies[0].settings | ForEach-Object { $_.settingKey }) | Sort-Object
            $keysAfter | Should -Be $keysBefore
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

        It 'rejects an archive larger than -MaxArchiveSizeMB before opening it' {
            $largeZip = Join-Path -Path $script:zipFolder -ChildPath 'large.zip'
            # Random bytes do not compress, so the archive itself is over 1 MB.
            $noise = [byte[]]::new(1536KB)
            [System.Random]::new(7).NextBytes($noise)
            New-TestZip -ZipPath $largeZip -Entries ([ordered]@{ 'noise.bin' = $noise; 'compliance.json' = $script:complianceText })
            (Get-Item -Path $largeZip).Length | Should -BeGreaterThan 1MB
            { & $script:importScript -Path $largeZip -MaxArchiveSizeMB 1 } | Should -Throw -ExpectedMessage '*limit is 1 MB (-MaxArchiveSizeMB)*'
            (& $script:importScript -Path $largeZip).policyCount | Should -Be 1
        }

        It 'gives a clear error for a .zip file that is not a zip archive' {
            $fake = Join-Path -Path $script:zipFolder -ChildPath 'not-a-zip.zip'
            Set-Content -Path $fake -Value 'synthetic text, not an archive'
            { & $script:importScript -Path $fake } | Should -Throw -ExpectedMessage "*'not-a-zip.zip' is not a readable zip archive*"
        }

        It 'reads zip entries in ordinal path order' {
            $orderZip = Join-Path -Path $script:zipFolder -ChildPath 'order.zip'
            $second = $script:complianceText.Replace('SYNTHETIC Example Baseline - Compliance', 'SYNTHETIC Second')
            New-TestZip -ZipPath $orderZip -Entries ([ordered]@{ 'z.json' = $script:complianceText; 'aa.json' = $second; 'B.json' = $script:catalogText })
            $result = & $script:importScript -Path $orderZip
            @($result.policies | ForEach-Object { $_.provenance.sourceFile }) | Should -Be @('B.json', 'aa.json', 'z.json')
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

        It 'rejects XML nested deeper than the limit as invalid-xml' {
            # 300 levels is far past the limit of 64 and far short of what could exhaust the stack.
            $deep = '<GPO><Name>' + ('<a>' * 300) + 'SYNTHETIC deep' + ('</a>' * 300) + '</Name></GPO>'
            $folder = New-TestValidationFolder -Name 'deep-xml' -Files @{ 'gpreport.xml' = $deep; 'good.json' = $script:complianceText }
            $result = & $script:importScript -Path $folder -WarningAction SilentlyContinue
            $result.policyCount | Should -Be 1
            $result.policies[0].format | Should -Be 'compliancePolicy'
            @($result.skipped).Count | Should -Be 1
            $result.skipped[0].file | Should -Be 'gpreport.xml'
            $result.skipped[0].reason | Should -Match '^invalid-xml: .*nested deeper than 64 levels'
        }

        It 'accepts XML at the nesting limit and rejects it one level deeper' {
            # GPO is depth 0, Name 1, the innermost <a> 1 + n, and its text 2 + n.
            $atLimit = '<GPO><Name>' + ('<a>' * 62) + 'SYNTHETIC at limit' + ('</a>' * 62) + '</Name></GPO>'
            $overLimit = '<GPO><Name>' + ('<a>' * 63) + 'SYNTHETIC over limit' + ('</a>' * 63) + '</Name></GPO>'
            $folder = New-TestValidationFolder -Name 'limit-xml' -Files @{ 'at.xml' = $atLimit; 'over.xml' = $overLimit }
            $result = & $script:importScript -Path $folder -WarningAction SilentlyContinue
            $result.policyCount | Should -Be 1
            $result.policies[0].name | Should -Be 'SYNTHETIC at limit'
            $result.skipped[0].file | Should -Be 'over.xml'
            $result.skipped[0].reason | Should -Match '^invalid-xml: .*nested deeper'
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

    Context 'device configuration profile carrying tenant data' {
        BeforeAll {
            # A custom profile as Graph returns it when the caller expands its status and
            # assignment navigation properties. Every id, name, and address is invented.
            $customProfile = [ordered]@{
                '@odata.context'                    = 'https://synthetic.example/beta/$metadata#deviceManagement/deviceConfigurations/$entity'
                '@odata.type'                       = '#microsoft.graph.windows10CustomConfiguration'
                id                                  = '11111111-1111-1111-1111-111111111111'
                displayName                         = 'SYNTHETIC Example Custom Profile'
                description                         = 'Synthetic fixture. Not benchmark content.'
                version                             = 3
                omaSettings                         = @(
                    [ordered]@{
                        '@odata.type'          = '#microsoft.graph.omaSettingString'
                        displayName            = 'SYNTHETIC secret widget'
                        omaUri                 = './Vendor/MSFT/Synthetic/SecretWidget'
                        isEncrypted            = $true
                        secretReferenceValueId = '22222222-2222-2222-2222-222222222222_11111111-1111-1111-1111-111111111111_33333333-3333-3333-3333-333333333333'
                        value                  = 'synthetic-encrypted-oma-value'
                    }
                    [ordered]@{
                        '@odata.type'          = '#microsoft.graph.omaSettingInteger'
                        displayName            = 'SYNTHETIC plain widget'
                        omaUri                 = './Vendor/MSFT/Synthetic/PlainWidget'
                        isEncrypted            = $false
                        secretReferenceValueId = $null
                        value                  = 7
                    }
                )
                'omaSettings@odata.count'           = 2
                'deviceStatuses@odata.context'      = 'https://synthetic.example/beta/$metadata#deviceStatuses'
                deviceStatuses                      = @(
                    [ordered]@{
                        id                = '44444444-4444-4444-4444-444444444444'
                        deviceDisplayName = 'SYNTH-DEVICE-01'
                        userName          = 'Synthetic User'
                        userPrincipalName = 'synthetic.user@example.com'
                        status            = 'compliant'
                    }
                )
                'userStatuses@odata.nextLink'       = 'https://synthetic.example/beta/synthetic-next-page'
                userStatuses                        = @(
                    [ordered]@{ id = '55555555-5555-5555-5555-555555555555'; userDisplayName = 'Synthetic User'; userPrincipalName = 'synthetic.user@example.com'; devicesCount = 1 }
                )
                deviceStatusOverview                = [ordered]@{ id = '66666666-6666-6666-6666-666666666666'; pendingCount = 0; successCount = 1 }
                userStatusOverview                  = [ordered]@{ id = '77777777-7777-7777-7777-777777777777'; pendingCount = 0; successCount = 1 }
                deviceSettingStateSummaries         = @(
                    [ordered]@{ id = '88888888-8888-8888-8888-888888888888'; settingName = 'SYNTH-DEVICE-01 widget'; compliantDeviceCount = 1 }
                )
                'assignments@odata.navigationLink'  = 'https://synthetic.example/beta/synthetic-assignments'
                'assignments@odata.associationLink' = 'https://synthetic.example/beta/synthetic-assignments/$ref'
                assignments                         = @(
                    [ordered]@{ id = '99999999-9999-9999-9999-999999999999'; target = [ordered]@{ '@odata.type' = '#microsoft.graph.groupAssignmentTarget'; groupId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' } }
                )
                groupAssignments                    = @(
                    [ordered]@{ id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'; targetGroupId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' }
                )
            }
            $script:profileFile = Join-Path -Path $TestDrive -ChildPath 'custom-profile.json'
            Set-Content -Path $script:profileFile -Value ($customProfile | ConvertTo-Json -Depth 20)
            $script:profilePackage = & $script:importScript -Path $script:profileFile
            $script:profilePolicy = $script:profilePackage.policies[0]
            $script:profileJson = $script:profilePackage | ConvertTo-Json -Depth 100
        }

        It 'imports the profile as a device configuration policy' {
            $script:profilePackage.policyCount | Should -Be 1
            $script:profilePolicy.format | Should -Be 'deviceConfiguration'
            $script:profilePolicy.name | Should -Be 'SYNTHETIC Example Custom Profile'
        }

        It 'drops an encrypted OMA value and its secret reference, and keeps plain values' {
            $settings = $script:profilePolicy.policyJson['omaSettings']
            $settings.Count | Should -Be 2
            $settings[0]['displayName'] | Should -Be 'SYNTHETIC secret widget'
            $settings[0].Contains('value') | Should -BeFalse
            $settings[0].Contains('secretReferenceValueId') | Should -BeFalse
            $settings[1].Contains('secretReferenceValueId') | Should -BeFalse
            $settings[1]['value'] | Should -Be 7
            $script:profileJson | Should -Not -Match 'synthetic-encrypted-oma-value'
            $script:profileJson | Should -Not -Match 'secretReferenceValueId'
            $script:profileJson | Should -Not -Match '22222222-2222'
            $script:profilePolicy.stripped.encryptedValues | Should -Be 1
        }

        It 'warns about the encrypted setting by name' {
            ($script:profilePackage.warnings -join ' ') | Should -Match "encrypted setting 'SYNTHETIC secret widget' was imported without its value"
            ($script:profilePackage.warnings -join ' ') | Should -Not -Match 'SYNTHETIC plain widget'
        }

        It 'drops expanded status and assignment properties' {
            foreach ($name in 'deviceStatuses', 'userStatuses', 'deviceStatusOverview', 'userStatusOverview', 'deviceSettingStateSummaries', 'assignments', 'groupAssignments') {
                $script:profilePolicy.policyJson.Contains($name) | Should -BeFalse -Because "'$name' is per-tenant state"
            }
            foreach ($name in 'deviceStatuses', 'userStatuses', 'deviceStatusOverview', 'userStatusOverview', 'deviceSettingStateSummaries', 'groupAssignments') {
                $script:profileJson | Should -Not -Match $name
                @($script:profilePolicy.settings | Where-Object { $_.settingKey -eq $name.ToLowerInvariant() }).Count | Should -Be 0
            }
            $script:profilePolicy.stripped.tenantState | Should -Be 6
            $script:profilePolicy.stripped.assignments | Should -Be 1
            ($script:profilePackage.warnings -join ' ') | Should -Match 'carried 6 expanded status or assignment'
        }

        It 'drops every OData annotation except @odata.type' {
            $script:profileJson | Should -Not -Match '@odata\.(context|navigationLink|associationLink|nextLink|count)'
            $script:profileJson | Should -Not -Match 'synthetic\.example'
            $script:profilePolicy.policyJson['@odata.type'] | Should -Be '#microsoft.graph.windows10CustomConfiguration'
        }

        It 'leaves no user, device, or tenant identifier in the output' {
            $script:profileJson | Should -Not -Match 'example\.com'
            $script:profileJson | Should -Not -Match 'Synthetic User'
            $script:profileJson | Should -Not -Match 'SYNTH-DEVICE'
            foreach ($guid in '11111111-1111', '33333333-3333', '44444444-4444', '55555555-5555', '66666666-6666', '77777777-7777', '88888888-8888', '99999999-9999', 'aaaaaaaa-aaaa', 'bbbbbbbb-bbbb') {
                $script:profileJson | Should -Not -Match $guid
            }
        }

        It 'writes none of it to the -OutputPath file either' {
            $outFile = Join-Path -Path $TestDrive -ChildPath 'custom-profile-out.json'
            $null = & $script:importScript -Path $script:profileFile -OutputPath $outFile
            $saved = Get-Content -Path $outFile -Raw
            foreach ($pattern in 'example\.com', 'SYNTH-DEVICE', 'synthetic-encrypted-oma-value', 'secretReferenceValueId', 'deviceStatuses', '@odata\.(context|navigationLink|associationLink|nextLink|count)') {
                $saved | Should -Not -Match $pattern
            }
        }
    }

    Context 'links and cloud-synced files' {
        BeforeAll {
            . (Join-Path -Path $PSScriptRoot -ChildPath '../../src/M365-Assess/Intune/IntuneBaselineHelper.ps1')

            function New-TestFileInfo {
                param(
                    [Parameter(Mandatory)][System.IO.FileAttributes]$Attributes,
                    [Parameter()][object]$LinkType = $null,
                    [Parameter()][object]$LinkTarget = $null
                )
                [PSCustomObject]@{ Attributes = $Attributes; LinkType = $LinkType; LinkTarget = $LinkTarget }
            }
        }

        It 'does not treat a cloud-synced file as a link' {
            # What OneDrive sets on a synced file: the reparse attribute, with no link target.
            $synced = New-TestFileInfo -Attributes ([System.IO.FileAttributes]'Archive, ReparsePoint')
            Test-IntuneBaselineLinkFile -File $synced | Should -BeFalse
            $placeholder = New-TestFileInfo -Attributes ([System.IO.FileAttributes]'Archive, ReparsePoint, SparseFile, Offline')
            Test-IntuneBaselineLinkFile -File $placeholder | Should -BeFalse
        }

        It 'treats a <LinkType> as a link' -ForEach @(
            @{ LinkType = 'SymbolicLink' }
            @{ LinkType = 'Junction' }
        ) {
            $link = New-TestFileInfo -Attributes ([System.IO.FileAttributes]'Archive, ReparsePoint') -LinkType $LinkType
            Test-IntuneBaselineLinkFile -File $link | Should -BeTrue
        }

        It 'treats a reparse point with a link target as a link' {
            $link = New-TestFileInfo -Attributes ([System.IO.FileAttributes]'Archive, ReparsePoint') -LinkTarget 'C:\synthetic\elsewhere.json'
            Test-IntuneBaselineLinkFile -File $link | Should -BeTrue
        }

        It 'does not treat a plain file or a hard link as a link' {
            Test-IntuneBaselineLinkFile -File (New-TestFileInfo -Attributes ([System.IO.FileAttributes]'Archive')) | Should -BeFalse
            Test-IntuneBaselineLinkFile -File (New-TestFileInfo -Attributes ([System.IO.FileAttributes]'Archive') -LinkType 'HardLink') | Should -BeFalse
            Test-IntuneBaselineLinkFile -File (New-TestFileInfo -Attributes ([System.IO.FileAttributes]'Archive, ReparsePoint') -LinkType 'HardLink') | Should -BeFalse
        }

        It 'reads a real file as not a link' {
            $file = Join-Path -Path $TestDrive -ChildPath 'plain-file.json'
            Set-Content -Path $file -Value $script:complianceText
            Test-IntuneBaselineLinkFile -File (Get-Item -LiteralPath $file) | Should -BeFalse
        }

        It 'imports a file that carries the reparse attribute but is not a link' {
            $folder = Join-Path -Path $TestDrive -ChildPath 'cloud-synced-kit'
            $null = New-Item -Path $folder -ItemType Directory -Force
            Set-Content -Path (Join-Path -Path $folder -ChildPath 'compliance.json') -Value $script:complianceText
            # The folder listing the importer sees, with the attribute a sync client adds.
            # The cmdlet is looked up directly: calling it by name, even module-qualified,
            # would hit the mock again.
            Mock -CommandName Get-ChildItem -MockWith {
                $realCommand = $ExecutionContext.InvokeCommand.GetCmdlet('Get-ChildItem')
                & $realCommand @PesterBoundParameters | ForEach-Object {
                    $flags = $_.Attributes -bor [System.IO.FileAttributes]::ReparsePoint
                    Add-Member -InputObject $_ -MemberType NoteProperty -Name 'Attributes' -Value $flags -Force -PassThru
                }
            }
            $result = & $script:importScript -Path $folder
            Should -Invoke -CommandName Get-ChildItem -Times 1
            $result.policyCount | Should -Be 1
            @($result.skipped).Count | Should -Be 0
        }

        It 'does not follow a symbolic link to a file outside the package' {
            $outside = Join-Path -Path $TestDrive -ChildPath 'outside-the-package.json'
            Set-Content -Path $outside -Value $script:complianceText
            $folder = Join-Path -Path $TestDrive -ChildPath 'linked-kit'
            $null = New-Item -Path $folder -ItemType Directory -Force
            Set-Content -Path (Join-Path -Path $folder -ChildPath 'real.json') -Value $script:catalogText
            try {
                $null = New-Item -ItemType SymbolicLink -Path (Join-Path -Path $folder -ChildPath 'linked.json') -Target $outside -ErrorAction Stop
            }
            catch {
                Set-ItResult -Skipped -Because 'this account cannot create symbolic links'
                return
            }
            $result = & $script:importScript -Path $folder -WarningAction SilentlyContinue
            $result.policyCount | Should -Be 1
            $result.policies[0].format | Should -Be 'settingsCatalog'
            @($result.skipped).Count | Should -Be 1
            $result.skipped[0].file | Should -Be 'linked.json'
            $result.skipped[0].reason | Should -Be 'link-not-followed'
        }
    }

    Context 'Group Policy content the importer does not read' {
        BeforeAll {
            # A made-up extension type and a made-up option element, next to one policy the
            # importer does read.
            $partialReport = @(
                '<?xml version="1.0" encoding="utf-8"?>'
                '<GPO xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://synthetic.example/GroupPolicy/Settings">'
                '  <Name>SYNTHETIC Partial GPO</Name>'
                '  <Computer>'
                '    <ExtensionData>'
                '      <Extension xmlns:q9="http://synthetic.example/GroupPolicy/Settings/Widget" xsi:type="q9:SyntheticWidgetSettings">'
                '        <q9:WidgetRule><q9:Name>Synthetic rule one</q9:Name></q9:WidgetRule>'
                '        <q9:WidgetRule><q9:Name>Synthetic rule two</q9:Name></q9:WidgetRule>'
                '        <q9:Blocked>false</q9:Blocked>'
                '      </Extension>'
                '      <Name>Synthetic Widgets</Name>'
                '    </ExtensionData>'
                '    <ExtensionData>'
                '      <Extension xmlns:q2="http://synthetic.example/GroupPolicy/Settings/Registry" xsi:type="q2:RegistrySettings">'
                '        <q2:Policy>'
                '          <q2:Name>Synthetic example policy beta</q2:Name>'
                '          <q2:State>Enabled</q2:State>'
                '          <q2:Category>Synthetic Components/Example</q2:Category>'
                '          <q2:SyntheticPicker><q2:Name>Synthetic picker</q2:Name></q2:SyntheticPicker>'
                '        </q2:Policy>'
                '      </Extension>'
                '      <Name>Registry</Name>'
                '    </ExtensionData>'
                '  </Computer>'
                '</GPO>'
            ) -join "`n"
            $script:partialFile = Join-Path -Path $TestDrive -ChildPath 'partial-gpreport.xml'
            Set-Content -Path $script:partialFile -Value $partialReport
            $script:partialPackage = & $script:importScript -Path $script:partialFile
            $script:partialPolicy = $script:partialPackage.policies[0]
        }

        It 'still imports the settings it can read' {
            $script:partialPackage.policyCount | Should -Be 1
            $script:partialPolicy.settingCount | Should -Be 1
            $script:partialPolicy.settings[0].settingKey | Should -Be 'gpo/computer/policy/synthetic components/example/synthetic example policy beta'
        }

        It 'marks the policy and the package as a partial import' {
            $script:partialPackage.partialImport | Should -BeTrue
            $script:partialPolicy.provenance.partialImport | Should -BeTrue
        }

        It 'records each unsupported extension with the number of items dropped' {
            $unsupported = @($script:partialPolicy.provenance.unsupportedContent)
            $unsupported.Count | Should -Be 2
            $widget = $unsupported | Where-Object { $_.extension -eq 'SyntheticWidgetSettings' }
            $widget.scope | Should -Be 'Computer'
            $widget.count | Should -Be 2
            @($widget.elements) | Should -Be @('WidgetRule')
            $registry = $unsupported | Where-Object { $_.extension -eq 'RegistrySettings' }
            $registry.count | Should -Be 1
            @($registry.elements) | Should -Be @('Policy/SyntheticPicker')
        }

        It 'warns with the extension name and the count' {
            $text = $script:partialPackage.warnings -join ' '
            $text | Should -Match "Group Policy extension 'SyntheticWidgetSettings' \(Computer\) holds 2 item\(s\) this importer does not read \(WidgetRule\)"
            $text | Should -Match "Group Policy extension 'RegistrySettings' \(Computer\) holds 1 item\(s\) this importer does not read \(Policy/SyntheticPicker\)"
        }

        It 'keeps the partial-import record in the -OutputPath file' {
            $outFile = Join-Path -Path $TestDrive -ChildPath 'partial-out.json'
            $null = & $script:importScript -Path $script:partialFile -OutputPath $outFile
            $saved = Get-Content -Path $outFile -Raw | ConvertFrom-Json
            $saved.partialImport | Should -BeTrue
            $saved.policies[0].provenance.partialImport | Should -BeTrue
            @($saved.policies[0].provenance.unsupportedContent).Count | Should -Be 2
        }

        It 'does not flag a report it reads in full' {
            $file = Join-Path -Path $TestDrive -ChildPath 'full-gpreport.xml'
            Copy-Item -Path $script:gpoFixture -Destination $file
            $result = & $script:importScript -Path $file
            $result.partialImport | Should -BeFalse
            $result.policies[0].provenance.partialImport | Should -BeFalse
            @($result.policies[0].provenance.unsupportedContent).Count | Should -Be 0
            @($result.warnings).Count | Should -Be 0
        }

        It 'does not flag a JSON policy' {
            $file = Join-Path -Path $TestDrive -ChildPath 'full-compliance.json'
            Copy-Item -Path $script:complianceFixture -Destination $file
            $result = & $script:importScript -Path $file
            $result.partialImport | Should -BeFalse
            $result.policies[0].provenance.partialImport | Should -BeFalse
        }
    }

    Context 'culture and ordering' {
        BeforeAll {
            function Invoke-TestUnderCulture {
                param(
                    [Parameter(Mandatory)][string]$Culture,
                    [Parameter(Mandatory)][scriptblock]$Script
                )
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

        It 'hashes a folder and orders its policies the same under any culture' {
            # Danish sorts "aa" after "z"; ordinal order does not.
            $folder = Join-Path -Path $TestDrive -ChildPath 'culture-kit'
            $null = New-Item -Path $folder -ItemType Directory -Force
            Set-Content -Path (Join-Path -Path $folder -ChildPath 'aa.json') -Value $script:complianceText
            Set-Content -Path (Join-Path -Path $folder -ChildPath 'z.json') -Value $script:catalogText
            $english = Invoke-TestUnderCulture -Culture 'en-US' -Script { & $script:importScript -Path $folder }
            $danish = Invoke-TestUnderCulture -Culture 'da-DK' -Script { & $script:importScript -Path $folder }
            @($english.policies | ForEach-Object { $_.provenance.sourceFile }) | Should -Be @('aa.json', 'z.json')
            @($danish.policies | ForEach-Object { $_.provenance.sourceFile }) | Should -Be @('aa.json', 'z.json')
            $danish.sha256 | Should -Be $english.sha256
        }

        It 'orders folder files by ordinal path, not by case-insensitive name' {
            $folder = Join-Path -Path $TestDrive -ChildPath 'ordinal-kit'
            $null = New-Item -Path $folder -ItemType Directory -Force
            Set-Content -Path (Join-Path -Path $folder -ChildPath 'a.json') -Value $script:complianceText
            Set-Content -Path (Join-Path -Path $folder -ChildPath 'B.json') -Value $script:catalogText
            $result = & $script:importScript -Path $folder
            @($result.policies | ForEach-Object { $_.provenance.sourceFile }) | Should -Be @('B.json', 'a.json')
        }

        It 'sorts collection values the same under any culture' {
            $policy = [ordered]@{
                name         = 'SYNTHETIC Culture Collection'
                platforms    = 'windows10'
                technologies = 'mdm'
                settings     = @(
                    @{
                        settingInstance = @{
                            settingDefinitionId          = 'synthetic_example_culture_list'
                            simpleSettingCollectionValue = @(@{ value = 'z' }, @{ value = 'aa' }, @{ value = 'B' })
                        }
                    }
                )
            }
            $file = Join-Path -Path $TestDrive -ChildPath 'culture-collection.json'
            Set-Content -Path $file -Value ($policy | ConvertTo-Json -Depth 20)
            $english = Invoke-TestUnderCulture -Culture 'en-US' -Script { & $script:importScript -Path $file }
            $danish = Invoke-TestUnderCulture -Culture 'da-DK' -Script { & $script:importScript -Path $file }
            $english.policies[0].settings[0].value | Should -BeExactly @('B', 'aa', 'z')
            $danish.policies[0].settings[0].value | Should -BeExactly @('B', 'aa', 'z')
        }
    }

    Context 'date-time values' {
        BeforeAll {
            $policy = [ordered]@{
                name         = 'SYNTHETIC Date Values'
                platforms    = 'windows10'
                technologies = 'mdm'
                settings     = @(
                    @{
                        settingInstance = @{
                            settingDefinitionId = 'synthetic_example_start_time'
                            simpleSettingValue  = @{ value = 'PLACEHOLDER-DATE' }
                        }
                    }
                )
            }
            # Written as text so the date stays the exact string a Graph export carries.
            $script:dateText = '2026-03-03T08:30:00Z'
            $script:dateFile = Join-Path -Path $TestDrive -ChildPath 'date-values.json'
            Set-Content -Path $script:dateFile -Value ($policy | ConvertTo-Json -Depth 20).Replace('PLACEHOLDER-DATE', $script:dateText)
            $script:datePackage = & $script:importScript -Path $script:dateFile
        }

        It 'stores an ISO date-time value as the string the file carried' {
            $setting = $script:datePackage.policies[0].settings[0]
            $setting.value | Should -BeOfType [string]
            $setting.value | Should -BeExactly $script:dateText
            $inBody = $script:datePackage.policies[0].policyJson['settings'][0]['settingInstance']['simpleSettingValue']['value']
            $inBody | Should -BeOfType [string]
            $inBody | Should -BeExactly $script:dateText
        }

        It 'writes the date-time to -OutputPath as the same text' {
            $outFile = Join-Path -Path $TestDrive -ChildPath 'date-values-out.json'
            $null = & $script:importScript -Path $script:dateFile -OutputPath $outFile
            $saved = Get-Content -Path $outFile -Raw
            ([regex]::Matches($saved, [regex]::Escape('"' + $script:dateText + '"'))).Count | Should -Be 2
        }

        It 'hashes the file bytes, so provenance does not depend on how a date is read' {
            $script:datePackage.policies[0].provenance.sha256 | Should -Be (Get-FileHash -Path $script:dateFile -Algorithm SHA256).Hash.ToLowerInvariant()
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

        It 'never reads JSON with ConvertFrom-Json, which turns date strings into DateTime' {
            # A converted date would change stored values and the hashes built from them.
            $sources = 'Import-IntuneBaselinePackage.ps1', 'Compare-IntuneBaselineDrift.ps1', 'IntuneBaselineHelper.ps1' | ForEach-Object {
                Join-Path -Path $PSScriptRoot -ChildPath "../../src/M365-Assess/Intune/$_"
            }
            foreach ($source in $sources) {
                $tokens = $null
                $ast = [System.Management.Automation.Language.Parser]::ParseFile($source, [ref]$tokens, [ref]$null)
                $commands = @($ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.CommandAst] }, $true) |
                        ForEach-Object { $_.GetCommandName() })
                $commands | Should -Not -Contain 'ConvertFrom-Json'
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
