<#
.SYNOPSIS
    Reads firmware and Wi-Fi security posture from a UniFi Network controller and reports it as fleet devices, facts and findings.
.DESCRIPTION
    A strictly read-only collector (EPIC-047). For each site it reads the adopted
    devices, the WLAN (SSID) configuration and the network (VLAN) configuration. It
    sends GET requests only, plus one sign-in and one sign-out request when a local
    account is used instead of an API key. It changes nothing on the controller.

    It grades three controls from controls/manual-controls.json:

      NET-FW-PATCH-001  one fact per device. fail when the controller marks the model
                        end of life or unsupported, or offers newer firmware; pass when
                        it offers none. A matching -FirmwareReference row is used in
                        preference to the controller's own answer.
      WIFI-CORP-001     one fact per access point, from the site's corporate SSIDs. pass
                        when every corporate SSID uses WPA2-Enterprise or
                        WPA3-Enterprise. fail for an open, WEP or WPA1 SSID, or a
                        pre-shared key shorter than -MinimumPskLength. A long enough
                        pre-shared key is review: the collector cannot see whether it
                        is rotated when staff leave.
      WIFI-GUEST-001    one fact per access point, from the site's guest SSIDs. fail
                        when a guest SSID shares a network with a corporate SSID, has no
                        VLAN, or has client isolation off. review when it has its own
                        VLAN but the network is not marked isolated. pass when the site
                        has no guest SSID.

    SSID settings belong to the site, not to one access point, so every access point in
    a site carries the same Wi-Fi result. A site with SSIDs but no adopted access point
    gets a warning and no Wi-Fi facts.

    The output is the network posture report described in NetworkPostureHelper.ps1:
    { schemaVersion, collectorKind, collectedAt, devices[], facts[], findings[], warnings[] }.
    Access points are kind = wireless, everything else is kind = network; all are
    platform = unifi, source = network-collector.

    Secrets. The controller returns Wi-Fi passphrases and other secrets with the WLAN
    and network configuration. The collector reads a passphrase only to measure its
    length, and never copies a passphrase, RADIUS secret, VPN key or any x_ field into
    the report, a warning, or verbose output. The API key and password are sent only in
    a request header or the sign-in body, over https.

    This collector uses the controller's site API (/api/s/<site>/...), which every
    UniFi Network version serves. Ubiquiti documents API keys for its newer Integration
    API only; on UniFi OS consoles the same key is accepted by the site API in the
    versions tested by the community, but that is not a documented guarantee. If an API
    key is refused, use -Credential with a local read-only account.
.PARAMETER ControllerUrl
    The controller's https address, for example https://unifi.example.com or
    https://192.0.2.5:8443. Any path is ignored.
.PARAMETER ApiKey
    A UniFi API key, created in the Network application's Integrations settings.
.PARAMETER Credential
    A local controller account. Use one with the read-only (viewer) role.
.PARAMETER InputObject
    Site data already in memory, in the shape -InputPath reads.
.PARAMETER InputPath
    A JSON file of site data: { collectedAt, sites: [ { name, devices, wlans, networks } ] },
    where devices, wlans and networks are the data arrays of the controller's
    stat/device, rest/wlanconf and rest/networkconf responses.
.PARAMETER Site
    The site names to read, as they appear in the controller's URLs. One report covers
    one client, so list only that client's sites.
.PARAMETER ControllerType
    UniFiOS for a UniFi OS console (UDM, Cloud Key Gen2 and later, UniFi OS Server) or
    Classic for the self-hosted Network application, usually on port 8443.
.PARAMETER MinimumPskLength
    The shortest acceptable Wi-Fi pre-shared key.
.PARAMETER FirmwareReference
    Firmware reference rows (vendor, model, latestVersion, endOfSupportAt, verifiedAt),
    for example the items of the portal's GET /v1/network/firmware-references.
.PARAMETER SkipCertificateCheck
    Accept the controller's certificate without validating it. Controllers ship with a
    self-signed certificate; prefer installing a trusted one.
.PARAMETER TimeoutSec
    Seconds to wait for each response.
.PARAMETER OutputPath
    Optional path to write the report as JSON.
.EXAMPLE
    PS> $key = Read-Host -Prompt 'UniFi API key' -AsSecureString
    PS> .\Network\Get-UniFiPosture.ps1 -ControllerUrl 'https://unifi.example.com' -ApiKey $key -Site 'default' -OutputPath '.\unifi-posture.json'

    Reads one site of a UniFi OS console with an API key and saves the report.
