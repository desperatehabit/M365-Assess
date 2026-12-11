<#
.SYNOPSIS
    Sends a network posture report to the M365-Assess portal as fleet devices and device facts.
.DESCRIPTION
    Get-HyperVPosture.ps1, Get-UniFiPosture.ps1 and Get-FirewallPosture.ps1 read devices
    and return a report. This script is the other half: it posts a report to the portal,
    so a collector can run on a client site and the result still reaches the client's
    record. It talks to the portal only. It never contacts a device.

    For each device row it sends

        POST /v1/tenants/<tenantId>/fleet-devices

    and, with the device id the portal returns, one request per fact row:

        POST /v1/tenants/<tenantId>/fleet-devices/<deviceId>/facts

    Those are the only two requests it can send. The portal matches a device it already
    knows by (source, externalId), then serial number, then MAC address, so sending the
    same report twice updates the same devices. The portal works out each control's
    status from the facts, so the findings[] rows of a report are not sent.

    Every row is rebuilt and checked before it is sent: the device kind, platform and
    fact kind must be ones the portal accepts, a fact must answer a check in the network
    posture catalog and name a device in the report, text is cut to the portal's field
    limits, and the fact detail passes through the secret filter again. A row that does
    not pass is reported in the result's failures and is not sent. A request the portal
    refuses is reported the same way, and the rest of the report is still sent.

    Authentication. The portal accepts a bearer access token. Pass one as -AccessToken;
    it is sent in the Authorization header and nowhere else. If the portal has issued you
    an API client secret as well, pass it as -ClientSecret and it is sent in the
    X-Client-Secret header. The caller needs the Endpoint.Fleet.ReadWrite permission for
    the tenant. Tokens and secrets are never written to the result, a warning or an error.

    The portal address must be https. Plain http is accepted only for a portal on this
    computer (localhost), for development.

    Use -WhatIf to see how many devices and facts would be sent without sending anything.
.PARAMETER PortalUrl
    The portal's address, for example https://portal.example.com. Any path is ignored.
.PARAMETER TenantId
    The portal's id for the client tenant the devices belong to.
.PARAMETER AccessToken
    A bearer access token the portal accepts.
.PARAMETER ClientSecret
    The API client secret, when the portal requires one beside the access token.
.PARAMETER InputPath
    One or more report files written by a collector's -OutputPath.
.PARAMETER InputObject
    One or more reports already in memory, as returned by a collector.
.PARAMETER TimeoutSec
    Seconds to wait for each response.
.EXAMPLE
    PS> $token = Read-Host -Prompt 'Portal access token' -AsSecureString
    PS> .\Network\Send-NetworkPostureReport.ps1 -PortalUrl 'https://portal.example.com' -TenantId 'tenant-01' -AccessToken $token -InputPath '.\unifi-posture.json'

    Sends a saved UniFi report to the portal.
.EXAMPLE
    PS> $report = .\Network\Get-FirewallPosture.ps1 -InputPath '.\hq-fw.conf'
    PS> .\Network\Send-NetworkPostureReport.ps1 -PortalUrl 'https://portal.example.com' -TenantId 'tenant-01' -AccessToken $token -InputObject $report -WhatIf

    Grades a FortiGate backup and shows what would be sent, without sending it.
.EXAMPLE
    PS> $result = .\Network\Send-NetworkPostureReport.ps1 -PortalUrl 'https://portal.example.com' -TenantId 'tenant-01' -AccessToken $token -InputPath '.\hyperv-posture.json', '.\firewall-posture.json'
    PS> $result.failures | Format-Table externalId, checkId, reason

    Sends two reports and lists anything the portal did not accept.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'Medium', DefaultParameterSetName = 'Path')]
[OutputType([PSCustomObject])]
param(
    [Parameter(Mandatory)]
    [ValidateNotNull()]
    [uri]$PortalUrl,

    [Parameter(Mandatory)]
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$')]
    [string]$TenantId,

    [Parameter(Mandatory)]
    [ValidateNotNull()]
    [securestring]$AccessToken,

    [Parameter()]
    [ValidateNotNull()]
    [securestring]$ClientSecret,

    [Parameter(Mandatory, ParameterSetName = 'Path')]
    [ValidateNotNullOrEmpty()]
    [string[]]$InputPath,

    [Parameter(Mandatory, ParameterSetName = 'Report')]
    [ValidateNotNull()]
    [object[]]$InputObject,

    [Parameter()]
    [ValidateRange(1, 600)]
    [int]$TimeoutSec = 30
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'NetworkPostureHelper.ps1')

