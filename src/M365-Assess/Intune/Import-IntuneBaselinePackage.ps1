<#
.SYNOPSIS
    Imports a locally supplied Intune baseline package into normalised, portable policy objects.
.DESCRIPTION
    Reads a folder, a .zip, or a single file that the operator supplies and turns the
    Intune policy exports inside it into tenant-neutral baseline policy objects
    (EPIC-044). Supported inputs:

      - Settings Catalog policy JSON (Microsoft Security Baseline exports, the CIS
        Intune Build Kit, or any deviceManagementConfigurationPolicy export)
      - Endpoint security intent JSON (settingsDelta)
      - Compliance policy and device configuration profile JSON
      - Group Policy report XML (gpreport.xml) from GPO baseline packages

    Each policy is validated, stripped of tenant-specific data (ids, timestamps,
    assignments, scope tags, tenant-only references), flattened into comparable leaf
    settings, and stamped with provenance: sourceKind, benchmarkVersion, sha256, and
    importedAt.

    Custom OMA-URI settings that are encrypted lose their value and secret reference,
    and expanded status properties (device and user status rows) are dropped; each is
    reported in the package warnings. A Group Policy report can hold extension content
    this importer does not read; that is counted per extension in each policy's
    provenance.unsupportedContent and sets partialImport on the policy and the package.

    The script is read-only against the package: a zip is read in memory and never
    extracted, entries with unsafe paths are rejected, and archive size, file count,
    file size, and XML nesting are capped. In a folder, symbolic links and junctions
    are not followed; cloud-synced files (OneDrive) are read normally. It makes no
    Graph calls. Benchmark content is licensed and is never part of
    this repository; it exists only in the package the operator points at and in the
    output this script returns.
.PARAMETER Path
    Path to the package: a folder, a .zip file, or one .json/.xml file.
.PARAMETER SourceKind
    Where the package came from. One of cis-intune-build-kit, microsoft-security-baseline,
    disa-stig, or custom. Recorded in provenance; it does not change parsing.
.PARAMETER BenchmarkVersion
    Benchmark version to record, for example '3.0.1' or 'V2R2'. When omitted, a version
    in the package name is used, otherwise 'unspecified'.
.PARAMETER BaselineName
    Display name for the baseline. Defaults to the package file or folder name.
.PARAMETER Level
    Optional profile level to record, for example 'L1'.
.PARAMETER OutputPath
    Optional path to write the normalised package as JSON. Without it, the package is
    returned to the pipeline.
.PARAMETER MaxFileSizeMB
    Largest single file read from the package, in megabytes. Larger files are skipped.
.PARAMETER MaxTotalSizeMB
    Largest total content read from the package, in megabytes. The import stops beyond it.
.PARAMETER MaxFileCount
    Largest number of files a package may contain. The import stops beyond it.
.PARAMETER MaxArchiveSizeMB
    Largest .zip file accepted, in megabytes. Checked before the archive is opened or hashed.
.PARAMETER Strict
    Fail the import when any file is skipped, instead of reporting it in the output.
.EXAMPLE
    PS> .\Intune\Import-IntuneBaselinePackage.ps1 -Path 'C:\Baselines\Windows11-BuildKit-v3.0.1.zip' -SourceKind 'cis-intune-build-kit'

    Imports a licensed build kit the operator downloaded and returns the normalised package.
.EXAMPLE
    PS> .\Intune\Import-IntuneBaselinePackage.ps1 -Path 'C:\Baselines\SecurityBaseline' -SourceKind 'microsoft-security-baseline' -BenchmarkVersion '24H2' -OutputPath '.\baseline.json'

    Imports a folder of exported Settings Catalog policies and saves the normalised package.
.EXAMPLE
    PS> $baseline = .\Intune\Import-IntuneBaselinePackage.ps1 -Path '.\gpreport.xml' -SourceKind 'disa-stig' -BenchmarkVersion 'V2R2'
    PS> $baseline.policies | Select-Object -Property name, format, settingCount

    Imports one Group Policy report and lists what was read from it.
#>
[CmdletBinding()]
[OutputType([PSCustomObject])]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$Path,

    [Parameter()]
    [ValidateSet('cis-intune-build-kit', 'microsoft-security-baseline', 'disa-stig', 'custom')]
    [string]$SourceKind = 'custom',

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$BenchmarkVersion,

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$BaselineName,

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$Level,

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$OutputPath,

    [Parameter()]
    [ValidateRange(1, 512)]
    [int]$MaxFileSizeMB = 20,

    [Parameter()]
    [ValidateRange(1, 4096)]
    [int]$MaxTotalSizeMB = 200,

    [Parameter()]
    [ValidateRange(1, 100000)]
    [int]$MaxFileCount = 2000,

    [Parameter()]
    [ValidateRange(1, 8192)]
    [int]$MaxArchiveSizeMB = 512,

    [Parameter()]
    [switch]$Strict
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'IntuneBaselineHelper.ps1')