.EXAMPLE
    PS> .\Network\Get-UniFiPosture.ps1 -ControllerUrl 'https://192.0.2.5:8443' -Credential (Get-Credential) -ControllerType Classic -Site 'abc12345', 'def67890' -SkipCertificateCheck

    Reads two sites of a self-hosted controller with a local read-only account.
.EXAMPLE
    PS> (.\Network\Get-UniFiPosture.ps1 -InputPath '.\unifi-sites.json').findings | Format-Table checkId, status, currentValue

    Grades site data saved earlier and lists one row per control.
#>
[CmdletBinding(DefaultParameterSetName = 'ApiKey')]
[OutputType([PSCustomObject])]
param(
    [Parameter(Mandatory, ParameterSetName = 'ApiKey')]
    [Parameter(Mandatory, ParameterSetName = 'Credential')]
    [ValidateNotNull()]
    [uri]$ControllerUrl,

    [Parameter(Mandatory, ParameterSetName = 'ApiKey')]
    [ValidateNotNull()]
    [securestring]$ApiKey,

    [Parameter(Mandatory, ParameterSetName = 'Credential')]
    [ValidateNotNull()]
    [pscredential]$Credential,

    [Parameter(Mandatory, ParameterSetName = 'Snapshot')]
    [ValidateNotNull()]
    [object]$InputObject,

    [Parameter(Mandatory, ParameterSetName = 'Path')]
    [ValidateNotNullOrEmpty()]
    [string]$InputPath,

    [Parameter(ParameterSetName = 'ApiKey')]
    [Parameter(ParameterSetName = 'Credential')]
    [ValidatePattern('^[A-Za-z0-9_-]+$')]
    [string[]]$Site = @('default'),

    [Parameter(ParameterSetName = 'ApiKey')]
    [Parameter(ParameterSetName = 'Credential')]
    [ValidateSet('UniFiOS', 'Classic')]
    [string]$ControllerType = 'UniFiOS',

    [Parameter()]
    [ValidateRange(8, 63)]
    [int]$MinimumPskLength = 20,

    [Parameter()]
    [AllowNull()]
    [AllowEmptyCollection()]
    [object[]]$FirmwareReference,

    [Parameter(ParameterSetName = 'ApiKey')]
    [Parameter(ParameterSetName = 'Credential')]
    [switch]$SkipCertificateCheck,

    [Parameter(ParameterSetName = 'ApiKey')]
    [Parameter(ParameterSetName = 'Credential')]
    [ValidateRange(1, 600)]
    [int]$TimeoutSec = 30,

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$OutputPath
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'NetworkPostureHelper.ps1')

function Get-UniFiLiveSiteData {
    <#
    .SYNOPSIS
        Reads device, WLAN and network configuration for each site from a live controller.
    .DESCRIPTION
        Returns an object with Sites (one entry per site that could be read) and
        Warnings. A site whose device list cannot be read is skipped with a warning. A
        site whose WLAN or network list cannot be read is returned without that list, so
        the Wi-Fi checks for it come out as review.
    .PARAMETER BaseUri
        The controller's scheme and authority, for example https://unifi.example.com.
    .PARAMETER PathPrefix
        /proxy/network on a UniFi OS console, empty on a self-hosted controller.
    .PARAMETER Site
        The site names to read.
    .PARAMETER Headers
        The request headers that carry the API key or CSRF token.
    .PARAMETER WebSession
        The signed-in session, when a local account is used.
    .PARAMETER SkipCertificateCheck
        Accept the controller's certificate without validating it.
    .PARAMETER TimeoutSec
        Seconds to wait for each response.
    .EXAMPLE
        Get-UniFiLiveSiteData -BaseUri 'https://unifi.example.com' -PathPrefix '/proxy/network' -Site 'default' -Headers $headers
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [string]$BaseUri,

        [Parameter()]
        [AllowEmptyString()]
        [string]$PathPrefix = '',

        [Parameter(Mandatory)]
        [string[]]$Site,

        [Parameter()]
        [hashtable]$Headers,

        [Parameter()]
        [Microsoft.PowerShell.Commands.WebRequestSession]$WebSession,

        [Parameter()]
        [switch]$SkipCertificateCheck,

        [Parameter()]
        [int]$TimeoutSec = 30
    )

    $sites = [System.Collections.Generic.List[object]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()
    $endpoints = [ordered]@{
        devices  = 'stat/device'
        wlans    = 'rest/wlanconf'
        networks = 'rest/networkconf'
    }

    foreach ($siteName in $Site) {
        $entry = [ordered]@{ name = $siteName }
        $skipSite = $false
        foreach ($section in $endpoints.Keys) {
            $request = @{
                Uri                  = "$BaseUri$PathPrefix/api/s/$siteName/$($endpoints[$section])"
                SkipCertificateCheck = $SkipCertificateCheck
                TimeoutSec           = $TimeoutSec
            }
            if ($Headers) { $request.Headers = $Headers }
            if ($WebSession) { $request.WebSession = $WebSession }
            try {
                $response = Invoke-NetworkPostureRestGet @request
                $resultCode = [string](Get-NetworkPostureValue -InputObject $response -Name 'meta', 'rc')
                if ($resultCode -and $resultCode -ne 'ok') {
                    throw "The controller answered '$resultCode' for $($endpoints[$section])."
                }
                $entry[$section] = @(Get-NetworkPostureList -InputObject $response -Name 'data')
            }
            catch {
                $warnings.Add("Site '$siteName': $section could not be read. $($_.Exception.Message)")
                if ($section -eq 'devices') {
                    $skipSite = $true
                    break
                }
            }
        }
        if (-not $skipSite) { $sites.Add($entry) }
    }

    [PSCustomObject]@{
        Sites    = $sites.ToArray()
        Warnings = $warnings.ToArray()
    }
}