function Test-NetworkPosturePortalLoopback {
    <#
    .SYNOPSIS
        Tests whether an address points at this computer.
    .DESCRIPTION
        True for localhost, 127.0.0.0/8 and ::1. Plain http is accepted for these only,
        so a developer can send a report to a portal running on the same machine.
    .PARAMETER Uri
        The address to test.
    .EXAMPLE
        Test-NetworkPosturePortalLoopback -Uri 'http://localhost:8787'
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)]
        [uri]$Uri
    )

    if (-not $Uri.IsAbsoluteUri) { return $false }
    if ($Uri.Host -eq 'localhost') { return $true }
    $address = $null
    if ([System.Net.IPAddress]::TryParse($Uri.Host.Trim('[', ']'), [ref]$address)) {
        return [System.Net.IPAddress]::IsLoopback($address)
    }
    $false
}

function Get-NetworkPosturePortalError {
    <#
    .SYNOPSIS
        Describes a request the portal refused, without repeating what was sent.
    .DESCRIPTION
        Returns the method, address and HTTP status, as Get-NetworkPostureRequestError
        does, and adds the portal's error code (for example fleet.device_not_found)
        when the response carries one. The portal's message text is not used.
    .PARAMETER Uri
        The address that was called.
    .PARAMETER ErrorRecord
        The error Invoke-RestMethod raised.
    .EXAMPLE
        Get-NetworkPosturePortalError -Uri $uri -ErrorRecord $_
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [uri]$Uri,

        [Parameter(Mandatory)]
        [System.Management.Automation.ErrorRecord]$ErrorRecord
    )

    $text = Get-NetworkPostureRequestError -Method 'POST' -Uri $Uri -ErrorRecord $ErrorRecord
    $code = $null
    $detail = $ErrorRecord.ErrorDetails
    if ($detail -and $detail.Message) {
        try {
            $parsed = ConvertFrom-Json -InputObject $detail.Message -AsHashtable -ErrorAction Stop
            foreach ($path in @(@('error', 'code'), @('code'))) {
                $candidate = Get-NetworkPostureValue -InputObject $parsed -Name $path
                if ($candidate -is [string] -and $candidate -match '^[A-Za-z0-9_.-]{1,80}$') {
                    $code = $candidate
                    break
                }
            }
        }
        catch {
            $code = $null
        }
    }
    if ($code) { return "$text Portal error code: $code." }
    $text
}