$maxFileBytes = [long]$MaxFileSizeMB * 1MB
$maxTotalBytes = [long]$MaxTotalSizeMB * 1MB
$maxArchiveBytes = [long]$MaxArchiveSizeMB * 1MB
$policyExtensions = @('.json', '.xml')

function Read-IntuneBaselineStream {
    <#
    .SYNOPSIS
        Reads a stream into memory, stopping once it exceeds a byte limit.
    .DESCRIPTION
        A zip entry's declared size is attacker-controlled, so the limit is enforced on
        the bytes actually read. Returns $null when the stream is larger than the limit.
    .PARAMETER Stream
        The stream to read.
    .PARAMETER Limit
        The largest number of bytes to accept.
    .EXAMPLE
        Read-IntuneBaselineStream -Stream $stream -Limit 1MB
    #>
    [CmdletBinding()]
    [OutputType([byte[]])]
    param(
        [Parameter(Mandatory)]
        [System.IO.Stream]$Stream,

        [Parameter(Mandatory)]
        [long]$Limit
    )

    $memory = [System.IO.MemoryStream]::new()
    try {
        $buffer = [byte[]]::new(81920)
        while ($true) {
            $read = $Stream.Read($buffer, 0, $buffer.Length)
            if ($read -le 0) { break }
            if ($memory.Length + $read -gt $Limit) { return $null }
            $memory.Write($buffer, 0, $read)
        }
        return , $memory.ToArray()
    }
    finally {
        $memory.Dispose()
    }
}

function Test-IntuneBaselineEntryPath {
    <#
    .SYNOPSIS
        Returns $true when a package-relative path stays inside the package.
    .PARAMETER RelativePath
        The path of a zip entry or folder file, relative to the package root.
    .EXAMPLE
        Test-IntuneBaselineEntryPath -RelativePath 'policies/example.json'
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$RelativePath
    )

    $normalised = $RelativePath.Replace('\', '/')
    if (-not $normalised) { return $false }
    if ($normalised.StartsWith('/')) { return $false }
    if ($normalised -match '^[A-Za-z]:') { return $false }
    if ($normalised.IndexOf([char]0) -ge 0) { return $false }
    foreach ($segment in $normalised.Split('/')) {
        if ($segment -eq '..') { return $false }
    }
    return $true
}

# ------------------------------------------------------------------
# Locate the package and read its candidate files into memory
# ------------------------------------------------------------------
if (-not (Test-Path -LiteralPath $Path)) {
    throw "Baseline package not found: $Path"
}
$packageItem = Get-Item -LiteralPath $Path -Force
$sourceType = if ($packageItem.PSIsContainer) { 'folder' }
elseif ($packageItem.Extension -ieq '.zip') { 'zip' }
elseif ($policyExtensions -contains $packageItem.Extension.ToLowerInvariant()) { 'file' }
else { throw "Unsupported baseline package '$($packageItem.Name)': supply a folder, a .zip, or a .json/.xml file." }

$sources = [System.Collections.Generic.List[object]]::new()
$skipped = [System.Collections.Generic.List[object]]::new()
$warnings = [System.Collections.Generic.List[string]]::new()
$ignoredFileCount = 0
[long]$totalBytes = 0
$packageSha256 = $null

