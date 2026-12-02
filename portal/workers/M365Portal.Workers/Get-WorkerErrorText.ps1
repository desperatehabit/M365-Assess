# Get-WorkerErrorText.ps1: the text worker-host.ps1 reports for a failed worker.
#
# Microsoft Graph puts the reason for a failed request in the error record's ErrorDetails
# (the response body); the exception message is only "Response status code does not
# indicate success: BadRequest (Bad Request).". The warm host reported the exception
# message alone, so the portal showed a failure with no reason.

function Get-WorkerErrorText {
    <#
    .SYNOPSIS
        Returns one line describing an error record, including the service's own reason.
    .DESCRIPTION
        Appends ErrorDetails to the exception message when it adds something. For a Graph
        request ErrorDetails is the whole response (status line, headers, then the JSON
        body); that is reduced to the body's code and messages. Any other detail is
        flattened to one line and capped.
    .PARAMETER ErrorRecord
        The error record caught from the worker.
    .EXAMPLE
        try { & $entrypoint -JobFile $jobFile } catch { Get-WorkerErrorText -ErrorRecord $_ }
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [System.Management.Automation.ErrorRecord]$ErrorRecord
    )

    $message = [string]$ErrorRecord.Exception.Message
    $detail = if ($ErrorRecord.ErrorDetails) { [string]$ErrorRecord.ErrorDetails.Message } else { '' }
    if ([string]::IsNullOrWhiteSpace($detail)) {
        return $message
    }

    $reason = ''
    $bodyStart = $detail.IndexOf('{"error"', [System.StringComparison]::Ordinal)
    if ($bodyStart -ge 0) {
        try {
            $graphError = ($detail.Substring($bodyStart) | ConvertFrom-Json -ErrorAction Stop).error
            if ($graphError -and $graphError.message) {
                $reason = if ($graphError.code) { "$($graphError.code): $($graphError.message)" } else { [string]$graphError.message }
                # The specific reason is often one level down, e.g. "The description should
                # be between 1 and 1024 characters." under "Invalid value specified".
                $nested = if ($graphError.PSObject.Properties['details']) { @($graphError.details) } else { @() }
                foreach ($entry in $nested) {
                    $nestedMessage = [string]$entry.message
                    if ($nestedMessage -and -not $reason.Contains($nestedMessage)) {
                        $reason = "$reason $nestedMessage"
                    }
                }
            }
        }
        catch {
            $reason = ''
        }
    }
    if (-not $reason) {
        $reason = $detail
    }
    $reason = ($reason -replace '\s+', ' ').Trim()
    if ($reason.Length -gt 600) {
        $reason = $reason.Substring(0, 600)
    }

    if ($message.Contains($reason)) {
        return $message
    }
    return "$message $reason"
}