function Get-UniFiWlanSecurity {
    <#
    .SYNOPSIS
        Describes and grades the authentication and encryption of one SSID.
    .DESCRIPTION
        Returns Name, Label (for example WPA2-Enterprise), Grade and Note. The
        passphrase is read only to measure its length and is not returned.
    .PARAMETER Wlan
        One row of the controller's WLAN configuration.
    .PARAMETER MinimumPskLength
        The shortest acceptable pre-shared key.
    .EXAMPLE
        Get-UniFiWlanSecurity -Wlan $wlan -MinimumPskLength 20
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [object]$Wlan,

        [Parameter(Mandatory)]
        [int]$MinimumPskLength
    )

    $needsReview = 'review'
    $name = [string](Get-NetworkPostureValue -InputObject $Wlan -Name 'name')
    $security = ([string](Get-NetworkPostureValue -InputObject $Wlan -Name 'security')).Trim().ToLowerInvariant()
    $wpaMode = ([string](Get-NetworkPostureValue -InputObject $Wlan -Name 'wpa_mode')).Trim().ToLowerInvariant()
    $wpa3 = (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $Wlan -Name 'wpa3_support')) -eq $true
    $transition = (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $Wlan -Name 'wpa3_transition')) -eq $true
    $privateKeys = (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $Wlan -Name 'private_preshared_keys_enabled')) -eq $true

    $grade = 'pass'
    $note = ''
    $keyLengthOk = $null
    switch ($security) {
        'wpaeap' {
            $label = 'WPA2-Enterprise'
            if ($wpa3 -and $transition) { $label = 'WPA2/WPA3-Enterprise' }
            elseif ($wpa3) { $label = 'WPA3-Enterprise' }
        }
        'open' {
            $label = 'Open'
            $grade = 'fail'
            $note = 'has no encryption'
        }
        'wep' {
            $label = 'WEP'
            $grade = 'fail'
            $note = 'uses WEP'
        }
        'wpapsk' {
            $label = 'WPA2-Personal'
            if ($wpa3 -and $transition) { $label = 'WPA2/WPA3-Personal' }
            elseif ($wpa3) { $label = 'WPA3-Personal' }

            if (-not $wpa3 -and $wpaMode -in @('wpa1', 'auto')) {
                $label = 'WPA/WPA2-Personal'
                if ($wpaMode -eq 'wpa1') { $label = 'WPA-Personal' }
                $grade = 'fail'
                $note = 'allows WPA1'
            }
            else {
                # Measure the key and let it go. It is never stored or returned.
                $sharedKey = Get-NetworkPostureValue -InputObject $Wlan -Name 'x_passphrase'
                if ($sharedKey -is [string] -and $sharedKey.Length -gt 0 -and -not $privateKeys) {
                    $keyLengthOk = $sharedKey.Length -ge $MinimumPskLength
                }
                $sharedKey = $null

                if ($keyLengthOk -eq $false) {
                    $grade = 'fail'
                    $note = "uses a pre-shared key shorter than $MinimumPskLength characters"
                }
                else {
                    $grade = $needsReview
                    $note = 'uses a pre-shared key; confirm it is rotated when staff leave'
                    if ($privateKeys) { $note = 'uses per-user pre-shared keys; confirm they are revoked when staff leave' }
                }
            }
        }
        default {
            $label = 'Unknown'
            if ($security) { $label = $security }
            $grade = $needsReview
            $note = 'uses a security type the collector does not recognise'
        }
    }

    [PSCustomObject]@{
        Name        = $name
        Label       = $label
        Grade       = $grade
        Note        = $note
        KeyLengthOk = $keyLengthOk
    }
}