if ($sourceType -eq 'zip') {
    # Checked on the file's own size first: opening the archive reads its whole
    # directory into memory, and hashing reads every byte.
    if ($packageItem.Length -gt $maxArchiveBytes) {
        throw "Baseline package '$($packageItem.Name)' is $([math]::Ceiling($packageItem.Length / 1MB)) MB; the limit is $MaxArchiveSizeMB MB (-MaxArchiveSizeMB)."
    }
    $zipStream = [System.IO.File]::Open($packageItem.FullName, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
    try {
        $sha = [System.Security.Cryptography.SHA256]::Create()
        try {
            $packageSha256 = [System.BitConverter]::ToString($sha.ComputeHash($zipStream)).Replace('-', '').ToLowerInvariant()
        }
        finally {
            $sha.Dispose()
        }
        $zipStream.Position = 0

        try {
            $archive = [System.IO.Compression.ZipArchive]::new($zipStream, [System.IO.Compression.ZipArchiveMode]::Read, $true)
        }
        catch {
            $cause = $_.Exception
            if ($cause.InnerException) { $cause = $cause.InnerException }
            throw "Baseline package '$($packageItem.Name)' is not a readable zip archive: $($cause.Message)"
        }
        try {
            if ($archive.Entries.Count -gt $MaxFileCount) {
                throw "Baseline package has $($archive.Entries.Count) entries; the limit is $MaxFileCount (-MaxFileCount)."
            }
            $zipEntries = @($archive.Entries)
            $zipEntryNames = [string[]]@($zipEntries | ForEach-Object { $_.FullName.Replace('\', '/') })
            foreach ($entry in (Get-IntuneBaselineOrdinalSort -Items $zipEntries -Keys $zipEntryNames)) {
                if (-not $entry.Name) { continue }   # directory entry
                $relative = $entry.FullName.Replace('\', '/')
                $extension = [System.IO.Path]::GetExtension($entry.Name).ToLowerInvariant()
                if ($policyExtensions -notcontains $extension) {
                    $ignoredFileCount++
                    continue
                }
                if (-not (Test-IntuneBaselineEntryPath -RelativePath $relative)) {
                    $skipped.Add([PSCustomObject]@{ file = $relative; reason = 'unsafe-entry-path' })
                    continue
                }
                # An encrypted or damaged entry, or a compression method .NET cannot
                # read, fails here; that costs one entry, not the import.
                try {
                    $entryStream = $entry.Open()
                    try {
                        $bytes = Read-IntuneBaselineStream -Stream $entryStream -Limit $maxFileBytes
                    }
                    finally {
                        $entryStream.Dispose()
                    }
                }
                catch {
                    $cause = $_.Exception
                    if ($cause.InnerException) { $cause = $cause.InnerException }
                    $skipped.Add([PSCustomObject]@{ file = $relative; reason = "unreadable-entry: $($cause.Message)" })
                    continue
                }
                if ($null -eq $bytes) {
                    $skipped.Add([PSCustomObject]@{ file = $relative; reason = "file-too-large (limit $MaxFileSizeMB MB)" })
                    continue
                }
                $totalBytes += $bytes.Length
                if ($totalBytes -gt $maxTotalBytes) {
                    throw "Baseline package content exceeds $MaxTotalSizeMB MB (-MaxTotalSizeMB)."
                }
                $sources.Add([PSCustomObject]@{ RelativePath = $relative; Extension = $extension; Bytes = $bytes })
            }
        }
        finally {
            $archive.Dispose()
        }
    }
    finally {
        $zipStream.Dispose()
    }
}
else {
    # Wrap the whole statement: an `if` used as a value unrolls a one-item array (T-0950).
    $found = @(if ($sourceType -eq 'file') { $packageItem }
        else { Get-ChildItem -LiteralPath $packageItem.FullName -Recurse -File -Force })
    if ($found.Count -gt $MaxFileCount) {
        throw "Baseline package has $($found.Count) files; the limit is $MaxFileCount (-MaxFileCount)."
    }
    $rootPath = if ($sourceType -eq 'file') { $packageItem.DirectoryName } else { $packageItem.FullName }
    # Ordinal order of the package-relative path: the folder hash below is built from
    # the files in this order, so it must not depend on the machine's culture.
    $relativePaths = [string[]]@($found | ForEach-Object { [System.IO.Path]::GetRelativePath($rootPath, $_.FullName).Replace('\', '/') })
    $files = Get-IntuneBaselineOrdinalSort -Items $found -Keys $relativePaths
    foreach ($file in $files) {
        $relative = [System.IO.Path]::GetRelativePath($rootPath, $file.FullName).Replace('\', '/')
        $extension = $file.Extension.ToLowerInvariant()
        if ($policyExtensions -notcontains $extension) {
            $ignoredFileCount++
            continue
        }
        # A link could point outside the package folder; only real files are read. The
        # reparse attribute alone is not a link: cloud-synced files carry it too.
        if (Test-IntuneBaselineLinkFile -File $file) {
            $skipped.Add([PSCustomObject]@{ file = $relative; reason = 'link-not-followed' })
            continue
        }
        if ($file.Length -gt $maxFileBytes) {
            $skipped.Add([PSCustomObject]@{ file = $relative; reason = "file-too-large (limit $MaxFileSizeMB MB)" })
            continue
        }
        $totalBytes += $file.Length
        if ($totalBytes -gt $maxTotalBytes) {
            throw "Baseline package content exceeds $MaxTotalSizeMB MB (-MaxTotalSizeMB)."
        }
        $sources.Add([PSCustomObject]@{
                RelativePath = $relative
                Extension    = $extension
                Bytes        = [System.IO.File]::ReadAllBytes($file.FullName)
            })
    }
}

# ------------------------------------------------------------------
# Parse, validate, and normalise each candidate file
# ------------------------------------------------------------------
if (-not $BaselineName) {
    $BaselineName = if ($sourceType -eq 'folder') { $packageItem.Name } else { $packageItem.BaseName }
}
if (-not $BenchmarkVersion) {
    $BenchmarkVersion = if ($packageItem.Name -match '(?i)(?<![A-Za-z0-9])(V\d+R\d+)(?![A-Za-z0-9])') { $Matches[1].ToUpperInvariant() }
    elseif ($packageItem.Name -match '(?i)(?<![A-Za-z0-9.])v?(\d+(?:\.\d+){1,3})(?![0-9])') { $Matches[1] }
    else { 'unspecified' }
}
$importedAt = [datetime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [cultureinfo]::InvariantCulture)

$policies = [System.Collections.Generic.List[object]]::new()
$usedKeys = @{}
$partialImport = $false
$fileHashLines = [System.Collections.Generic.List[string]]::new()

foreach ($source in $sources) {
    $fileSha256 = Get-IntuneBaselineSha256 -Bytes $source.Bytes
    $fileHashLines.Add(('{0}:{1}' -f $source.RelativePath, $fileSha256))
    $fallbackName = [System.IO.Path]::GetFileNameWithoutExtension($source.RelativePath)
    $normalised = [System.Collections.Generic.List[object]]::new()

    $stream = [System.IO.MemoryStream]::new($source.Bytes, $false)
    try {
        if ($source.Extension -eq '.xml') {
            try {
                # DTDs off, no resolver, and nesting capped before anything walks the tree.
                $document = Read-IntuneBaselineXmlDocument -Bytes $source.Bytes
            }
            catch {
                $skipped.Add([PSCustomObject]@{ file = $source.RelativePath; reason = "invalid-xml: $($_.Exception.Message)" })
                continue
            }
            $rootName = if ($document.DocumentElement) { $document.DocumentElement.LocalName } else { '' }
            if ($rootName -ne 'GPO') {
                $skipped.Add([PSCustomObject]@{ file = $source.RelativePath; reason = "unsupported-xml-root: $rootName" })
                continue
            }
            try {
                $normalised.Add((ConvertFrom-IntuneBaselineGpoReport -Xml $document -FallbackName $fallbackName))
            }
            catch {
                $skipped.Add([PSCustomObject]@{ file = $source.RelativePath; reason = "invalid-policy: $($_.Exception.Message)" })
                continue
            }
        }
        else {
            try {
                $textReader = [System.IO.StreamReader]::new($stream, [System.Text.Encoding]::UTF8, $true)
                try { $text = $textReader.ReadToEnd() }
                finally { $textReader.Dispose() }
                $node = ConvertFrom-IntuneBaselineJson -Text $text
            }
            catch {
                $skipped.Add([PSCustomObject]@{ file = $source.RelativePath; reason = "invalid-json: $($_.Exception.Message)" })
                continue
            }

            # One file may hold a single policy, an array of policies, or a Graph list.
            $candidates = [System.Collections.Generic.List[object]]::new()
            if ($node -is [array]) {
                foreach ($item in $node) { $candidates.Add($item) }
            }
            elseif ($node -is [System.Collections.IDictionary] -and $node['value'] -is [array] -and
                -not (Get-IntuneBaselinePolicyFormat -Policy $node)) {
                foreach ($item in $node['value']) { $candidates.Add($item) }
            }
            else {
                $candidates.Add($node)
            }

            $index = 0
            $invalid = $false
            foreach ($candidate in $candidates) {
                $label = if ($candidates.Count -gt 1) { '{0}[{1}]' -f $source.RelativePath, $index } else { $source.RelativePath }
                $candidateFallback = if ($candidates.Count -gt 1) { '{0}-{1}' -f $fallbackName, $index } else { $fallbackName }
                try {
                    $normalised.Add((ConvertTo-IntuneBaselinePolicy -Policy $candidate -FallbackName $candidateFallback))
                }
                catch {
                    $invalid = $true
                    $skipped.Add([PSCustomObject]@{ file = $label; reason = "invalid-policy: $($_.Exception.Message)" })
                }
                $index++
            }
            if ($index -eq 0 -and -not $invalid) {
                $skipped.Add([PSCustomObject]@{ file = $source.RelativePath; reason = 'invalid-policy: file holds no policy objects' })
            }
        }
    }
    finally {
        $stream.Dispose()
    }

    foreach ($policy in $normalised) {
        $policyKey = Get-IntuneBaselinePolicyKey -Name $policy['name']
        $baseKey = $policyKey
        $suffix = 2
        while ($usedKeys.ContainsKey($policyKey)) {
            $policyKey = '{0}-{1}' -f $baseKey, $suffix
            $suffix++
        }
        $usedKeys[$policyKey] = $true

        if ($policy['stripped'].tenantReferences -gt 0) {
            $warnings.Add("'$($policy['name'])' referenced $($policy['stripped'].tenantReferences) object(s) that exist only in the source tenant; those values were blanked and must be set again before deployment.")
        }
        if ($policy['stripped'].secrets -gt 0) {
            $warnings.Add("'$($policy['name'])' holds $($policy['stripped'].secrets) secret setting(s); their values were not imported.")
        }
        if ($policy['stripped'].tenantState -gt 0) {
            $warnings.Add("'$($policy['name'])' carried $($policy['stripped'].tenantState) expanded status or assignment property(ies) with per-tenant data; they were dropped.")
        }
        foreach ($note in @($policy['warnings'])) {
            if ($note) { $warnings.Add("'$($policy['name'])': $note") }
        }
        $unsupportedContent = @($policy['unsupported'])
        if ($unsupportedContent.Count -gt 0) { $partialImport = $true }

        $policies.Add([PSCustomObject]@{
                policyKey    = $policyKey
                name         = $policy['name']
                description  = $policy['description']
                platform     = $policy['platform']
                policyType   = $policy['policyType']
                format       = $policy['format']
                technologies = $policy['technologies']
                policyJson   = $policy['policyJson']
                assignments  = @()
                settings     = @($policy['settings'])
                settingCount = $policy['settingCount']
                stripped     = $policy['stripped']
                contentHash  = $policy['contentHash']
                provenance   = [PSCustomObject]@{
                    sourceKind         = $SourceKind
                    benchmarkVersion   = $BenchmarkVersion
                    sha256             = $fileSha256
                    importedAt         = $importedAt
                    sourceFile         = $source.RelativePath
                    # True when the source held content this importer does not read.
                    partialImport      = $unsupportedContent.Count -gt 0
                    unsupportedContent = $unsupportedContent
                }
            })
    }
}

if ($Strict -and $skipped.Count -gt 0) {
    $detail = @($skipped | ForEach-Object { '{0} ({1})' -f $_.file, $_.reason }) -join '; '
    throw "Baseline package import stopped (-Strict): $($skipped.Count) file(s) could not be imported: $detail"
}
if ($policies.Count -eq 0) {
    $detail = if ($skipped.Count -gt 0) { ' Skipped: ' + (@($skipped | ForEach-Object { '{0} ({1})' -f $_.file, $_.reason }) -join '; ') } else { '' }
    throw "No importable Intune baseline policies were found in '$($packageItem.Name)'.$detail"
}
foreach ($skip in $skipped) {
    Write-Warning "Skipped '$($skip.file)': $($skip.reason)"
}

# A folder has no single file to hash, so its identity is the hash of its files' hashes.
if (-not $packageSha256) {
    $packageSha256 = Get-IntuneBaselineSha256 -Text (@($fileHashLines) -join "`n")
}

$settingTotal = 0
foreach ($policy in $policies) { $settingTotal += [int]$policy.settingCount }

$package = [PSCustomObject]@{
    schemaVersion    = Get-IntuneBaselineSchemaVersion
    name             = $BaselineName
    sourceKind       = $SourceKind
    benchmarkVersion = $BenchmarkVersion
    level            = if ($Level) { $Level } else { $null }
    sha256           = $packageSha256
    importedAt       = $importedAt
    sourceType       = $sourceType
    sourceName       = $packageItem.Name
    policyCount      = $policies.Count
    settingCount     = $settingTotal
    ignoredFileCount = $ignoredFileCount
    partialImport    = $partialImport
    policies         = @($policies)
    skipped          = @($skipped)
    warnings         = @($warnings)
}

Write-Verbose "Imported $($policies.Count) baseline policies ($settingTotal settings) from '$($packageItem.Name)'; $($skipped.Count) file(s) skipped."

if ($OutputPath) {
    $package | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath $OutputPath -Encoding utf8
    Write-Output "Imported $($policies.Count) baseline policies ($settingTotal settings) to $OutputPath"
}
else {
    Write-Output $package
}
