<#
.SYNOPSIS
    Persistent PowerShell host process for pooled BFF feature workers.
.DESCRIPTION
    Keeps one pwsh process and its authenticated tenant session (Microsoft Graph and
    Exchange Online) warm across feature-worker calls for a single (tenantId, purpose)
    pair, avoiding the cold pwsh startup, module import, and OAuth handshake cost on
    every portal page load.

    Protocol (line-delimited UTF-8 JSON over stdin/stdout):
      - Host emits "__M365_HOST_READY__" once initialized.
      - Parent sends one JSON line per request:
          {"id":"<reqId>","entrypointPath":"<path>","jobFile":"<path>","resultFile":"<path>"}
        or {"op":"shutdown"} to close cleanly.
      - Host runs the entrypoint in a child scope, writes its pipeline output to
        resultFile, and emits one sentinel line:
          __M365_HOST_RESP__{"id":"<reqId>","exitCode":0,"stderrTail":""}
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$InformationPreference = 'SilentlyContinue'

$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom

$global:M365WorkerHostMode = $true

$workersRoot = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$connectWorkerScript = Join-Path -Path $workersRoot -ChildPath 'M365Portal.Workers/Connect-WorkerTenant.ps1'
if (Test-Path -LiteralPath $connectWorkerScript -PathType Leaf) {
    . $connectWorkerScript
}
. (Join-Path -Path $workersRoot -ChildPath 'M365Portal.Workers/Get-WorkerErrorText.ps1')

# Pre-load Microsoft.Graph.Authentication once at host startup so Graph workers
# skip module load on every request. Ignore when absent (e.g. unit test hosts).
if (Get-Module -Name 'Microsoft.Graph.Authentication' -ListAvailable -ErrorAction SilentlyContinue) {
    Import-Module -Name 'Microsoft.Graph.Authentication' -ErrorAction SilentlyContinue
}

[Console]::Out.WriteLine('__M365_HOST_READY__')
[Console]::Out.Flush()

try {
    while ($true) {
        $line = [Console]::In.ReadLine()
        if ($null -eq $line) {
            break
        }
        $trimmed = $line.Trim()
        if ($trimmed.Length -eq 0) {
            continue
        }

        $req = $null
        try {
            $req = $trimmed | ConvertFrom-Json
        }
        catch {
            continue
        }

        if ($req.PSObject.Properties['op'] -and [string]$req.op -eq 'shutdown') {
            break
        }

        $reqId = [string]$req.id
        $entrypointName = if ($req.PSObject.Properties['entrypoint'] -and $req.entrypoint) { [string]$req.entrypoint } else { '' }
        $entrypointPath = if ($req.PSObject.Properties['entrypointPath'] -and $req.entrypointPath) { [string]$req.entrypointPath } else { '' }
        $jobFile = [string]$req.jobFile
        $resultFile = [string]$req.resultFile

        $exitCode = 0
        $stderrText = ''
        $stdoutLines = [System.Collections.Generic.List[string]]::new()

        try {
            if ($entrypointName) {
                if ($entrypointName -notmatch '^[a-z0-9][a-z0-9-]*\.ps1$') {
                    throw "Invalid worker entrypoint name '$entrypointName'."
                }
                $resolvedEntrypoint = Join-Path -Path $workersRoot -ChildPath $entrypointName
                if (-not (Test-Path -LiteralPath $resolvedEntrypoint -PathType Leaf)) {
                    throw "Worker entrypoint '$entrypointName' not found."
                }
            }
            else {
                $resolvedEntrypoint = (Resolve-Path -LiteralPath $entrypointPath -ErrorAction Stop).Path
                if (-not $resolvedEntrypoint.StartsWith($workersRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
                    throw "Entrypoint '$entrypointPath' is outside workers root."
                }
            }

            $rawOutput = & $resolvedEntrypoint -JobFile $jobFile 2>&1
            foreach ($item in @($rawOutput)) {
                if ($item -is [System.Management.Automation.ErrorRecord]) {
                    if ($stderrText.Length -gt 0) { $stderrText += "`n" }
                    $stderrText += $item.ToString()
                }
                elseif ($null -ne $item) {
                    $stdoutLines.Add([string]$item)
                }
            }
        }
        catch {
            $exitCode = 1
            $msg = Get-WorkerErrorText -ErrorRecord $_
            if ($_.ScriptStackTrace) {
                $msg = "$msg`n$($_.ScriptStackTrace)"
            }
            if ($stderrText.Length -gt 0) { $stderrText += "`n" }
            $stderrText += $msg

            if (Get-Command -Name 'Reset-WorkerTenantPoolSession' -ErrorAction SilentlyContinue) {
                Reset-WorkerTenantPoolSession
            }
        }

        try {
            [System.IO.File]::WriteAllText($resultFile, ($stdoutLines -join "`n"), $utf8NoBom)
        }
        catch {
            $exitCode = 1
            if ($stderrText.Length -gt 0) { $stderrText += "`n" }
            $stderrText += "Failed to write worker result file: $($_.Exception.Message)"
        }

        if ($stderrText.Length -gt 2048) {
            $stderrText = $stderrText.Substring($stderrText.Length - 2048)
        }

        $resp = [ordered]@{
            id         = $reqId
            exitCode   = $exitCode
            stderrTail = $stderrText
        } | ConvertTo-Json -Compress

        [Console]::Out.WriteLine("__M365_HOST_RESP__$resp")
        [Console]::Out.Flush()
    }
}
finally {
    if (Get-Command -Name 'Reset-WorkerTenantPoolSession' -ErrorAction SilentlyContinue) {
        Reset-WorkerTenantPoolSession
    }
}