function Get-UniFiWlanGrade {
    <#
    .SYNOPSIS
        Grades WIFI-CORP-001 and WIFI-GUEST-001 for one site.
    .DESCRIPTION
        Returns an object with Corporate and Guest, each holding Grade, Summary,
        CurrentValue and Raw, plus EnabledCount (the number of enabled SSIDs).
    .PARAMETER SiteData
        One site: name, devices, wlans, networks.
    .PARAMETER MinimumPskLength
        The shortest acceptable pre-shared key.
    .EXAMPLE
        Get-UniFiWlanGrade -SiteData $site -MinimumPskLength 20
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [object]$SiteData,

        [Parameter(Mandatory)]
        [int]$MinimumPskLength
    )

    $needsReview = 'review'
    $siteName = [string](Get-NetworkPostureValue -InputObject $SiteData -Name 'name')

    if (-not (Test-NetworkPostureValue -InputObject $SiteData -Name 'wlans')) {
        $unread = [PSCustomObject]@{
            Grade        = $needsReview
            Summary      = 'The WLAN configuration could not be read from the controller'
            CurrentValue = 'WLAN configuration unknown'
            Raw          = [ordered]@{ site = $siteName }
        }
        return [PSCustomObject]@{ Corporate = $unread; Guest = $unread; EnabledCount = 0 }
    }

    $networksRead = Test-NetworkPostureValue -InputObject $SiteData -Name 'networks'
    $networks = @{}
    foreach ($network in @(Get-NetworkPostureList -InputObject $SiteData -Name 'networks')) {
        $networkId = [string](Get-NetworkPostureValue -InputObject $network -Name '_id')
        if ($networkId) { $networks[$networkId] = $network }
    }

    $corporate = [System.Collections.Generic.List[object]]::new()
    $guest = [System.Collections.Generic.List[object]]::new()
    foreach ($wlan in @(Get-NetworkPostureList -InputObject $SiteData -Name 'wlans')) {
        if ($null -eq $wlan) { continue }
        if ((ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $wlan -Name 'enabled')) -eq $false) { continue }
        $networkId = [string](Get-NetworkPostureValue -InputObject $wlan -Name 'networkconf_id')
        $network = $networks[$networkId]
        $purpose = ([string](Get-NetworkPostureValue -InputObject $network -Name 'purpose')).ToLowerInvariant()
        $isGuest = (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $wlan -Name 'is_guest')) -eq $true
        $row = [PSCustomObject]@{
            Wlan      = $wlan
            Name      = [string](Get-NetworkPostureValue -InputObject $wlan -Name 'name')
            NetworkId = $networkId
            Network   = $network
            Purpose   = $purpose
            IsGuest   = $isGuest
        }
        if ($isGuest -or $purpose -eq 'guest') { $guest.Add($row) } else { $corporate.Add($row) }
    }

    # ---- WIFI-CORP-001 ----
    $corporateRows = @($corporate | ForEach-Object { Get-UniFiWlanSecurity -Wlan $_.Wlan -MinimumPskLength $MinimumPskLength })
    $corporateGrade = 'pass'
    $corporateSummary = 'No corporate SSID is enabled'
    $corporateCurrent = 'No corporate SSID'
    if ($corporateRows.Count -gt 0) {
        $corporateGrade = Get-NetworkPostureStrictestGrade -Grade @($corporateRows | ForEach-Object { $_.Grade })
        $problems = @($corporateRows | Where-Object { $_.Grade -ne 'pass' } | ForEach-Object { "'$($_.Name)' $($_.Note)" })
        $corporateSummary = "All $($corporateRows.Count) corporate SSID(s) use WPA2-Enterprise or WPA3-Enterprise"
        if ($problems.Count -gt 0) { $corporateSummary = $problems -join '; ' }
        $corporateCurrent = @($corporateRows | ForEach-Object { "$($_.Name): $($_.Label)" }) -join '; '
    }
    $corporateResult = [PSCustomObject]@{
        Grade        = $corporateGrade
        Summary      = $corporateSummary
        CurrentValue = $corporateCurrent
        Raw          = [ordered]@{
            site  = $siteName
            ssids = @($corporateRows | ForEach-Object {
                    [ordered]@{
                        name              = $_.Name
                        security          = $_.Label
                        result            = $_.Grade
                        note              = $_.Note
                        keyLengthAccepted = $_.KeyLengthOk
                    }
                })
        }
    }

    # ---- WIFI-GUEST-001 ----
    $corporateNetworkIds = @($corporate | Where-Object { $_.NetworkId } | ForEach-Object { $_.NetworkId })
    $guestRows = [System.Collections.Generic.List[object]]::new()
    foreach ($row in $guest) {
        $wlan = $row.Wlan
        $vlan = $null
        if ((ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $row.Network -Name 'vlan_enabled')) -eq $true) {
            $vlan = Get-NetworkPostureValue -InputObject $row.Network -Name 'vlan'
        }
        if (-not $vlan -and (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $wlan -Name 'vlan_enabled')) -eq $true) {
            $vlan = Get-NetworkPostureValue -InputObject $wlan -Name 'vlan'
        }
        $networkIsolated = $row.Purpose -eq 'guest' -or
            (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $row.Network -Name 'network_isolation_enabled')) -eq $true
        $clientIsolation = $row.IsGuest -or
            (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $wlan -Name 'l2_isolation')) -eq $true
        $shared = $row.NetworkId -and $corporateNetworkIds -contains $row.NetworkId

        $grade = 'pass'
        $note = "is on VLAN $vlan with network and client isolation"
        if ($shared) {
            $grade = 'fail'
            $note = 'shares its network with a corporate SSID'
        }
        elseif (-not $networksRead -and -not $vlan) {
            $grade = $needsReview
            $note = 'could not be checked because the network configuration was not read'
        }
        elseif (-not $vlan) {
            $grade = 'fail'
            $note = 'is not on a dedicated VLAN'
        }
        elseif (-not $clientIsolation) {
            $grade = 'fail'
            $note = "is on VLAN $vlan but client isolation is off"
        }
        elseif (-not $networkIsolated) {
            $grade = $needsReview
            $note = "is on VLAN $vlan, but the network is not marked isolated; confirm firewall rules block it from corporate networks"
        }
        $guestRows.Add([PSCustomObject]@{
                Name            = $row.Name
                Grade           = $grade
                Note            = $note
                Vlan            = $vlan
                NetworkIsolated = [bool]$networkIsolated
                ClientIsolation = [bool]$clientIsolation
                Shared          = [bool]$shared
            })
    }
    $guestGrade = 'pass'
    $guestSummary = 'No guest SSID is enabled'
    $guestCurrent = 'No guest SSID'
    if ($guestRows.Count -gt 0) {
        $guestGrade = Get-NetworkPostureStrictestGrade -Grade @($guestRows | ForEach-Object { $_.Grade })
        $problems = @($guestRows | Where-Object { $_.Grade -ne 'pass' } | ForEach-Object { "'$($_.Name)' $($_.Note)" })
        $guestSummary = "All $($guestRows.Count) guest SSID(s) are on an isolated VLAN with client isolation"
        if ($problems.Count -gt 0) { $guestSummary = $problems -join '; ' }
        $guestCurrent = @($guestRows | ForEach-Object {
                $vlanText = 'no VLAN'
                if ($_.Vlan) { $vlanText = "VLAN $($_.Vlan)" }
                $isolationText = 'client isolation off'
                if ($_.ClientIsolation) { $isolationText = 'client isolation on' }
                "$($_.Name): $vlanText, $isolationText"
            }) -join '; '
    }
    $guestResult = [PSCustomObject]@{
        Grade        = $guestGrade
        Summary      = $guestSummary
        CurrentValue = $guestCurrent
        Raw          = [ordered]@{
            site  = $siteName
            ssids = @($guestRows | ForEach-Object {
                    [ordered]@{
                        name                    = $_.Name
                        result                  = $_.Grade
                        note                    = $_.Note
                        vlan                    = $_.Vlan
                        networkIsolated         = $_.NetworkIsolated
                        clientIsolation         = $_.ClientIsolation
                        sharedWithCorporateSsid = $_.Shared
                    }
                })
        }
    }

    [PSCustomObject]@{
        Corporate    = $corporateResult
        Guest        = $guestResult
        EnabledCount = $corporate.Count + $guest.Count
    }
}

