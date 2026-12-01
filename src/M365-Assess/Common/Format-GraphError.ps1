<#
.SYNOPSIS
    Formats a Microsoft Graph request failure as one readable line.
.DESCRIPTION
    An Invoke-MgGraphRequest failure carries a one-line exception message ("Response status code
    does not indicate success: Forbidden (Forbidden).") and puts the detail in ErrorDetails: the
    request line, the HTTP status line, response headers, a blank line, and the JSON error body.
    Logs and issue lists keep only the exception message, so Graph's reason is lost.
    Format-GraphErrorMessage pulls the parts out and returns
    "<status> <reason>: <Graph code>: <Graph message> [<request>]". When the status is 403 and
    Graph says a permission is missing, the required permission is appended.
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
        Reads the error's text from both the exception message and ErrorDetails. The HTTP status
        comes from the exception's Response or the "HTTP/2.0 403 Forbidden" line; the Graph error
        code and message come from the JSON body that starts with {"error". A response header can
        also hold JSON (x-ms-ags-diagnostic), so the body is located by that prefix, not by the
        first brace. When nothing can be parsed, returns the error's lines joined into one.
    .PARAMETER ErrorRecord
        The error record from a catch block ($_).
    .PARAMETER RequiredPermission
        The Graph permission the request needs. Named on a 403 only when Graph says a role or
        permission is missing (or gives no reason): a 403 such as "Account is not provisioned"
        is not a permission problem and must not point the operator at consent.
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

    $exceptionText = [string]$ErrorRecord.Exception.Message
    if (-not $exceptionText) { $exceptionText = [string]$ErrorRecord }
    $detailsText = if ($ErrorRecord.ErrorDetails -and $ErrorRecord.ErrorDetails.Message) { [string]$ErrorRecord.ErrorDetails.Message } else { '' }
    $allText = (@($exceptionText, $detailsText) | Where-Object { $_ }) -join "`n"
    $lines = @($allText -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })

    # HTTP status: the exception's Response first, then the status line in the text.
    $statusCode = 0
    $reasonPhrase = ''
    $exception = $ErrorRecord.Exception
    if ($exception.PSObject.Properties['Response'] -and $exception.Response) {
        try { $statusCode = [int]$exception.Response.StatusCode } catch { $statusCode = 0 }
        try { $reasonPhrase = [string]$exception.Response.ReasonPhrase } catch { $reasonPhrase = '' }
    }
    $statusPattern = '^HTTP/\d(\.\d)?\s+(\d{3})\s*(.*)$'
    $statusLine = $lines | Where-Object { $_ -match $statusPattern } | Select-Object -First 1
    if ($statusLine -and $statusLine -match $statusPattern) {
        if ($statusCode -eq 0) { $statusCode = [int]$Matches[2] }
        if (-not $reasonPhrase) { $reasonPhrase = $Matches[3].Trim() }
    }

    # Graph error body: the JSON object that starts with {"error" (ErrorDetails, then the message).
    $graphCode = ''
    $graphMessage = ''
    foreach ($source in @($detailsText, $exceptionText)) {
        if (-not $source) { continue }
        $start = $source.IndexOf('{"error"')
        if ($start -lt 0 -and $source.TrimStart().StartsWith('{')) { $start = $source.IndexOf('{') }
        if ($start -lt 0) { continue }
        try {
            $body = $source.Substring($start) | ConvertFrom-Json -ErrorAction Stop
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

    $request = $lines | Where-Object { $_ -match '^(GET|POST|PUT|PATCH|DELETE)\s+https?://\S+' } | Select-Object -First 1
    if ($request -and $request -match '^((GET|POST|PUT|PATCH|DELETE)\s+https?://\S+)') { $request = $Matches[1] }

    if ($statusCode -eq 0 -and -not $graphCode -and -not $graphMessage) {
        # Not a recognisable Graph HTTP failure: keep the whole message on one line.
        return $(if ($lines.Count -gt 0) { $lines -join ' ' } else { $allText })
    }

    $cleanMessage = ($graphMessage -replace '\s+', ' ').Trim()
    $parts = [System.Collections.Generic.List[string]]::new()
    if ($statusCode -gt 0) { $parts.Add((("$statusCode $reasonPhrase").Trim())) }
    # The code adds nothing when it repeats the reason phrase or opens the message.
    if ($graphCode -and $graphCode -ne $reasonPhrase -and -not $cleanMessage.StartsWith($graphCode)) { $parts.Add($graphCode) }
    if ($cleanMessage) { $parts.Add($cleanMessage) }
    $message = $parts -join ': '

    $permissionReason = 'Missing (application )?roles|required roles|Insufficient privileges|Authorization_RequestDenied|permission|scope|consent'
    $looksLikePermission = (-not $cleanMessage) -or ("$graphCode $cleanMessage" -match $permissionReason)
    if ($statusCode -eq 403 -and $RequiredPermission -and $looksLikePermission) {
        $message += " (requires the $RequiredPermission application permission)"
    }
    if ($request) { $message += " [$request]" }
    return $message
}