function Invoke-NetworkPosturePortalPost {
    <#
    .SYNOPSIS
        Sends one POST request to the portal's fleet device API and returns the parsed response.
    .DESCRIPTION
        The only way this script sends anything. The path must be the fleet device
        route or the device fact route of one tenant; any other path is refused, so this
        cannot be used to call another part of the portal. The address must be https,
        or http on this computer. A failure is reported by method, address, status and
        portal error code only.
    .PARAMETER BaseUri
        The portal's scheme and authority.
    .PARAMETER Path
        /v1/tenants/<tenantId>/fleet-devices or /v1/tenants/<tenantId>/fleet-devices/<deviceId>/facts.
    .PARAMETER Body
        The request body, sent as JSON.
    .PARAMETER AccessToken
        The bearer access token.
    .PARAMETER ClientSecret
        The API client secret, sent in the X-Client-Secret header.
    .PARAMETER TimeoutSec
        Seconds to wait for the response.
    .EXAMPLE
        Invoke-NetworkPosturePortalPost -BaseUri 'https://portal.example.com' -Path '/v1/tenants/tenant-01/fleet-devices' -Body $device -AccessToken $AccessToken
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter(Mandatory)]
        [string]$BaseUri,

        [Parameter(Mandatory)]
        [string]$Path,

        [Parameter(Mandatory)]
        [System.Collections.IDictionary]$Body,

        [Parameter(Mandatory)]
        [securestring]$AccessToken,

        [Parameter()]
        [securestring]$ClientSecret,

        [Parameter()]
        [ValidateRange(1, 600)]
        [int]$TimeoutSec = 30
    )

    if ($Path -notmatch '^/v1/tenants/[A-Za-z0-9._%-]+/fleet-devices(/[A-Za-z0-9._%-]+/facts)?$') {
        throw "Refusing to send POST to '$Path': it is not a fleet device or device fact path."
    }
    $target = [uri]"$BaseUri$Path"
    $loopback = Test-NetworkPosturePortalLoopback -Uri $target
    if (-not ($loopback -and $target.Scheme -eq 'http')) {
        Assert-NetworkPostureHttpsUri -Uri $target
    }
    if ($target.UserInfo -or $target.Query) {
        throw 'The portal address must not carry credentials or a query string.'
    }

    $request = @{
        Method         = 'Post'
        Uri            = $target
        Authentication = 'Bearer'
        Token          = $AccessToken
        Body           = ConvertTo-Json -InputObject $Body -Depth 20 -Compress
        ContentType    = 'application/json; charset=utf-8'
        Headers        = @{ 'Accept' = 'application/json' }
        TimeoutSec     = $TimeoutSec
        ErrorAction    = 'Stop'
    }
    if ($ClientSecret) {
        $request.Headers['X-Client-Secret'] = ConvertFrom-NetworkPostureSecureString -SecureString $ClientSecret
    }
    if ($target.Scheme -eq 'http') { $request.AllowUnencryptedAuthentication = $true }

    try {
        Invoke-RestMethod @request
    }
    catch {
        throw (Get-NetworkPosturePortalError -Uri $target -ErrorRecord $_)
    }
}

