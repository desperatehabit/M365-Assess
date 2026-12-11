<#
.SYNOPSIS
    Read-only worker entrypoint that parses an offline FortiGate (.conf) or SonicWall (.exp)
    firewall configuration backup using Get-FirewallPosture.ps1 (Phase 8 / EPIC-047).
.DESCRIPTION
    Writes the uploaded configuration text to a private temporary file, runs
    Get-FirewallPosture.ps1 -InputPath (strictly offline, zero network calls, zero secrets
    retained), deletes the temporary file in finally, and emits the normalized
    schemaVersion 1.0.0 network posture report JSON on stdout.
.PARAMETER JobFile
    Path to the JSON job envelope written by the BFF.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$JobFile
)

$ErrorActionPreference = 'Stop'

$workerDir = Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers'
$moduleRootResolver = Join-Path -Path $workerDir -ChildPath 'Resolve-ModuleRoot.ps1'
if (Test-Path -LiteralPath $moduleRootResolver -PathType Leaf) {
    . $moduleRootResolver
}

$collectorScript = if (Get-Command -Name 'Resolve-M365AssessModulePath' -ErrorAction SilentlyContinue) {
    Resolve-M365AssessModulePath -RelativePath 'Network/Get-FirewallPosture.ps1'
}
else {
    $repoRoot = Split-Path -Path (Split-Path -Path $PSScriptRoot -Parent) -Parent
    Join-Path -Path $repoRoot -ChildPath 'src/M365-Assess/Network/Get-FirewallPosture.ps1'
}

if (-not (Test-Path -LiteralPath $collectorScript -PathType Leaf)) {
    throw "Get-FirewallPosture.ps1 not found at '$collectorScript'."
}

$job = Get-Content -LiteralPath $JobFile -Raw | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($job.configContent)) {
    throw 'configContent is required.'
}

$allowedFormats = @('Auto', 'FortiGateConfig', 'SonicWallExport')
$format = if ($job.format -and $allowedFormats -contains [string]$job.format) { [string]$job.format } else { 'Auto' }

$safeExt = '.conf'
if ($job.filename) {
    $ext = [System.IO.Path]::GetExtension([string]$job.filename).ToLowerInvariant()
    if ($ext -in @('.conf', '.exp', '.txt', '.json')) {
        $safeExt = $ext
    }
}

$tempDir = Join-Path -Path ([System.IO.Path]::GetTempPath()) -ChildPath ("m365-fw-" + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $tempDir -Force
$configFile = Join-Path -Path $tempDir -ChildPath ("backup$safeExt")

try {
    [System.IO.File]::WriteAllText($configFile, [string]$job.configContent, [System.Text.UTF8Encoding]::new($false))

    $invokeParams = @{
        InputPath = @($configFile)
        Format    = $format
    }
    if ($job.exportedAt) {
        $parsedDate = [datetime]::MinValue
        if ([datetime]::TryParse([string]$job.exportedAt, [ref]$parsedDate)) {
            $invokeParams['ExportedAt'] = $parsedDate
        }
    }
    if ($job.firmwareReferences -and @($job.firmwareReferences).Count -gt 0) {
        $invokeParams['FirmwareReference'] = @($job.firmwareReferences)
    }

    $report = & $collectorScript @invokeParams
    $report | ConvertTo-Json -Depth 12 -Compress
}
finally {
    if (Test-Path -LiteralPath $tempDir) {
        Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
