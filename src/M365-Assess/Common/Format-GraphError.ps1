<#
.SYNOPSIS
    Formats a Microsoft Graph request failure as one readable line.
.DESCRIPTION
    An Invoke-MgGraphRequest failure renders as several lines: the request line, the HTTP
    status line, response headers, and the JSON error body. Logs and issue lists keep only the
    first line, so the status and Graph's reason are lost. Format-GraphErrorMessage pulls them
    out and returns "<status> <reason>: <Graph code>: <Graph message> [<request>]". When the
    status is 403 and a required permission is named, the permission is appended.
.EXAMPLE
    . .\Common\Format-GraphError.ps1
    try { Invoke-MgGraphRequest -Method GET -Uri '/v1.0/security/alerts_v2' -ErrorAction Stop }
    catch { Write-Warning (Format-GraphErrorMessage -ErrorRecord $_ -RequiredPermission 'SecurityAlert.Read.All') }
#>

function Format-GraphErrorMessage {
    <#
    .SYNOPSIS
        Returns a one-line description of a Graph request failure.
    .DESCRIPTION
        Reads the HTTP status from the exception's Response or from the "HTTP/1.1 403 Forbidden"
        line, and the Graph error code and message from the JSON body (ErrorDetails or the
        message text). When nothing can be parsed, returns the error's lines joined into one.
    .PARAMETER ErrorRecord
        The error record from a catch block ($_).
    .PARAMETER RequiredPermission
        The Graph permission the request needs; named in the message when the status is 403.
    .EXAMPLE
        Format-GraphErrorMessage -ErrorRecord $_ -RequiredPermission 'IdentityRiskEvent.Read.All'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [System.Management.Automation.ErrorRecord]$ErrorRecord,

        [Parameter()]
        [string]$RequiredPermission
    )

    $text = [string]$ErrorRecord.Exception.Message
    if (-not $text) { $text = [string]$ErrorRecord }
    $lines = @($text -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })

    # HTTP status: the exception's Response first, then the status line in the text.
    $statusCode = 0
    $reasonPhrase = ''
    $exception = $ErrorRecord.Exception
    if ($exception.PSObject.Properties['Response'] -and $exception.Response) {
        try { $statusCode = [int]$exception.Response.StatusCode } catch { $statusCode = 0 }
        try { $reasonPhrase = [string]$exception.Response.ReasonPhrase } catch { $reasonPhrase = '' }
    }
    $statusLine = $lines | Where-Object { $_ -match '^HTTP/\d(\.\d)?\s+(\d{3})\s*(.*)$' } | Select-Object -First 1
    if ($statusLine -and $statusLine -match '^HTTP/\d(\.\d)?\s+(\d{3})\s*(.*)$') {
        if ($statusCode -eq 0) { $statusCode = [int]$Matches[2] }
        if (-not $reasonPhrase) { $reasonPhrase = $Matches[3].Trim() }
    }

    # Graph error body: ErrorDetails first, then the first JSON object in the text.
    $graphCode = ''
    $graphMessage = ''
    $jsonCandidates = @()
    if ($ErrorRecord.ErrorDetails -and $ErrorRecord.ErrorDetails.Message) { $jsonCandidates += [string]$ErrorRecord.ErrorDetails.Message }
    $braceIndex = $text.IndexOf('{')
    if ($braceIndex -ge 0) { $jsonCandidates += $text.Substring($braceIndex) }
    foreach ($candidate in $jsonCandidates) {
        try {
            $body = $candidate | ConvertFrom-Json -ErrorAction Stop
            if ($body.error) {
                $graphCode = [string]$body.error.code
                $graphMessage = [string]$body.error.message
                break
            }
        }
        catch {
            Write-Debug "Graph error body is not JSON: $($_.Exception.Message)"
        }
    }

    $request = $lines | Where-Object { $_ -match '^(GET|POST|PUT|PATCH|DELETE)\s+https?://' } | Select-Object -First 1

    if ($statusCode -eq 0 -and -not $graphCode -and -not $graphMessage) {
        # Not a recognisable Graph HTTP failure: keep the whole message on one line.
        return $(if ($lines.Count -gt 0) { $lines -join ' ' } else { $text })
    }

    $parts = [System.Collections.Generic.List[string]]::new()
    if ($statusCode -gt 0) { $parts.Add((("$statusCode $reasonPhrase").Trim())) }
    if ($graphCode -and $graphCode -ne $reasonPhrase) { $parts.Add($graphCode) }
    if ($graphMessage) { $parts.Add(($graphMessage -replace '\s+', ' ').Trim()) }
    $message = $parts -join ': '
    if ($statusCode -eq 403 -and $RequiredPermission) {
        $message += " (requires the $RequiredPermission application permission)"
    }
    if ($request) { $message += " [$request]" }
    return $message
}
