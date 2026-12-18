# T-1004: licensed framework text guard.
#
# M365-Assess is a public MIT module. Upstream CheckID ships some licensed text
# verbatim (CIS Microsoft 365 Benchmark recommendation titles and check names copied
# from them, AICPA Trust Services Criteria / COSO headings, CIS Controls and PCI DSS
# requirement titles). scripts/Apply-LicensedTextOverlay.py replaces it with the
# project's own titles from controls/licensed-text-overlay.json after every sync.
#
# These tests fail when:
#   - a CIS M365 or SOC 2 title in registry.json is not the overlay title for its ID
#     (a sync brought upstream text back, or a new ID has no paraphrase yet)
#   - text known to be licensed reappears anywhere in the shipped module; only
#     SHA-256 hashes of that text are stored (tests/controls/licensed-text-denylist.json)
#   - required attributions are missing
#   - the overlay script is not a no-op on the committed files, or a simulated sync
#     (upstream-style text injected into a copy of controls/) is not cleaned
#
# When a CheckID sync adds a new CIS recommendation or SOC 2 criterion, add a title
# written in your own words to licensed-text-overlay.json and re-run the script.

BeforeAll {
    $script:repoRoot     = (Resolve-Path "$PSScriptRoot/../..").Path
    $script:moduleRoot   = Join-Path $script:repoRoot 'src/M365-Assess'
    $script:controlsPath = Join-Path $script:moduleRoot 'controls'
    $script:scriptPath   = Join-Path $script:repoRoot 'scripts/Apply-LicensedTextOverlay.py'

    $script:overlay  = Get-Content -Path (Join-Path $script:controlsPath 'licensed-text-overlay.json') -Raw | ConvertFrom-Json
    $script:registry = Get-Content -Path (Join-Path $script:controlsPath 'registry.json') -Raw | ConvertFrom-Json
    $script:denylist = Get-Content -Path (Join-Path $PSScriptRoot 'licensed-text-denylist.json') -Raw | ConvertFrom-Json

    $script:cisPattern = $script:overlay.cisM365.frameworkKeyPattern
    $script:soc2Key    = $script:overlay.soc2.frameworkKey

    # Every CIS M365 benchmark mapping in the registry: one row per check and version.
    $script:cisRows = foreach ($check in $script:registry.checks) {
        foreach ($prop in $check.frameworks.PSObject.Properties) {
            if ($prop.Name -match $script:cisPattern) {
                [pscustomobject]@{ CheckId = $check.checkId; Key = $prop.Name; Block = $prop.Value }
            }
        }
    }

    $script:deniedHashes = [System.Collections.Generic.HashSet[string]]::new()
    foreach ($category in $script:denylist.categories.PSObject.Properties) {
        foreach ($hash in @($category.Value)) { [void]$script:deniedHashes.Add([string]$hash) }
    }

    function Get-NormalizedTextHash {
        param([string]$Text)
        $normalized = ([regex]::Replace($Text.Trim(), '\s+', ' ')).ToLowerInvariant()
        $sha = [System.Security.Cryptography.SHA256]::Create()
        try {
            $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($normalized))
        }
        finally { $sha.Dispose() }
        return -join ($bytes | ForEach-Object { $_.ToString('x2') })
    }

    function Get-JsonStringValue {
        param($Node)
        if ($null -eq $Node) { return }
        if ($Node -is [string]) { $Node; return }
        if ($Node -is [System.Collections.IEnumerable] -and $Node -isnot [System.Collections.IDictionary]) {
            foreach ($item in $Node) { Get-JsonStringValue -Node $item }
            return
        }
        if ($Node -is [pscustomobject]) {
            foreach ($prop in $Node.PSObject.Properties) { Get-JsonStringValue -Node $prop.Value }
        }
    }

    # Pieces of a string worth hashing: the whole value plus fragments split on the
    # separators the registry, Markdown tables, CSV and script headers use.
    function Get-TextFragment {
        param([string]$Text)
        $Text
        foreach ($part in ($Text -split '\s*;\s*|\s*\|\s*|"|`|: |,(?=\S)')) {
            if ($part -and $part.Trim().Length -gt 0) { $part.Trim() }
        }
    }

    function Find-DeniedText {
        param([string[]]$Value, [string]$Source)
        foreach ($v in $Value) {
            foreach ($fragment in (Get-TextFragment -Text $v)) {
                if ($fragment.Split(' ').Count -lt 3) { continue }
                if ($script:deniedHashes.Contains((Get-NormalizedTextHash -Text $fragment))) {
                    "$Source :: $fragment"
                }
            }
        }
    }

    function Get-PythonCommand {
        foreach ($name in 'python3', 'python') {
            $cmd = Get-Command -Name $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
            if (-not $cmd) { continue }
            $version = & $cmd.Source --version 2>&1
            if ($LASTEXITCODE -eq 0 -and "$version" -match 'Python 3') { return $cmd.Source }
        }
        return $null
    }
    $script:python = Get-PythonCommand
}

