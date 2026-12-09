BeforeDiscovery {
    # One Describe block per template, so a broken template is named in the output.
    $discoveryIndexPath = "$PSScriptRoot/../../src/M365-Assess/controls/policy-templates/index.json"
    $templateCases = @()
    if (Test-Path -Path $discoveryIndexPath) {
        $discoveryIndex = Get-Content -Path $discoveryIndexPath -Raw | ConvertFrom-Json
        $templateCases = @($discoveryIndex.templates | ForEach-Object { @{ Id = $_.id; Entry = $_ } })
    }
}

Describe 'Policy template library index' {
    BeforeAll {
        $controlsDir = "$PSScriptRoot/../../src/M365-Assess/controls"
        $templateDir = Join-Path -Path $controlsDir -ChildPath 'policy-templates'
        $indexPath = Join-Path -Path $templateDir -ChildPath 'index.json'
        $index = Get-Content -Path $indexPath -Raw | ConvertFrom-Json
        $templates = @($index.templates)

        $expectedIds = @(
            'information-security-policy'
            'access-control-policy'
            'identification-authentication-policy'
            'acceptable-use-policy'
            'security-awareness-training-policy'
            'audit-logging-monitoring-policy'
            'configuration-change-management-policy'
            'incident-response-plan'
            'system-maintenance-policy'
            'media-protection-disposal-policy'
            'personnel-security-policy'
            'physical-protection-policy'
            'risk-assessment-management-policy'
            'security-assessment-monitoring-policy'
            'system-communications-protection-policy'
            'system-information-integrity-policy'
            'contingency-backup-recovery-policy'
            'third-party-vendor-management-policy'
            'data-classification-handling-policy'
            'hipaa-privacy-breach-sanctions-policy'
        )
    }

    It 'Parses as JSON with the contract root fields' {
        $index.schemaVersion | Should -Be '1.0.0'
        $index.provenance | Should -Not -BeNullOrEmpty
        $index.provenance | Should -Match 'MIT' -Because 'the provenance states the redistribution licence'
        $index.PSObject.Properties.Name | Sort-Object | Should -Be @('provenance', 'schemaVersion', 'templates')
    }

    It 'Lists exactly the 20 templates of the library' {
        $templates.Count | Should -Be 20
        $missing = @($expectedIds | Where-Object { $_ -notin $templates.id })
        $unexpected = @($templates.id | Where-Object { $_ -notin $expectedIds })
        $missing | Should -BeNullOrEmpty -Because 'every template of the library must be indexed'
        $unexpected | Should -BeNullOrEmpty -Because 'a new template must be added to this test on purpose'
    }

    It 'Has no duplicate template ids or files' {
        @($templates.id | Group-Object | Where-Object { $_.Count -gt 1 }).Name | Should -BeNullOrEmpty
        @($templates.file | Group-Object | Where-Object { $_.Count -gt 1 }).Name | Should -BeNullOrEmpty
    }

    It 'Has no template file on disk that the index leaves out' {
        $onDisk = @(Get-ChildItem -Path $templateDir -Filter '*.md' -File | ForEach-Object { $_.Name })
        $orphans = @($onDisk | Where-Object { $_ -notin $templates.file })
        $orphans | Should -BeNullOrEmpty -Because 'the portal only loads templates that index.json lists'
    }

    It 'Cross-links every documentation check of the library (<_>)' -ForEach @(
        'DOC-INV-001', 'DOC-IR-001', 'DOC-TRAIN-001', 'DOC-VENDOR-001', 'DOC-PENTEST-001'
    ) {
        $checkId = $_
        @($templates | Where-Object { $_.checkIds -contains $checkId }).Count |
            Should -Be 1 -Because "$checkId is satisfied by one policy document"
    }

    It 'References only documentation checks that the manual control catalog defines' {
        $manualPath = Join-Path -Path $controlsDir -ChildPath 'manual-controls.json'
        if (-not (Test-Path -Path $manualPath)) {
            Set-ItResult -Skipped -Because 'controls/manual-controls.json is not in this checkout'
            return
        }
        $manualRaw = Get-Content -Path $manualPath -Raw
        $linkedIds = @($templates | ForEach-Object { $_.checkIds } | Where-Object { $_ } | Select-Object -Unique)
        $unknown = @($linkedIds | Where-Object { -not $manualRaw.Contains('"' + $_ + '"') })
        $unknown | Should -BeNullOrEmpty -Because 'a linked checkId must exist in manual-controls.json'
    }

    It 'Is listed in the module manifest FileList, file for file' {
        $manifest = Import-PowerShellDataFile -Path "$PSScriptRoot/../../src/M365-Assess/M365-Assess.psd1"
        $listed = @($manifest.FileList | Where-Object { $_ -match '^controls[\\/]policy-templates[\\/]' } |
                ForEach-Object { $_ -replace '/', '\' })
        $expected = @('controls\policy-templates\index.json') +
            @($templates | ForEach-Object { "controls\policy-templates\$($_.file)" })

        $notListed = @($expected | Where-Object { $_ -notin $listed })
        $notOnDisk = @($listed | Where-Object { $_ -notin $expected })
        $notListed | Should -BeNullOrEmpty -Because 'a file missing from FileList is not shipped to PSGallery'
        $notOnDisk | Should -BeNullOrEmpty -Because 'FileList must not name a template the index does not list'
        $listed.Count | Should -Be 21
        @($listed | Group-Object | Where-Object { $_.Count -gt 1 }).Name | Should -BeNullOrEmpty
    }
}

Describe 'Policy template <Id>' -ForEach $templateCases {
    BeforeAll {
        $templateDir = "$PSScriptRoot/../../src/M365-Assess/controls/policy-templates"
        $entry = $Entry
        $templatePath = Join-Path -Path $templateDir -ChildPath "$Id.md"
        $text = if (Test-Path -Path $templatePath) { Get-Content -Path $templatePath -Raw } else { '' }
        $lines = @($text -split "\r?\n")

        $standardVariables = @(
            'clientName', 'm365TenantDomain', 'effectiveDate', 'securityOfficer', 'reviewCadence',
            'firewallVendor', 'networkWirelessVendor', 'hypervisor', 'endpointManagement'
        )
        $coreVariables = @('clientName', 'm365TenantDomain', 'effectiveDate', 'securityOfficer', 'reviewCadence')
        $usedVariables = @([regex]::Matches($text, '\{\{([A-Za-z0-9_]+)\}\}') |
                ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique)

        $requiredSections = @(
            'Purpose'
            'Scope'
            'Roles & Responsibilities'
            'Policy Statements'
            'Enforcement & Exceptions'
            'Review Cycle'
            'Revision History & Approval'
        )

        # Control id shapes, as the registry and the manual control catalog write them.
        $controlIdPatterns = [ordered]@{
            'cis-controls-v8' = '^\d{1,2}\.\d{1,2}$'
            'cmmc'            = '^[A-Z]{2}\.L[123]-3\.\d{1,2}\.\d{1,2}$'
            'hipaa'           = '^164\.\d{3}(\([A-Za-z0-9]+\))*$'
            'pci-dss'         = '^\d{1,2}(\.\d{1,2}){1,3}$'
            'nist-800-53'     = '^[A-Z]{2}-\d{1,2}(\(\d{1,2}\))?$'
            'soc2'            = '^(CC[1-9]|A1|C1|PI1|P[1-8])\.\d{1,2}$'
            'iso-27001'       = '^[5-8]\.\d{1,2}$'
        }
    }

    It 'Has every index field the portal loader reads' {
        $entry.id | Should -MatchExactly '^[a-z0-9]+(-[a-z0-9]+)*$'
        $entry.title | Should -Not -BeNullOrEmpty
        $entry.category | Should -Not -BeNullOrEmpty
        $entry.version | Should -Match '^\d+\.\d+\.\d+$'
        $entry.file | Should -Be "$($entry.id).md"
        $entry.summary | Should -Not -BeNullOrEmpty
        $entry.reviewCadenceDays | Should -BeOfType ([long])
        $entry.reviewCadenceDays | Should -BeGreaterThan 0
        $entry.reviewCadenceDays | Should -BeLessOrEqual 1095
        $entry.PSObject.Properties.Name | Sort-Object | Should -Be @(
            'category', 'checkIds', 'file', 'frameworks', 'id', 'reviewCadenceDays', 'summary', 'title', 'variables', 'version'
        )
    }

    It 'Exists on disk with real content' {
        Test-Path -Path $templatePath | Should -BeTrue
        @($text -split '\s+' | Where-Object { $_ }).Count | Should -BeGreaterThan 400 -Because 'a policy stub is not a usable starter'
    }

    It 'Opens with one title heading that matches the index title' {
        $titles = @($lines | Where-Object { $_ -match '^# ' })
        $titles.Count | Should -Be 1
        $lines[0] | Should -Be "# $($entry.title)"
    }

    It 'Uses only placeholders that the index declares' {
        $undeclared = @($usedVariables | Where-Object { $_ -notin $entry.variables })
        $undeclared | Should -BeNullOrEmpty -Because 'the portal resolves only the variables index.json declares'
    }

    It 'Declares no variable that the template does not use' {
        $unused = @($entry.variables | Where-Object { $_ -notin $usedVariables })
        $unused | Should -BeNullOrEmpty
        @($entry.variables | Group-Object | Where-Object { $_.Count -gt 1 }).Name | Should -BeNullOrEmpty
    }

    It 'Declares only the standard variable names' {
        $nonStandard = @($entry.variables | Where-Object { $_ -cnotin $standardVariables })
        $nonStandard | Should -BeNullOrEmpty -Because 'the portal supplies exactly nine variables'
    }

    It 'Uses the five core variables' {
        $absent = @($coreVariables | Where-Object { $_ -notin $usedVariables })
        $absent | Should -BeNullOrEmpty -Because 'every policy names the organization, tenant, owner, effective date and review cycle'
    }

    It 'Has no malformed placeholder' {
        $withoutPlaceholders = [regex]::Replace($text, '\{\{[A-Za-z0-9_]+\}\}', '')
        $withoutPlaceholders | Should -Not -Match '[{}]' -Because 'a stray brace is a placeholder the portal will not replace'
    }

    It 'Has the seven required sections, in order' {
        $sections = @($lines | Where-Object { $_ -match '^## ' } | ForEach-Object { ($_ -replace '^## (\d+\.\s+)?', '').Trim() })
        $sections | Should -Be $requiredSections
    }

    It 'Has content in section <_>' -ForEach @(
        'Purpose', 'Scope', 'Roles & Responsibilities', 'Policy Statements',
        'Enforcement & Exceptions', 'Review Cycle', 'Revision History & Approval'
    ) {
        $sectionName = $_
        $body = [System.Collections.Generic.List[string]]::new()
        $inside = $false
        foreach ($line in $lines) {
            if ($line -match '^## ') {
                $inside = (($line -replace '^## (\d+\.\s+)?', '').Trim() -eq $sectionName)
                continue
            }
            if ($inside -and $line.Trim() -and $line -notmatch '^#') { $body.Add($line) }
        }
        $wordCount = @(($body -join ' ') -split '\s+' | Where-Object { $_ }).Count
        $wordCount | Should -BeGreaterOrEqual 15 -Because "section '$sectionName' must say something"
    }

    It 'States the review cycle and an approval block' {
        $text | Should -Match 'reviewed at least every \{\{reviewCadence\}\}'
        $text | Should -Match '(?m)^### Revision history\s*$'
        $text | Should -Match '(?m)^### Approval\s*$'
        $text | Should -Match '(?m)^- Approved by'
    }

    It 'Maps exactly the seven contract frameworks' {
        @($entry.frameworks.PSObject.Properties.Name) | Should -Be @($controlIdPatterns.Keys)
    }

    It 'Has a non-empty framework mapping' {
        $mapped = @($controlIdPatterns.Keys | Where-Object { @($entry.frameworks.$_).Count -gt 0 })
        $mapped.Count | Should -BeGreaterOrEqual 3 -Because 'a policy that satisfies no control has no place in the rollup'
    }

    It 'Maps well-formed, unique control ids for <_>' -ForEach @(
        'cis-controls-v8', 'cmmc', 'hipaa', 'pci-dss', 'nist-800-53', 'soc2', 'iso-27001'
    ) {
        $frameworkId = $_
        $value = $entry.frameworks.$frameworkId
        , $value | Should -BeOfType ([array]) -Because 'the contract defines each framework as an array, empty when nothing maps'
        $ids = @($value)
        $malformed = @($ids | Where-Object { $_ -isnot [string] -or $_ -cnotmatch $controlIdPatterns[$frameworkId] })
        $malformed | Should -BeNullOrEmpty -Because "$frameworkId control ids follow the registry format"
        @($ids | Group-Object | Where-Object { $_.Count -gt 1 }).Name | Should -BeNullOrEmpty
    }

    It 'Links only well-formed documentation check ids' {
        , $entry.checkIds | Should -BeOfType ([array])
        $malformed = @(@($entry.checkIds) | Where-Object { $_ -cnotmatch '^DOC-[A-Z]+-\d{3}$' })
        $malformed | Should -BeNullOrEmpty
    }

    It 'Stays inside what the portal Markdown renderer supports' {
        # The renderer handles headings to level 3, flat lists, paragraphs and bold. Anything
        # else would reach the published DOCX or HTML as literal Markdown characters.
        $text | Should -Not -Match '(?m)^\s*\|' -Because 'tables are not rendered'
        $text | Should -Not -Match '(?m)^#{4,}' -Because 'headings stop at level 3'
        $text | Should -Not -Match '(?m)^[ \t]+([-*+]|\d+\.)\s' -Because 'nested lists are not rendered'
        $text | Should -Not -Match '(?m)^>' -Because 'block quotes are not rendered'
        $text | Should -Not -Match '`' -Because 'code spans are not rendered'
        $text | Should -Not -Match '\]\(' -Because 'links are not rendered'
        $text | Should -Not -Match '<[A-Za-z/!]' -Because 'HTML is not rendered'
        $text | Should -Not -Match '(?m)^(-{3,}|\*{3,}|_{3,})\s*$' -Because 'horizontal rules are not rendered'
        $text | Should -Not -Match '[^\x00-\x7F]' -Because 'templates are ASCII so every export target shows them the same'
        $text | Should -Not -Match "`t"
    }

    It 'Names no real tenant, domain, address or person' {
        $text | Should -Not -Match 'onmicrosoft'
        $text | Should -Not -Match 'https?://'
        $text | Should -Not -Match '@'
        $text | Should -Not -Match '\b[a-z0-9-]+\.(com|net|org|io|gov|edu|us|co)\b'
    }
}