function Get-UniFiFirmwareGrade {
    <#
    .SYNOPSIS
        Grades NET-FW-PATCH-001 for one UniFi device.
    .DESCRIPTION
        fail when the controller marks the model end of life or unsupported. Otherwise
        a matching firmware reference row decides; without one, the controller's own
        answer does: fail when it offers newer firmware, pass when it offers none,
        review when it does not say. Returns Grade, Summary, CurrentValue and Raw.
    .PARAMETER Device
        One row of the controller's device list.
    .PARAMETER FirmwareReference
        Firmware reference rows.
    .PARAMETER AsOf
        The time the data was read.
    .EXAMPLE
        Get-UniFiFirmwareGrade -Device $row -FirmwareReference $references -AsOf $asOf
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [object]$Device,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$FirmwareReference,

        [Parameter(Mandatory)]
        [datetime]$AsOf
    )

    $needsReview = 'review'
    $model = [string](Get-NetworkPostureValue -InputObject $Device -Name 'model')
    $version = ([string](Get-NetworkPostureValue -InputObject $Device -Name 'version')).Trim()
    $endOfLife = (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $Device -Name 'model_in_eol')) -eq $true
    $unsupported = (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $Device -Name 'unsupported')) -eq $true
    $upgradable = ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $Device -Name 'upgradable')
    $offered = ([string](Get-NetworkPostureValue -InputObject $Device -Name 'upgrade_to_firmware')).Trim()
    $reference = Resolve-NetworkPostureFirmwareGrade -Vendor 'Ubiquiti' -Model $model -Version $version -FirmwareReference $FirmwareReference -AsOf $AsOf

    $running = 'an unknown firmware version'
    if ($version) { $running = "firmware $version" }
    $basis = 'controller'
    if ($endOfLife -or $unsupported) {
        $grade = 'fail'
        $summary = "The controller marks model $model as end of life or unsupported (running $running)"
    }
    elseif ($reference.Matched) {
        $basis = 'firmware-reference'
        $grade = $reference.Grade
        $summary = $reference.Note
    }
    elseif ($upgradable -eq $true) {
        $grade = 'fail'
        $summary = "Running $running; the controller offers a newer version"
        if ($offered) { $summary = "Running $running; the controller offers $offered" }
    }
    elseif ($upgradable -eq $false) {
        $grade = 'pass'
        $summary = "Running $running; the controller offers no newer version"
    }
    else {
        $grade = $needsReview
        $summary = "Running $running; the controller did not say whether newer firmware is available"
    }

    $current = 'Firmware version unknown'
    if ($version) { $current = "Firmware $version" }
    [PSCustomObject]@{
        Grade        = $grade
        Summary      = $summary
        CurrentValue = $current
        Raw          = [ordered]@{
            model            = $model
            firmwareVersion  = $version
            updateAvailable  = $upgradable
            offeredVersion   = $offered
            modelEndOfLife   = $endOfLife
            modelUnsupported = $unsupported
            gradedFrom       = $basis
            latestVersion    = $reference.LatestVersion
            deviceState      = Get-NetworkPostureValue -InputObject $Device -Name 'state'
        }
    }
}