Describe 'Licensed framework text (T-1004)' {

    Context 'CIS Microsoft 365 Benchmark' {
        It 'the registry has CIS M365 mappings to check' {
            @($script:cisRows).Count | Should -BeGreaterThan 100
        }

        It 'every CIS M365 title in registry.json is the overlay title for its version and control ID' {
            $bad = foreach ($row in $script:cisRows) {
                if ($null -eq $row.Block.title) { continue }
                $expected = $script:overlay.cisM365.frameworks.($row.Key).($row.Block.controlId)
                if ($row.Block.title -cne $expected) { "$($row.CheckId) [$($row.Key) $($row.Block.controlId)]" }
            }
            $bad | Should -BeNullOrEmpty -Because 'CIS recommendation titles are licensed text; use the project title from licensed-text-overlay.json (run scripts/Apply-LicensedTextOverlay.py)'
        }

        It 'every CIS M365 control ID in registry.json has an overlay title' {
            $missing = foreach ($row in $script:cisRows) {
                $titles = $script:overlay.cisM365.frameworks.($row.Key)
                if (-not $titles -or -not $titles.PSObject.Properties[[string]$row.Block.controlId]) { "$($row.Key) $($row.Block.controlId)" }
            }
            $missing = $missing | Sort-Object -Unique
            $missing | Should -BeNullOrEmpty -Because 'a new CIS recommendation needs a title written in your own words in licensed-text-overlay.json'
        }

        It 'no CIS M365 mapping carries a dropped field' {
            $dropped = @($script:overlay.cisM365.dropFields)
            $bad = foreach ($row in $script:cisRows) {
                foreach ($field in $dropped) {
                    if ($row.Block.PSObject.Properties[$field]) { "$($row.CheckId).$($row.Key).$field" }
                }
            }
            $bad | Should -BeNullOrEmpty
        }

        It 'overlay titles do not reuse the benchmark phrasing' {
            # Check names copied from CIS titles were rewritten; any that still copy a CIS
            # title verbatim are caught by the hash scan below. This guards the overlay itself.
            foreach ($version in $script:overlay.cisM365.frameworks.PSObject.Properties) {
                foreach ($title in $version.Value.PSObject.Properties.Value) {
                    $title | Should -Not -Match '^(Ensure|Enable)\b' -Because "overlay titles ($($version.Name)) must not reuse the benchmark phrasing"
                }
            }
        }
    }

    Context 'SOC 2 Trust Services Criteria' {
        It 'every SOC 2 title is built from overlay criterion titles' {
            $titles = $script:overlay.soc2.titles
            $bad = foreach ($check in $script:registry.checks) {
                $block = $check.frameworks.$script:soc2Key
                if (-not $block -or $null -eq $block.title) { continue }
                $parts = [System.Collections.Generic.List[string]]::new()
                foreach ($id in ([string]$block.controlId -split ';')) {
                    $id = $id.Trim()
                    if (-not $id -or $id -match '(?i)-POF') { continue }
                    $t = $titles.$id
                    if (-not $t) { $t = "<missing $id>" }
                    if (-not $parts.Contains($t)) { $parts.Add($t) }
                }
                if ($block.title -cne ($parts -join '; ')) { $check.checkId }
            }
            $bad | Should -BeNullOrEmpty -Because 'AICPA criterion headings are licensed text; titles come from licensed-text-overlay.json'
        }

        It 'no COSO principle heading text remains in controls/' {
            $hits = Get-ChildItem -Path $script:controlsPath -Recurse -Filter '*.json' |
                Where-Object { $_.Name -ne 'licensed-text-overlay.json' } |
                Select-String -Pattern 'COSO Principle \d+' -List
            $hits | Should -BeNullOrEmpty
        }
    }

    Context 'Known licensed text (hash denylist)' {
        It 'the denylist is populated' {
            $script:deniedHashes.Count | Should -BeGreaterThan 180
        }

        It 'no JSON string in controls/ matches removed licensed text' {
            $hits = foreach ($file in Get-ChildItem -Path $script:controlsPath -Recurse -Filter '*.json') {
                $json = Get-Content -Path $file.FullName -Raw | ConvertFrom-Json
                Find-DeniedText -Value @(Get-JsonStringValue -Node $json) -Source $file.Name
            }
            $hits | Should -BeNullOrEmpty
        }

        It 'no shipped text file or remediation doc matches removed licensed text' {
            $files = @(Get-ChildItem -Path $script:moduleRoot -Recurse -File -Include '*.ps1', '*.psm1', '*.md', '*.csv') +
                @(Get-Item -Path (Join-Path $script:repoRoot 'scripts/remediation-generator/triage.md'),
                    (Join-Path $script:repoRoot 'docs/reference/REMEDIATION-TRIAGE.md'),
                    (Join-Path $script:repoRoot 'docs/portal-specs/02-controls/remediation-matrix.csv') -ErrorAction SilentlyContinue)
            $hits = foreach ($file in $files) {
                $lines = [System.IO.File]::ReadAllLines($file.FullName)
                Find-DeniedText -Value $lines -Source $file.Name
            }
            $hits | Should -BeNullOrEmpty
        }

        It 'no placeholder title is left in controls/' {
            $hits = Get-ChildItem -Path $script:controlsPath -Recurse -Filter '*.json' |
                Select-String -SimpleMatch 'title pending paraphrase' -List
            $hits | Should -BeNullOrEmpty -Because 'the overlay script inserts this placeholder when a new control ID has no project title yet'
        }
    }

    Context 'Attribution' {
        It 'registry.json carries third-party notices including SCF CC BY-ND 4.0 and MITRE' {
            $notices = $script:registry.thirdPartyNotices
            $notices | Should -Not -BeNullOrEmpty
            $notices.scf | Should -Match 'Secure Controls Framework'
            $notices.scf | Should -Match 'creativecommons.org/licenses/by-nd/4.0'
            $notices.'mitre-attack' | Should -Match 'reproduced and distributed with the permission of The MITRE Corporation'
        }

        It '<File> carries an attribution' -ForEach @(
            @{ File = 'mitre-attack.json' }
            @{ File = 'cis-m365-v6.json' }
            @{ File = 'cis-controls-v8.json' }
            @{ File = 'soc2-tsc.json' }
            @{ File = 'pci-dss-v4.json' }
        ) {
            $fw = Get-Content -Path (Join-Path $script:controlsPath "frameworks/$File") -Raw | ConvertFrom-Json
            $fw.attribution | Should -Not -BeNullOrEmpty
        }

        It 'THIRD-PARTY-LICENSES.md names every framework source' {
            $text = Get-Content -Path (Join-Path $script:repoRoot 'THIRD-PARTY-LICENSES.md') -Raw
            foreach ($name in 'Center for Internet Security', 'Secure Controls Framework', 'AICPA', 'MITRE', 'PCI Security Standards Council', 'ISO') {
                $text | Should -Match ([regex]::Escape($name))
            }
        }
    }

    Context 'Sync survival' {
        It 'the overlay script is a no-op on the committed files' {
            if (-not $script:python) { Set-ItResult -Skipped -Because 'Python 3 is not available'; return }
            $output = & $script:python $script:scriptPath --check 2>&1
            $LASTEXITCODE | Should -Be 0 -Because ($output -join "`n")
        }

        It 'a simulated sync with upstream-style text is cleaned and keeps IDs, mappings and SCF text' {
            if (-not $script:python) { Set-ItResult -Skipped -Because 'Python 3 is not available'; return }

            $work = Join-Path $TestDrive 'controls'
            New-Item -ItemType Directory -Path (Join-Path $work 'frameworks') -Force | Out-Null
            foreach ($f in 'licensed-text-overlay.json', 'local-extensions.json') {
                Copy-Item -Path (Join-Path $script:controlsPath $f) -Destination $work
            }
            Copy-Item -Path (Join-Path $script:controlsPath 'frameworks/*.json') -Destination (Join-Path $work 'frameworks')

            # Simulate what the CheckID sync downloads: verbatim-style titles, check names
            # copied from them, a defaultValue, COSO-style SOC 2 headings, no notices.
            $reg = Get-Content -Path (Join-Path $script:controlsPath 'registry.json') -Raw | ConvertFrom-Json -AsHashtable
            $reg.Remove('thirdPartyNotices')
            $simulated = 0
            foreach ($check in $reg.checks) {
                $cis = $check.frameworks['cis-m365-v6']
                if ($cis -and $cis.ContainsKey('title')) {
                    $cis.title = "Ensure upstream benchmark wording for recommendation $($cis.controlId) is present"
                    $cis.defaultValue = 'Upstream default value text'
                    if ($simulated -lt 20) { $check.name = $cis.title; $simulated++ }
                }
                $soc2 = $check.frameworks[$script:soc2Key]
                if ($soc2 -and $soc2.ContainsKey('title')) { $soc2.title = 'COSO Principle 99: Upstream heading text' }
            }
            # A benchmark version the overlay does not know yet
            $futureCheck = @($reg.checks | Where-Object { $_.frameworks.ContainsKey('cis-m365-v6') })[0]
            $futureCheck.frameworks['cis-m365-v99'] = @{ controlId = '9.9.9'; title = 'Ensure upstream text for a future benchmark version' }
            $before = $reg | ConvertTo-Json -Depth 50 | ConvertFrom-Json
            $reg | ConvertTo-Json -Depth 50 | Set-Content -Path (Join-Path $work 'registry.json') -Encoding utf8

            $v8Path = Join-Path $work 'frameworks/cis-controls-v8.json'
            $v8 = Get-Content -Path $v8Path -Raw | ConvertFrom-Json -AsHashtable
            $v8.controls['1'] = 'Upstream control name text'
            $v8.Remove('attribution')
            $v8 | ConvertTo-Json -Depth 20 | Set-Content -Path $v8Path -Encoding utf8

            $output = & $script:python $script:scriptPath --controls $work 2>&1
            $LASTEXITCODE | Should -Be 0 -Because ($output -join "`n")

            $after = Get-Content -Path (Join-Path $work 'registry.json') -Raw | ConvertFrom-Json
            $after.checks.Count | Should -Be $before.checks.Count
            $after.thirdPartyNotices | Should -Not -BeNullOrEmpty

            $afterById = @{}
            foreach ($c in $after.checks) { $afterById[$c.checkId] = $c }
            foreach ($b in $before.checks) {
                $a = $afterById[$b.checkId]
                $a | Should -Not -BeNullOrEmpty
                # IDs and mappings are unchanged
                ($a.frameworks.PSObject.Properties.Name | Sort-Object) -join ',' |
                    Should -Be (($b.frameworks.PSObject.Properties.Name | Sort-Object) -join ',')
                foreach ($fwKey in $b.frameworks.PSObject.Properties.Name) {
                    $a.frameworks.$fwKey.controlId | Should -Be $b.frameworks.$fwKey.controlId
                }
                # SCF text is CC BY-ND: it must pass through untouched
                ($a.scf | ConvertTo-Json -Depth 20 -Compress) | Should -Be ($b.scf | ConvertTo-Json -Depth 20 -Compress)

                $cis = $a.frameworks.'cis-m365-v6'
                if ($cis -and $null -ne $cis.title) {
                    $cis.title | Should -BeExactly $script:overlay.cisM365.frameworks.'cis-m365-v6'.($cis.controlId)
                    $cis.PSObject.Properties['defaultValue'] | Should -BeNullOrEmpty
                }
                $a.name | Should -Not -Match 'Ensure upstream benchmark wording'
                if ($a.frameworks.$script:soc2Key.title) {
                    $a.frameworks.$script:soc2Key.title | Should -Not -Match 'COSO'
                }
            }

            # Unknown version: verbatim text replaced by a placeholder, with a warning
            $future = ($after.checks | Where-Object { $_.checkId -eq $futureCheck.checkId }).frameworks.'cis-m365-v99'
            $future.controlId | Should -Be '9.9.9'
            $future.title | Should -Match 'title pending paraphrase'
            ($output -join "`n") | Should -Match 'cis-m365-v99 9\.9\.9: no title'

            $v8After = Get-Content -Path $v8Path -Raw | ConvertFrom-Json
            $v8After.controls.'1' | Should -Be $script:overlay.frameworkFiles.'cis-controls-v8.json'.controls.'1'
            $v8After.attribution | Should -Not -BeNullOrEmpty

            # Second run changes nothing
            $output = & $script:python $script:scriptPath --controls $work --check 2>&1
            $LASTEXITCODE | Should -Be 0 -Because ($output -join "`n")
        }
    }
}