function ConvertTo-NetworkPosturePortalBody {
    <#
    .SYNOPSIS
        Rebuilds the device and fact rows of one report into checked request bodies.
    .DESCRIPTION
        Passes every device row through ConvertTo-NetworkPostureDevice and every fact
        row through ConvertTo-NetworkPostureFact, so a hand-edited or damaged report
        cannot send a value the portal would reject or a field the secret filter would
        drop. Null fields are left out of a body. Returns Devices (externalId and Body),
        Facts (deviceExternalId, checkId and Body) and Failures (rows that were not valid).
    .PARAMETER Report
        One network posture report.
    .EXAMPLE
        ConvertTo-NetworkPosturePortalBody -Report $report
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [object]$Report
    )

    $devices = [System.Collections.Generic.List[object]]::new()
    $facts = [System.Collections.Generic.List[object]]::new()
    $failures = [System.Collections.Generic.List[object]]::new()
    $known = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

    foreach ($row in @(Get-NetworkPostureList -InputObject $Report -Name 'devices')) {
        if ($null -eq $row) { continue }
        $externalId = [string](Get-NetworkPostureValue -InputObject $row -Name 'externalId')
        try {
            $deviceParams = @{
                ExternalId = $externalId
                Hostname   = [string](Get-NetworkPostureValue -InputObject $row -Name 'hostname')
                Kind       = [string](Get-NetworkPostureValue -InputObject $row -Name 'kind')
                Platform   = [string](Get-NetworkPostureValue -InputObject $row -Name 'platform')
                Serial     = Get-NetworkPostureValue -InputObject $row -Name 'serial'
                MacAddress = Get-NetworkPostureValue -InputObject $row -Name 'macAddress'
                OsName     = Get-NetworkPostureValue -InputObject $row -Name 'osName'
                OsVersion  = Get-NetworkPostureValue -InputObject $row -Name 'osVersion'
                Vendor     = Get-NetworkPostureValue -InputObject $row -Name 'vendor'
                Model      = Get-NetworkPostureValue -InputObject $row -Name 'model'
                IpAddress  = Get-NetworkPostureValue -InputObject $row -Name 'ipAddress'
                LastSeenAt = Get-NetworkPostureValue -InputObject $row -Name 'lastSeenAt'
            }
            $built = ConvertTo-NetworkPostureDevice @deviceParams
            if (-not $known.Add($built.externalId)) { throw 'Another device row has the same externalId.' }
            $body = [ordered]@{}
            foreach ($key in $built.Keys) {
                if ($null -ne $built[$key]) { $body[$key] = $built[$key] }
            }
            $devices.Add([PSCustomObject]@{ ExternalId = $built.externalId; Body = $body })
        }
        catch {
            $failures.Add([PSCustomObject]@{
                    externalId = $externalId
                    checkId    = $null
                    reason     = "The device row is not valid and was not sent. $($_.Exception.Message)"
                })
        }
    }

    foreach ($row in @(Get-NetworkPostureList -InputObject $Report -Name 'facts')) {
        if ($null -eq $row) { continue }
        $externalId = [string](Get-NetworkPostureValue -InputObject $row -Name 'deviceExternalId')
        $checkId = [string](Get-NetworkPostureValue -InputObject $row -Name 'checkId')
        try {
            if (-not $known.Contains($externalId)) { throw 'It names a device that is not in the report, or whose row was not valid.' }
            $factParams = @{
                DeviceExternalId = $externalId
                FactKind         = [string](Get-NetworkPostureValue -InputObject $row -Name 'factKind')
                CheckId          = $checkId
                Status           = [string](Get-NetworkPostureValue -InputObject $row -Name 'status')
                Summary          = [string](Get-NetworkPostureValue -InputObject $row -Name 'summary')
                CurrentValue     = Get-NetworkPostureValue -InputObject $row -Name 'currentValue'
                RecommendedValue = Get-NetworkPostureValue -InputObject $row -Name 'recommendedValue'
                ObservedAt       = Get-NetworkPostureValue -InputObject $row -Name 'observedAt'
                Raw              = Get-NetworkPostureValue -InputObject $row -Name 'raw'
            }
            $built = ConvertTo-NetworkPostureFact @factParams
            $body = [ordered]@{}
            foreach ($key in $built.Keys) {
                if ($key -ne 'deviceExternalId' -and $null -ne $built[$key]) { $body[$key] = $built[$key] }
            }
            $facts.Add([PSCustomObject]@{ DeviceExternalId = $externalId; CheckId = $built.checkId; Body = $body })
        }
        catch {
            $failures.Add([PSCustomObject]@{
                    externalId = $externalId
                    checkId    = $checkId
                    reason     = "The fact row is not valid and was not sent. $($_.Exception.Message)"
                })
        }
    }

    [PSCustomObject]@{
        Devices  = $devices.ToArray()
        Facts    = $facts.ToArray()
        Failures = $failures.ToArray()
    }
}

# ------------------------------------------------------------------
# Read and check the reports
# ------------------------------------------------------------------
if (-not $PortalUrl.IsAbsoluteUri) { throw 'PortalUrl must be an absolute address, for example https://portal.example.com.' }
if (-not ((Test-NetworkPosturePortalLoopback -Uri $PortalUrl) -and $PortalUrl.Scheme -eq 'http')) {
    Assert-NetworkPostureHttpsUri -Uri $PortalUrl
}
if ($PortalUrl.UserInfo) { throw 'Do not put credentials in the portal address. Pass them as -AccessToken.' }
$baseUri = "$($PortalUrl.Scheme)://$($PortalUrl.Authority)"
$tenantPath = "/v1/tenants/$([System.Uri]::EscapeDataString($TenantId))/fleet-devices"

$reports = [System.Collections.Generic.List[object]]::new()
if ($PSCmdlet.ParameterSetName -eq 'Path') {
    foreach ($file in $InputPath) {
        foreach ($item in @(Read-NetworkPostureJsonFile -Path $file)) {
            if ($null -ne $item) { $reports.Add($item) }
        }
    }
}
else {
    foreach ($item in $InputObject) {
        if ($null -ne $item) { $reports.Add($item) }
    }
}
if ($reports.Count -eq 0) { throw 'There is no report to send.' }

$supported = ([version](Get-NetworkPostureSchemaVersion)).Major
$devices = [System.Collections.Generic.List[object]]::new()
$facts = [System.Collections.Generic.List[object]]::new()
$failures = [System.Collections.Generic.List[object]]::new()
$collectorKinds = [System.Collections.Generic.List[string]]::new()
$seenDevices = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