function ConvertFrom-UniFiSite {
    <#
    .SYNOPSIS
        Turns one site's data into device rows and fact rows.
    .DESCRIPTION
        Builds a fleet device row and a NET-FW-PATCH-001 fact for every adopted device,
        and a WIFI-CORP-001 and WIFI-GUEST-001 fact for every access point. A device
        that is not adopted, or has no valid MAC address, is left out. Returns Devices,
        Facts and Warnings.
    .PARAMETER SiteData
        One site: name, devices, wlans, networks.
    .PARAMETER CollectedAt
        When the data was read, as report timestamp text.
    .PARAMETER MinimumPskLength
        The shortest acceptable pre-shared key.
    .PARAMETER FirmwareReference
        Firmware reference rows.
    .EXAMPLE
        ConvertFrom-UniFiSite -SiteData $site -CollectedAt $collectedAt -MinimumPskLength 20
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [object]$SiteData,

        [Parameter(Mandatory)]
        [string]$CollectedAt,

        [Parameter(Mandatory)]
        [int]$MinimumPskLength,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$FirmwareReference
    )

    $siteName = [string](Get-NetworkPostureValue -InputObject $SiteData -Name 'name')
    $asOf = [datetime]::Parse($CollectedAt, [System.Globalization.CultureInfo]::InvariantCulture,
        [System.Globalization.DateTimeStyles]::AdjustToUniversal)
    $devices = [System.Collections.Generic.List[object]]::new()
    $facts = [System.Collections.Generic.List[object]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()
    $accessPointIds = [System.Collections.Generic.List[string]]::new()

    foreach ($row in @(Get-NetworkPostureList -InputObject $SiteData -Name 'devices')) {
        if ($null -eq $row) { continue }
        if ((ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $row -Name 'adopted')) -eq $false) { continue }
        $mac = ConvertTo-NetworkPostureMacAddress -Value (Get-NetworkPostureValue -InputObject $row -Name 'mac')
        if (-not $mac) {
            $warnings.Add("Site '$siteName': a device without a valid MAC address was skipped.")
            continue
        }
        $model = [string](Get-NetworkPostureValue -InputObject $row -Name 'model')
        $name = ([string](Get-NetworkPostureValue -InputObject $row -Name 'name')).Trim()
        if (-not $name) { $name = "$model-$($mac.Replace(':', '').Substring(6))".Trim('-') }
        $type = ([string](Get-NetworkPostureValue -InputObject $row -Name 'type')).ToLowerInvariant()
        $kind = 'network'
        if ($type -eq 'uap') { $kind = 'wireless' }

        $externalId = "unifi:$mac"
        $deviceParams = @{
            ExternalId = $externalId
            Hostname   = $name
            Kind       = $kind
            Platform   = 'unifi'
            Serial     = Get-NetworkPostureValue -InputObject $row -Name 'serial'
            MacAddress = $mac
            OsName     = 'UniFi'
            OsVersion  = Get-NetworkPostureValue -InputObject $row -Name 'version'
            Vendor     = 'Ubiquiti'
            Model      = $model
            IpAddress  = Get-NetworkPostureValue -InputObject $row -Name 'ip'
            LastSeenAt = Get-NetworkPostureValue -InputObject $row -Name 'last_seen'
        }
        $devices.Add((ConvertTo-NetworkPostureDevice @deviceParams))
        if ($kind -eq 'wireless') { $accessPointIds.Add($externalId) }

        $firmware = Get-UniFiFirmwareGrade -Device $row -FirmwareReference $FirmwareReference -AsOf $asOf
        $firmwareFact = @{
            DeviceExternalId = $externalId
            FactKind         = 'firmware'
            CheckId          = 'NET-FW-PATCH-001'
            Status           = $firmware.Grade
            Summary          = $firmware.Summary
            CurrentValue     = $firmware.CurrentValue
            ObservedAt       = $CollectedAt
            Raw              = $firmware.Raw
        }
        $facts.Add((ConvertTo-NetworkPostureFact @firmwareFact))
    }

    $wifi = Get-UniFiWlanGrade -SiteData $SiteData -MinimumPskLength $MinimumPskLength
    if ($accessPointIds.Count -eq 0) {
        if ($wifi.EnabledCount -gt 0) {
            $warnings.Add("Site '$siteName': $($wifi.EnabledCount) SSID(s) are enabled but no access point is adopted, so the Wi-Fi checks were not reported.")
        }
    }
    else {
        $checks = [ordered]@{
            'WIFI-CORP-001'  = @{ FactKind = 'wireless-encryption'; Result = $wifi.Corporate }
            'WIFI-GUEST-001' = @{ FactKind = 'custom'; Result = $wifi.Guest }
        }
        foreach ($externalId in $accessPointIds) {
            foreach ($checkId in $checks.Keys) {
                $result = $checks[$checkId].Result
                $wifiFact = @{
                    DeviceExternalId = $externalId
                    FactKind         = $checks[$checkId].FactKind
                    CheckId          = $checkId
                    Status           = $result.Grade
                    Summary          = $result.Summary
                    CurrentValue     = $result.CurrentValue
                    ObservedAt       = $CollectedAt
                    Raw              = $result.Raw
                }
                $facts.Add((ConvertTo-NetworkPostureFact @wifiFact))
            }
        }
    }

    [PSCustomObject]@{
        Devices  = $devices.ToArray()
        Facts    = $facts.ToArray()
        Warnings = $warnings.ToArray()
    }
}

# ------------------------------------------------------------------
# Read the site data
# ------------------------------------------------------------------
$warnings = [System.Collections.Generic.List[string]]::new()
$siteData = @()
$collectedAt = ConvertTo-NetworkPostureTimestamp -Value ([datetime]::UtcNow)

if ($PSCmdlet.ParameterSetName -in @('Snapshot', 'Path')) {
    $content = $InputObject
    if ($PSCmdlet.ParameterSetName -eq 'Path') { $content = Read-NetworkPostureJsonFile -Path $InputPath }
    if (-not (Test-NetworkPostureValue -InputObject $content -Name 'sites')) {
        throw 'The site data has no sites list. Expected { collectedAt, sites: [ { name, devices, wlans, networks } ] }.'
    }
    $siteData = @(Get-NetworkPostureList -InputObject $content -Name 'sites')
    $suppliedTime = ConvertTo-NetworkPostureTimestamp -Value (Get-NetworkPostureValue -InputObject $content -Name 'collectedAt')
    if ($suppliedTime) { $collectedAt = $suppliedTime }
}
else {
    Assert-NetworkPostureHttpsUri -Uri $ControllerUrl
    $baseUri = "https://$($ControllerUrl.Authority)"
    $pathPrefix = ''
    $signInPath = '/api/login'
    $signOutPath = '/api/logout'
    if ($ControllerType -eq 'UniFiOS') {
        $pathPrefix = '/proxy/network'
        $signInPath = '/api/auth/login'
        $signOutPath = '/api/auth/logout'
    }

    $read = @{
        BaseUri              = $baseUri
        PathPrefix           = $pathPrefix
        Site                 = $Site
        SkipCertificateCheck = $SkipCertificateCheck
        TimeoutSec           = $TimeoutSec
    }

    if ($PSCmdlet.ParameterSetName -eq 'ApiKey') {
        $read.Headers = @{
            'X-API-KEY' = ConvertFrom-NetworkPostureSecureString -SecureString $ApiKey
            'Accept'    = 'application/json'
        }
        $live = Get-UniFiLiveSiteData @read
    }
    else {
        $session = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
        $sessionCommon = @{
            WebSession           = $session
            SkipCertificateCheck = $SkipCertificateCheck
            TimeoutSec           = $TimeoutSec
        }
        $signIn = Invoke-NetworkPostureSessionRequest @sessionCommon -Method Post -Uri "$baseUri$signInPath" -Body @{
            username = $Credential.UserName
            password = $Credential.GetNetworkCredential().Password
        }
        $sessionHeaders = @{ 'Accept' = 'application/json' }
        $csrfToken = [string](@(Get-NetworkPostureList -InputObject $signIn.Headers -Name 'x-csrf-token') | Select-Object -First 1)
        if ($csrfToken) { $sessionHeaders['X-CSRF-Token'] = $csrfToken }
        try {
            $read.Headers = $sessionHeaders
            $read.WebSession = $session
            $live = Get-UniFiLiveSiteData @read
        }
        finally {
            try {
                $null = Invoke-NetworkPostureSessionRequest @sessionCommon -Method Post -Uri "$baseUri$signOutPath" -Headers $sessionHeaders
            }
            catch {
                $warnings.Add('The controller session could not be signed out; it will expire on its own.')
            }
        }
    }

    $siteData = @($live.Sites)
    foreach ($warning in $live.Warnings) { $warnings.Add($warning) }
}

# ------------------------------------------------------------------
# Grade it
# ------------------------------------------------------------------
$devices = [System.Collections.Generic.List[object]]::new()
$facts = [System.Collections.Generic.List[object]]::new()

foreach ($siteEntry in $siteData) {
    if ($null -eq $siteEntry) { continue }
    $converted = ConvertFrom-UniFiSite -SiteData $siteEntry -CollectedAt $collectedAt -MinimumPskLength $MinimumPskLength -FirmwareReference $FirmwareReference
    foreach ($device in $converted.Devices) { $devices.Add($device) }
    foreach ($fact in $converted.Facts) { $facts.Add($fact) }
    foreach ($warning in $converted.Warnings) { $warnings.Add($warning) }
}

$reportParams = @{
    CollectorKind = 'unifi'
    CollectedAt   = $collectedAt
    Device        = $devices.ToArray()
    Fact          = $facts.ToArray()
    Warning       = $warnings.ToArray()
}
$report = ConvertTo-NetworkPostureReport @reportParams

if ($OutputPath) {
    Export-NetworkPostureReport -InputObject $report -Path $OutputPath
}
$report