foreach ($report in $reports) {
    $schemaVersion = [string](Get-NetworkPostureValue -InputObject $report -Name 'schemaVersion')
    $parsedVersion = $null
    if (-not [version]::TryParse($schemaVersion, [ref]$parsedVersion) -or $parsedVersion.Major -ne $supported) {
        throw "A report has schemaVersion '$schemaVersion'. This script sends version $supported.x reports written by the network posture collectors."
    }
    if (-not (Test-NetworkPostureValue -InputObject $report -Name 'devices')) {
        throw 'A report has no devices list. Pass a report written by a network posture collector, not a snapshot.'
    }
    $kind = [string](Get-NetworkPostureValue -InputObject $report -Name 'collectorKind')
    if ($kind -and -not $collectorKinds.Contains($kind)) { $collectorKinds.Add($kind) }

    $converted = ConvertTo-NetworkPosturePortalBody -Report $report
    foreach ($failure in $converted.Failures) { $failures.Add($failure) }
    foreach ($device in $converted.Devices) {
        if ($seenDevices.Add($device.ExternalId)) { $devices.Add($device) }
    }
    foreach ($fact in $converted.Facts) { $facts.Add($fact) }
}

# ------------------------------------------------------------------
# Send
# ------------------------------------------------------------------
$sentDevices = [System.Collections.Generic.List[object]]::new()
$factsSent = 0
$common = @{
    BaseUri     = $baseUri
    AccessToken = $AccessToken
    TimeoutSec  = $TimeoutSec
}
if ($ClientSecret) { $common.ClientSecret = $ClientSecret }

$action = "Send $($devices.Count) device(s) and $($facts.Count) fact(s) for tenant '$TenantId'"
$sent = $PSCmdlet.ShouldProcess($baseUri, $action)
if ($sent) {
    foreach ($device in $devices) {
        $deviceFacts = @($facts | Where-Object { $_.DeviceExternalId -eq $device.ExternalId })
        $deviceId = $null
        try {
            $response = Invoke-NetworkPosturePortalPost @common -Path $tenantPath -Body $device.Body
            $deviceId = [string](Get-NetworkPostureValue -InputObject $response -Name 'id')
            if ($deviceId -notmatch '^[A-Za-z0-9._-]{1,200}$') { throw 'The portal accepted the device but did not return a usable device id.' }
        }
        catch {
            $failures.Add([PSCustomObject]@{
                    externalId = $device.ExternalId
                    checkId    = $null
                    reason     = "The device was not accepted, so its $($deviceFacts.Count) fact(s) were not sent. $($_.Exception.Message)"
                })
            continue
        }

        $accepted = 0
        foreach ($fact in $deviceFacts) {
            try {
                $null = Invoke-NetworkPosturePortalPost @common -Path "$tenantPath/$([System.Uri]::EscapeDataString($deviceId))/facts" -Body $fact.Body
                $accepted++
            }
            catch {
                $failures.Add([PSCustomObject]@{
                        externalId = $device.ExternalId
                        checkId    = $fact.CheckId
                        reason     = "The fact was not accepted. $($_.Exception.Message)"
                    })
            }
        }
        $factsSent += $accepted
        $sentDevices.Add([PSCustomObject]@{
                externalId = $device.ExternalId
                deviceId   = $deviceId
                factsSent  = $accepted
            })
    }
}

foreach ($failure in $failures) {
    $subject = $failure.externalId
    if ($failure.checkId) { $subject = "$subject $($failure.checkId)" }
    Write-Warning -Message "${subject}: $($failure.reason)"
}

[PSCustomObject]@{
    portal         = $baseUri
    tenantId       = $TenantId
    collectorKinds = $collectorKinds.ToArray()
    sent           = [bool]$sent
    devicesInInput = $devices.Count
    factsInInput   = $facts.Count
    devicesSent    = $sentDevices.Count
    factsSent      = $factsSent
    devices        = $sentDevices.ToArray()
    failures       = $failures.ToArray()
}
