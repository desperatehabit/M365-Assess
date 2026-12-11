<#
.SYNOPSIS
    Shared helpers for the read-only network and hypervisor posture collectors.
.DESCRIPTION
    Used by Get-HyperVPosture.ps1, Get-UniFiPosture.ps1 and Get-FirewallPosture.ps1
    (EPIC-047). The helpers turn vendor data into one report shape:

        { schemaVersion, collectorKind, collectedAt, devices[], facts[], findings[], warnings[] }

    devices[]   one row per device, in the body shape of the portal's
                POST /v1/tenants/:tenantId/fleet-devices (source = network-collector).
    facts[]     one row per device and check, in the shape of the portal's device
                fact (POST .../fleet-devices/:deviceId/facts and the facts[] of
                POST /v1/agent/checkin). deviceExternalId names the device row.
    findings[]  one row per check, rolled up across the devices in the report, in
                the shape of the findings[] of POST /v1/agent/checkin.
    warnings[]  anything the collector could not read. A check that could not be
                read is reported as review, never as pass.

    The portal keeps one fact per device and check, so a collector must emit at most
    one fact for each (device, checkId) pair. ConvertTo-NetworkPostureReport refuses a
    report that breaks this.

    Nothing here changes a device. The only HTTP verbs these helpers send are GET, and
    POST or DELETE to a fixed list of sign-in and sign-out paths. Secrets are handled
    as SecureString or PSCredential, are sent only in headers or a sign-in body, and
    never appear in a URL, an error message, verbose output or a report. Every raw and
    evidence value passes through Protect-NetworkPostureData, which drops secret-named
    fields as a second line of defence.

    Dot-source this file from a script in the same folder.
.EXAMPLE
    PS> . (Join-Path -Path $PSScriptRoot -ChildPath 'NetworkPostureHelper.ps1')
    PS> $device = ConvertTo-NetworkPostureDevice -ExternalId 'unifi:00:00:5e:00:53:10' -Hostname 'AP-Lobby' -Kind wireless -Platform unifi

    Loads the helpers and builds one device row.
#>


function Get-NetworkPostureSchemaVersion {
    <#
    .SYNOPSIS
        Returns the schema version of the network posture report.
    .DESCRIPTION
        The version is written to every report as schemaVersion. Raise it when a
        field is removed or changes meaning, so a reader can tell the shapes apart.
    .EXAMPLE
        Get-NetworkPostureSchemaVersion
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param()

    '1.0.0'
}

function Get-NetworkPostureLimit {
    <#
    .SYNOPSIS
        Returns the maximum length the portal accepts for each text field.
    .DESCRIPTION
        The portal rejects a device or fact whose text field is longer than these
        limits, so the report builders shorten values to fit.
    .EXAMPLE
        (Get-NetworkPostureLimit).summary
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param()

    @{
        hostname         = 255
        externalId       = 255
        externalName     = 255
        serial           = 200
        macAddress       = 64
        osName           = 200
        osVersion        = 200
        vendor           = 200
        model            = 200
        ipAddress        = 100
        checkId          = 64
        summary          = 1000
        currentValue     = 500
        recommendedValue = 500
    }
}

function Get-NetworkPostureCheckCatalog {
    <#
    .SYNOPSIS
        Returns the checks the network and hypervisor collectors report on.
    .DESCRIPTION
        Each checkId is a control in controls/manual-controls.json. A collector fact for
        one of these upgrades the control from manual to automated in the portal.
    .EXAMPLE
        (Get-NetworkPostureCheckCatalog)['NET-FIPS-001'].Severity
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param()

    @{
        'HYP-PATCH-001'    = @{
            Setting          = 'Hypervisor host patch recency and OS support'
            Severity         = 'High'
            RecommendedValue = 'Supported host OS with a recent update installed'
        }
        'HYP-HARDEN-001'   = @{
            Setting          = 'Hypervisor host hardening (BitLocker, firewall, roles)'
            Severity         = 'High'
            RecommendedValue = 'BitLocker on every host volume, firewall on for every profile, no workload roles on the host'
        }
        'HYP-VMSEC-001'    = @{
            Setting          = 'Virtual machine Secure Boot and virtual TPM'
            Severity         = 'Medium'
            RecommendedValue = 'Generation 2 virtual machines with Secure Boot on and a virtual TPM'
        }
        'NET-FW-PATCH-001' = @{
            Setting          = 'Network device firmware currency and vendor support'
            Severity         = 'High'
            RecommendedValue = 'Current, vendor-supported firmware on every network device'
        }
        'NET-WANMGMT-001'  = @{
            Setting          = 'Firewall management services on WAN interfaces'
            Severity         = 'High'
            RecommendedValue = 'No HTTP, HTTPS, SSH or SNMP management on any WAN interface'
        }
        'NET-MFA-001'      = @{
            Setting          = 'Multi-factor authentication for firewall administrators'
            Severity         = 'High'
            RecommendedValue = 'Every administrator account signs in with a second factor'
        }
        'NET-FIPS-001'     = @{
            Setting          = 'Firewall FIPS mode'
            Severity         = 'High'
            RecommendedValue = 'FIPS mode enabled on the perimeter firewall'
        }
        'WIFI-CORP-001'    = @{
            Setting          = 'Corporate Wi-Fi authentication and encryption'
            Severity         = 'High'
            RecommendedValue = 'WPA2-Enterprise or WPA3-Enterprise (802.1X) on every corporate SSID'
        }
        'WIFI-GUEST-001'   = @{
            Setting          = 'Guest Wi-Fi isolation'
            Severity         = 'High'
            RecommendedValue = 'Guest SSIDs on a dedicated isolated VLAN with client isolation'
        }
    }
}

function Resolve-NetworkPostureMember {
    <#
    .SYNOPSIS
        Walks a path of names into a hashtable or object and reports what it found.
    .DESCRIPTION
        Returns an object with Found and Value. Found is $false when a step of the path
        is missing or the value at the end is $null. Get-NetworkPostureValue and
        Test-NetworkPostureValue are the two ways to use it.
    .PARAMETER InputObject
        The hashtable or object to read from.
    .PARAMETER Name
        The property name, or the names of a path from the outside in.
    .EXAMPLE
        (Resolve-NetworkPostureMember -InputObject $snapshot -Name 'bitLocker').Found
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$InputObject,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string[]]$Name
    )

    $missing = [PSCustomObject]@{ Found = $false; Value = $null }
    $current = $InputObject
    foreach ($segment in $Name) {
        if ($null -eq $current) { return $missing }
        if ($current -is [System.Collections.IDictionary]) {
            $matchedKey = $null
            foreach ($key in $current.Keys) {
                if ([string]$key -ieq $segment) {
                    $matchedKey = $key
                    break
                }
            }
            if ($null -eq $matchedKey) { return $missing }
            $current = $current[$matchedKey]
        }
        else {
            $property = $current.PSObject.Properties[$segment]
            if ($null -eq $property) { return $missing }
            $current = $property.Value
        }
    }
    if ($null -eq $current) { return $missing }
    [PSCustomObject]@{ Found = $true; Value = $current }
}

function Get-NetworkPostureValue {
    <#
    .SYNOPSIS
        Reads a value from a hashtable or object by name, ignoring case.
    .DESCRIPTION
        Vendor data arrives as PSCustomObject (Invoke-RestMethod, ConvertFrom-Json) or as
        a hashtable (ConvertFrom-Json -AsHashtable, whose keys are case-sensitive). This
        reads either. Give several names to walk a path. A missing step returns $null.

        Use this for a single value: a missing one is $null, so [string] and comparisons
        behave. Use Get-NetworkPostureList to read a list.
    .PARAMETER InputObject
        The hashtable or object to read from.
    .PARAMETER Name
        The property name, or the names of a path from the outside in.
    .EXAMPLE
        Get-NetworkPostureValue -InputObject $interface -Name 'ip_assignment', 'zone'
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$InputObject,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string[]]$Name
    )

    (Resolve-NetworkPostureMember -InputObject $InputObject -Name $Name).Value
}

function Get-NetworkPostureList {
    <#
    .SYNOPSIS
        Reads a list from a hashtable or object by name, ignoring case.
    .DESCRIPTION
        Emits each item of the list, and nothing at all when the value is missing, so
        @(Get-NetworkPostureList ...) is always an array: empty for a missing value or an
        empty list, one item for a single value. A missing value and an empty list look
        the same here; use Test-NetworkPostureValue to tell them apart.
    .PARAMETER InputObject
        The hashtable or object to read from.
    .PARAMETER Name
        The property name, or the names of a path from the outside in.
    .EXAMPLE
        foreach ($volume in @(Get-NetworkPostureList -InputObject $snapshot -Name 'bitLocker')) { $volume }
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$InputObject,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string[]]$Name
    )

    $member = Resolve-NetworkPostureMember -InputObject $InputObject -Name $Name
    if ($member.Found) { $member.Value }
}

function Test-NetworkPostureValue {
    <#
    .SYNOPSIS
        Tests whether a hashtable or object has a non-null value at a name or path.
    .DESCRIPTION
        An empty list counts as present. Collectors use this to tell "the device reported
        nothing" from "this could not be read".
    .PARAMETER InputObject
        The hashtable or object to read from.
    .PARAMETER Name
        The property name, or the names of a path from the outside in.
    .EXAMPLE
        Test-NetworkPostureValue -InputObject $snapshot -Name 'bitLocker'
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$InputObject,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string[]]$Name
    )

    (Resolve-NetworkPostureMember -InputObject $InputObject -Name $Name).Found
}

function ConvertTo-NetworkPostureBoolean {
    <#
    .SYNOPSIS
        Reads a vendor flag as $true, $false, or $null when it is not a recognisable flag.
    .DESCRIPTION
        Vendors spell a flag many ways: true, 1, enable, enabled, on, yes, and their
        opposites. Anything else, including an empty value, is $null, so a caller can
        tell "off" from "not stated" and grade the second as review.
    .PARAMETER Value
        The value to read: a boolean, a number, or text such as enable, on, yes, true.
    .EXAMPLE
        ConvertTo-NetworkPostureBoolean -Value 'enable'
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Value
    )

    if ($null -eq $Value) { return $null }
    if ($Value -is [bool]) { return $Value }
    $text = ([string]$Value).Trim().ToLowerInvariant()
    if ($text -in @('true', 'enable', 'enabled', 'on', 'yes', '1')) { return $true }
    if ($text -in @('false', 'disable', 'disabled', 'off', 'no', '0')) { return $false }
    $null
}

function ConvertTo-NetworkPostureTimestamp {
    <#
    .SYNOPSIS
        Formats a date as the UTC ISO 8601 text the portal uses (2026-12-09T20:00:00.000Z).
    .DESCRIPTION
        The portal compares timestamps as text, so every timestamp in a report has to be
        in this one format. Accepts a DateTime, a DateTimeOffset, date text, or a Unix
        epoch in seconds or milliseconds. A DateTime with no time zone is read as UTC.
        Returns $null when the value is not a date.
    .PARAMETER Value
        The date to format.
    .EXAMPLE
        ConvertTo-NetworkPostureTimestamp -Value 1765310400
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Value
    )

    if ($null -eq $Value) { return $null }
    $invariant = [System.Globalization.CultureInfo]::InvariantCulture
    $utc = $null

    if ($Value -is [datetime]) {
        if ($Value.Kind -eq [System.DateTimeKind]::Unspecified) {
            $utc = [datetime]::SpecifyKind($Value, [System.DateTimeKind]::Utc)
        }
        else {
            $utc = $Value.ToUniversalTime()
        }
    }
    elseif ($Value -is [System.DateTimeOffset]) {
        $utc = $Value.UtcDateTime
    }
    else {
        $text = ([string]$Value).Trim()
        if ($text -match '^\d{9,13}$') {
            $number = [long]$text
            if ($text.Length -gt 10) {
                $utc = [System.DateTimeOffset]::FromUnixTimeMilliseconds($number).UtcDateTime
            }
            else {
                $utc = [System.DateTimeOffset]::FromUnixTimeSeconds($number).UtcDateTime
            }
        }
        elseif ($text.Length -gt 0) {
            $parsed = [System.DateTimeOffset]::MinValue
            $styles = [System.Globalization.DateTimeStyles]::AssumeUniversal
            if ([System.DateTimeOffset]::TryParse($text, $invariant, $styles, [ref]$parsed)) {
                $utc = $parsed.UtcDateTime
            }
        }
    }

    if ($null -eq $utc) { return $null }
    $utc.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", $invariant)
}

function ConvertTo-NetworkPostureMacAddress {
    <#
    .SYNOPSIS
        Formats a MAC address as lowercase colon-separated text, the form the portal matches on.
    .DESCRIPTION
        Accepts colon, hyphen, dot or unseparated notation in either case. The portal
        matches devices on this exact form, so every collector formats through here.
    .PARAMETER Value
        A MAC address in any common notation. Returns $null when it is not 12 hex digits.
    .EXAMPLE
        ConvertTo-NetworkPostureMacAddress -Value '00-15-5D-00-00-01'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Value
    )

    if ($null -eq $Value) { return $null }
    $hex = ([string]$Value) -replace '[^0-9A-Fa-f]', ''
    if ($hex.Length -ne 12) { return $null }
    $hex = $hex.ToLowerInvariant()
    $pairs = foreach ($index in 0..5) { $hex.Substring($index * 2, 2) }
    $pairs -join ':'
}

function Limit-NetworkPostureText {
    <#
    .SYNOPSIS
        Trims text and shortens it to a maximum length. Returns $null for empty text.
    .DESCRIPTION
        The portal rejects a field that is longer than its limit, so every text field
        of a device or fact row is cut to the limit in Get-NetworkPostureLimit first.
    .PARAMETER Text
        The text to shorten.
    .PARAMETER MaxLength
        The longest text to return. Longer text ends in an ellipsis.
    .EXAMPLE
        Limit-NetworkPostureText -Text $summary -MaxLength 1000
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Text,

        [Parameter(Mandatory)]
        [ValidateRange(4, 100000)]
        [int]$MaxLength
    )

    if ($null -eq $Text) { return $null }
    $value = ([string]$Text).Trim()
    if ($value.Length -eq 0) { return $null }
    if ($value.Length -gt $MaxLength) {
        $value = $value.Substring(0, $MaxLength - 3) + '...'
    }
    $value
}

function Test-NetworkPostureSecretName {
    <#
    .SYNOPSIS
        Tests whether a field name suggests the field holds a secret.
    .DESCRIPTION
        Matches passwords, passphrases, shared secrets, pre-shared keys, private keys,
        tokens, API keys, SNMP communities, credentials, cookies and embedded VPN client
        configurations. Every UniFi field that starts with x_ is a secret by that
        product's convention.
    .PARAMETER Name
        The field name to test.
    .EXAMPLE
        Test-NetworkPostureSecretName -Name 'x_passphrase'
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$Name
    )

    $pattern = '(?i)(pass(word|wd|phrase|code)|^pass$|secret|psk|pre[-_ ]?shared|priv(ate)?[-_ ]?key|' +
        'token|api[-_ ]?key|^key$|md5[-_ ]?key|community|credential|cookie|pwd|^x_|' +
        'configuration_file|openvpn_configuration)'
    $Name -match $pattern
}

function Protect-NetworkPostureData {
    <#
    .SYNOPSIS
        Returns a copy of a value with every secret-named field removed.
    .DESCRIPTION
        Walks hashtables, objects and arrays. A field whose name looks like a secret
        (see Test-NetworkPostureSecretName) is dropped. Text that is a FortiGate
        encrypted secret (ENC ...), a SecureString and a PSCredential are replaced with
        [redacted]. Dates become ISO 8601 text. Anything nested deeper than 12 levels is
        dropped. The result is made of ordered dictionaries, arrays and scalars, ready
        for ConvertTo-Json.
    .PARAMETER InputObject
        The value to copy.
    .PARAMETER Depth
        The current nesting depth. Callers leave this at 0.
    .EXAMPLE
        Protect-NetworkPostureData -InputObject $wlan
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$InputObject,

        [Parameter()]
        [int]$Depth = 0
    )

    if ($null -eq $InputObject) { return $null }
    if ($Depth -gt 12) { return $null }

    if ($InputObject -is [securestring] -or $InputObject -is [pscredential]) { return '[redacted]' }
    if ($InputObject -is [string]) {
        if ($InputObject -match '^\s*ENC\s') { return '[redacted]' }
        return $InputObject
    }
    if ($InputObject -is [bool] -or $InputObject -is [System.ValueType] -and $InputObject.GetType().IsPrimitive) {
        return $InputObject
    }
    if ($InputObject -is [decimal]) { return $InputObject }
    if ($InputObject -is [datetime] -or $InputObject -is [System.DateTimeOffset]) {
        return (ConvertTo-NetworkPostureTimestamp -Value $InputObject)
    }
    if ($InputObject -is [enum]) { return [string]$InputObject }

    if ($InputObject -is [System.Collections.IDictionary]) {
        $copy = [ordered]@{}
        foreach ($key in $InputObject.Keys) {
            $name = [string]$key
            if (Test-NetworkPostureSecretName -Name $name) { continue }
            $copy[$name] = Protect-NetworkPostureData -InputObject $InputObject[$key] -Depth ($Depth + 1)
        }
        return $copy
    }

    if ($InputObject -is [System.Collections.IEnumerable]) {
        $items = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $InputObject) {
            $items.Add((Protect-NetworkPostureData -InputObject $item -Depth ($Depth + 1)))
        }
        return , $items.ToArray()
    }

    if ($InputObject -is [System.Management.Automation.PSCustomObject]) {
        $copy = [ordered]@{}
        foreach ($property in $InputObject.PSObject.Properties) {
            if (Test-NetworkPostureSecretName -Name $property.Name) { continue }
            $copy[$property.Name] = Protect-NetworkPostureData -InputObject $property.Value -Depth ($Depth + 1)
        }
        return $copy
    }

    [string]$InputObject
}

function ConvertTo-NetworkPostureDevice {
    <#
    .SYNOPSIS
        Builds one device row of a network posture report.
    .DESCRIPTION
        The row is the body of the portal's POST /v1/tenants/:tenantId/fleet-devices,
        with source = network-collector. The portal matches a device on (source,
        externalId), then serial, then MAC address, so ExternalId must be stable between
        runs. Put the firmware version in OsVersion: the portal compares it with its
        firmware reference for the device's Vendor and Model.
    .PARAMETER ExternalId
        A stable id for the device, for example unifi:<mac> or fortigate:<serial>.
    .PARAMETER Hostname
        The device name.
    .PARAMETER Kind
        The portal device kind.
    .PARAMETER Platform
        The portal device platform.
    .PARAMETER Serial
        The serial number.
    .PARAMETER MacAddress
        The MAC address, in any notation.
    .PARAMETER OsName
        The operating system or firmware family, for example FortiOS.
    .PARAMETER OsVersion
        The operating system or firmware version.
    .PARAMETER Vendor
        The manufacturer.
    .PARAMETER Model
        The model.
    .PARAMETER IpAddress
        The management IP address.
    .PARAMETER LastSeenAt
        When the device was last seen.
    .EXAMPLE
        ConvertTo-NetworkPostureDevice -ExternalId 'fortigate:fgt60f0000000001' -Hostname 'fw-hq' -Kind network -Platform fortigate
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$ExternalId,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Hostname,

        [Parameter(Mandatory)]
        [ValidateSet('workstation', 'server', 'hypervisor', 'network', 'wireless', 'other')]
        [string]$Kind,

        [Parameter(Mandatory)]
        [ValidateSet('windows', 'macos', 'linux', 'vmware-esxi', 'hyper-v', 'sonicwall', 'fortigate', 'cisco', 'unifi', 'aruba', 'other')]
        [string]$Platform,

        [Parameter()]
        [AllowNull()]
        [object]$Serial,

        [Parameter()]
        [AllowNull()]
        [object]$MacAddress,

        [Parameter()]
        [AllowNull()]
        [object]$OsName,

        [Parameter()]
        [AllowNull()]
        [object]$OsVersion,

        [Parameter()]
        [AllowNull()]
        [object]$Vendor,

        [Parameter()]
        [AllowNull()]
        [object]$Model,

        [Parameter()]
        [AllowNull()]
        [object]$IpAddress,

        [Parameter()]
        [AllowNull()]
        [object]$LastSeenAt
    )

    $limit = Get-NetworkPostureLimit
    $name = Limit-NetworkPostureText -Text $Hostname -MaxLength $limit.hostname
    [ordered]@{
        externalId   = Limit-NetworkPostureText -Text $ExternalId -MaxLength $limit.externalId
        source       = 'network-collector'
        kind         = $Kind
        platform     = $Platform
        hostname     = $name
        externalName = $name
        serial       = Limit-NetworkPostureText -Text $Serial -MaxLength $limit.serial
        macAddress   = ConvertTo-NetworkPostureMacAddress -Value $MacAddress
        osName       = Limit-NetworkPostureText -Text $OsName -MaxLength $limit.osName
        osVersion    = Limit-NetworkPostureText -Text $OsVersion -MaxLength $limit.osVersion
        vendor       = Limit-NetworkPostureText -Text $Vendor -MaxLength $limit.vendor
        model        = Limit-NetworkPostureText -Text $Model -MaxLength $limit.model
        ipAddress    = Limit-NetworkPostureText -Text $IpAddress -MaxLength $limit.ipAddress
        lastSeenAt   = ConvertTo-NetworkPostureTimestamp -Value $LastSeenAt
    }
}

function ConvertTo-NetworkPostureFact {
    <#
    .SYNOPSIS
        Builds one fact row of a network posture report.
    .DESCRIPTION
        A fact is one check result for one device. Emit at most one fact for each
        device and checkId: the portal keeps a single fact per pair. Raw is copied
        through Protect-NetworkPostureData, so secret-named fields never reach the report.
    .PARAMETER DeviceExternalId
        The externalId of the device row this fact belongs to.
    .PARAMETER FactKind
        The portal fact kind.
    .PARAMETER CheckId
        The control the fact answers, from Get-NetworkPostureCheckCatalog.
    .PARAMETER Status
        pass, fail, warning, review or unknown.
    .PARAMETER Summary
        One sentence describing what was found.
    .PARAMETER CurrentValue
        The observed value.
    .PARAMETER RecommendedValue
        The expected value. Defaults to the catalog's recommended value for the check.
    .PARAMETER ObservedAt
        When the value was read.
    .PARAMETER Raw
        Supporting detail for the fact.
    .EXAMPLE
        ConvertTo-NetworkPostureFact -DeviceExternalId $device.externalId -FactKind firmware -CheckId 'NET-FW-PATCH-001' -Status pass -Summary 'Firmware is current' -ObservedAt $collectedAt
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$DeviceExternalId,

        [Parameter(Mandatory)]
        [ValidateSet('os-patch', 'disk-encryption', 'av-edr', 'firewall', 'local-admins', 'ssh-hardening', 'firmware',
            'support-status', 'management-exposure', 'config-backup', 'hypervisor-patching', 'wireless-encryption', 'custom')]
        [string]$FactKind,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$CheckId,

        [Parameter(Mandatory)]
        [ValidateSet('pass', 'fail', 'warning', 'review', 'unknown')]
        [string]$Status,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Summary,

        [Parameter()]
        [AllowNull()]
        [object]$CurrentValue,

        [Parameter()]
        [AllowNull()]
        [object]$RecommendedValue,

        [Parameter(Mandatory)]
        [AllowNull()]
        [object]$ObservedAt,

        [Parameter()]
        [AllowNull()]
        [object]$Raw
    )

    $catalog = Get-NetworkPostureCheckCatalog
    $id = $CheckId.Trim().ToUpperInvariant()
    if (-not $catalog.ContainsKey($id)) {
        throw "Check '$CheckId' is not in the network posture check catalog."
    }
    $limit = Get-NetworkPostureLimit
    $recommended = $RecommendedValue
    if ($null -eq $recommended) { $recommended = $catalog[$id].RecommendedValue }
    $observed = ConvertTo-NetworkPostureTimestamp -Value $ObservedAt
    if ($null -eq $observed) { throw "Fact for '$id' has no valid ObservedAt." }

    $detail = Protect-NetworkPostureData -InputObject $Raw
    if ($detail -isnot [System.Collections.IDictionary]) { $detail = [ordered]@{} }

    [ordered]@{
        deviceExternalId = $DeviceExternalId
        factKind         = $FactKind
        checkId          = $id
        status           = $Status.ToLowerInvariant()
        summary          = Limit-NetworkPostureText -Text $Summary -MaxLength $limit.summary
        currentValue     = Limit-NetworkPostureText -Text $CurrentValue -MaxLength $limit.currentValue
        recommendedValue = Limit-NetworkPostureText -Text $recommended -MaxLength $limit.recommendedValue
        source           = 'network-collector'
        observedAt       = $observed
        raw              = $detail
    }
}

function Get-NetworkPostureStrictestGrade {
    <#
    .SYNOPSIS
        Returns the strictest of several fact statuses: fail, then warning, then review, then pass.
    .DESCRIPTION
        unknown counts as review. No statuses at all returns review: nothing was checked.
    .PARAMETER Grade
        The statuses to combine.
    .EXAMPLE
        Get-NetworkPostureStrictestGrade -Grade 'pass', 'warning'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [string[]]$Grade
    )

    $grades = @($Grade | Where-Object { $_ } | ForEach-Object { $_.ToLowerInvariant() })
    $needsReview = 'review'
    if ($grades.Count -eq 0) { return $needsReview }
    if ($grades -contains 'fail') { return 'fail' }
    if ($grades -contains 'warning') { return 'warning' }
    if ($grades -contains 'review' -or $grades -contains 'unknown') { return $needsReview }
    'pass'
}

function Get-NetworkPostureFinding {
    <#
    .SYNOPSIS
        Rolls facts up to one finding per check, across every device in the report.
    .DESCRIPTION
        The finding's status is the strictest fact status for the check. Feed a control
        rollup from these rows, not from the facts: a checkId appears once here and once
        per device in the facts. Wrap the call in @( ) to get an array.
    .PARAMETER Fact
        Fact rows from ConvertTo-NetworkPostureFact.
    .PARAMETER Device
        Device rows from ConvertTo-NetworkPostureDevice, used to name devices in the finding.
    .PARAMETER CollectorKind
        The collector that produced the facts.
    .EXAMPLE
        Get-NetworkPostureFinding -Fact $facts -Device $devices -CollectorKind unifi
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$Fact,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$Device,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$CollectorKind
    )

    $catalog = Get-NetworkPostureCheckCatalog
    $limit = Get-NetworkPostureLimit
    $titles = @{ pass = 'Pass'; fail = 'Fail'; warning = 'Warning'; review = 'Review' }
    $hostnames = @{}
    foreach ($row in @($Device)) {
        if ($null -ne $row) { $hostnames[[string]$row.externalId] = [string]$row.hostname }
    }

    $byCheck = [ordered]@{}
    foreach ($row in @($Fact | Where-Object { $null -ne $_ } | Sort-Object -Property { $_.checkId }, { $_.deviceExternalId })) {
        $id = [string]$row.checkId
        if (-not $byCheck.Contains($id)) { $byCheck[$id] = [System.Collections.Generic.List[object]]::new() }
        $byCheck[$id].Add($row)
    }

    $findings = [System.Collections.Generic.List[object]]::new()
    foreach ($id in $byCheck.Keys) {
        $rows = $byCheck[$id]
        $grade = Get-NetworkPostureStrictestGrade -Grade @($rows | ForEach-Object { $_.status })
        $passing = @($rows | Where-Object { $_.status -eq 'pass' }).Count
        $failing = @($rows | Where-Object { $_.status -eq 'fail' }).Count
        $warning = @($rows | Where-Object { $_.status -eq 'warning' }).Count
        $review = $rows.Count - $passing - $failing - $warning

        $parts = [System.Collections.Generic.List[string]]::new()
        $parts.Add("$passing/$($rows.Count) device(s) passing")
        if ($failing -gt 0) { $parts.Add("$failing failing") }
        if ($warning -gt 0) { $parts.Add("$warning warning") }
        if ($review -gt 0) { $parts.Add("$review to review") }
        $samples = @($rows | Where-Object { $_.status -ne 'pass' } | Select-Object -First 3 | ForEach-Object {
                $name = $hostnames[[string]$_.deviceExternalId]
                if (-not $name) { $name = [string]$_.deviceExternalId }
                "${name}: $($_.summary)"
            })
        $current = $parts -join ', '
        if ($samples.Count -gt 0) { $current = "$current ($($samples -join '; '))" }

        $deviceDetail = @($rows | Select-Object -First 50 | ForEach-Object {
                [ordered]@{
                    deviceExternalId = [string]$_.deviceExternalId
                    hostname         = $hostnames[[string]$_.deviceExternalId]
                    status           = [string]$_.status
                    summary          = [string]$_.summary
                }
            })

        $findings.Add([ordered]@{
                checkId          = $id
                status           = $titles[$grade]
                setting          = $catalog[$id].Setting
                currentValue     = Limit-NetworkPostureText -Text $current -MaxLength $limit.currentValue
                recommendedValue = $catalog[$id].RecommendedValue
                severity         = $catalog[$id].Severity
                evidence         = [ordered]@{
                    collectorKind  = $CollectorKind
                    deviceCount    = $rows.Count
                    passingDevices = $passing
                    failingDevices = $failing
                    warningDevices = $warning
                    reviewDevices  = $review
                    devicesListed  = $deviceDetail.Count
                    devices        = $deviceDetail
                }
            })
    }
    $findings.ToArray()
}

function ConvertTo-NetworkPostureReport {
    <#
    .SYNOPSIS
        Assembles devices and facts into a network posture report and adds the findings.
    .DESCRIPTION
        Refuses a report with two devices sharing an externalId, a fact that names no
        device row, or two facts for the same device and check. Those are collector bugs,
        and the portal would silently keep only one of the rows.
    .PARAMETER CollectorKind
        The collector that produced the report.
    .PARAMETER CollectedAt
        When the data was read.
    .PARAMETER Device
        Device rows from ConvertTo-NetworkPostureDevice.
    .PARAMETER Fact
        Fact rows from ConvertTo-NetworkPostureFact.
    .PARAMETER Warning
        Anything the collector could not read.
    .EXAMPLE
        ConvertTo-NetworkPostureReport -CollectorKind unifi -CollectedAt (Get-Date) -Device $devices -Fact $facts
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('hyper-v', 'unifi', 'sonicwall', 'fortigate')]
        [string]$CollectorKind,

        [Parameter(Mandatory)]
        [ValidateNotNull()]
        [object]$CollectedAt,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$Device,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$Fact,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [string[]]$Warning
    )

    $collected = ConvertTo-NetworkPostureTimestamp -Value $CollectedAt
    if ($null -eq $collected) { throw 'CollectedAt is not a valid date.' }

    $devices = @($Device | Where-Object { $null -ne $_ })
    $facts = @($Fact | Where-Object { $null -ne $_ })

    $deviceIds = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($row in $devices) {
        if (-not $deviceIds.Add([string]$row.externalId)) {
            throw "Two devices share the externalId '$($row.externalId)'."
        }
    }
    $factKeys = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($row in $facts) {
        if (-not $deviceIds.Contains([string]$row.deviceExternalId)) {
            throw "Fact '$($row.checkId)' names device '$($row.deviceExternalId)', which is not in the report."
        }
        if (-not $factKeys.Add("$($row.deviceExternalId)|$($row.checkId)")) {
            throw "Device '$($row.deviceExternalId)' has more than one fact for '$($row.checkId)'."
        }
    }

    $findings = @(Get-NetworkPostureFinding -Fact $facts -Device $devices -CollectorKind $CollectorKind)
    $warnings = @($Warning | Where-Object { $_ } | ForEach-Object { Limit-NetworkPostureText -Text $_ -MaxLength 1000 })

    [PSCustomObject][ordered]@{
        schemaVersion = Get-NetworkPostureSchemaVersion
        collectorKind = $CollectorKind
        collectedAt   = $collected
        devices       = $devices
        facts         = $facts
        findings      = $findings
        warnings      = $warnings
    }
}

function Export-NetworkPostureReport {
    <#
    .SYNOPSIS
        Writes a network posture report, or a collector snapshot, to a JSON file.
    .DESCRIPTION
        Writes UTF-8 without a byte order mark, to a depth that keeps the raw and
        evidence values whole. The only place the collectors write a file.
    .PARAMETER InputObject
        The report or snapshot to write.
    .PARAMETER Path
        The file to write. An existing file is replaced.
    .EXAMPLE
        Export-NetworkPostureReport -InputObject $report -Path '.\unifi-posture.json'
    #>
    [CmdletBinding()]
    [OutputType([void])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNull()]
        [object]$InputObject,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    $json = ConvertTo-Json -InputObject $InputObject -Depth 20
    $resolved = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
    [System.IO.File]::WriteAllText($resolved, $json, [System.Text.UTF8Encoding]::new($false))
}

function Read-NetworkPostureJsonFile {
    <#
    .SYNOPSIS
        Reads a JSON file into hashtables.
    .DESCRIPTION
        A file whose top level is a list comes back the way any PowerShell command
        returns one: wrap the call in @( ) to get an array.
    .PARAMETER Path
        The JSON file to read.
    .EXAMPLE
        Read-NetworkPostureJsonFile -Path '.\hyperv-snapshot.json'
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "File not found: $Path"
    }
    $text = Get-Content -LiteralPath $Path -Raw -Encoding utf8
    try {
        ConvertFrom-Json -InputObject $text -AsHashtable -Depth 64
    }
    catch {
        throw "File '$Path' is not valid JSON: $($_.Exception.Message)"
    }
}

function Compare-NetworkPostureVersion {
    <#
    .SYNOPSIS
        Compares two firmware version strings. Returns -1, 0 or 1.
    .DESCRIPTION
        The same comparison the portal uses: the versions are split on anything that is
        not a letter or digit, numeric parts compare as numbers, other parts compare as
        text, and a missing part counts as 0. So 7.0.1-5050 is older than 7.1.3-7015.
    .PARAMETER Current
        The version the device runs.
    .PARAMETER Reference
        The version to compare against.
    .EXAMPLE
        Compare-NetworkPostureVersion -Current '7.0.1-5050' -Reference '7.1.3-7015'
    #>
    [CmdletBinding()]
    [OutputType([int])]
    param(
        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$Current,

        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$Reference
    )

    $left = @($Current.Trim() -split '[^0-9A-Za-z]+' | Where-Object { $_ })
    $right = @($Reference.Trim() -split '[^0-9A-Za-z]+' | Where-Object { $_ })
    $count = [Math]::Max($left.Count, $right.Count)
    for ($index = 0; $index -lt $count; $index++) {
        $a = '0'
        $b = '0'
        if ($index -lt $left.Count) { $a = $left[$index] }
        if ($index -lt $right.Count) { $b = $right[$index] }
        if ($a -match '^\d+$' -and $b -match '^\d+$') {
            $na = [decimal]$a
            $nb = [decimal]$b
            if ($na -lt $nb) { return -1 }
            if ($na -gt $nb) { return 1 }
        }
        elseif ($a -cne $b) {
            $order = [string]::Compare($a, $b, [System.StringComparison]::OrdinalIgnoreCase)
            if ($order -lt 0) { return -1 }
            if ($order -gt 0) { return 1 }
        }
    }
    0
}

function Resolve-NetworkPostureFirmwareGrade {
    <#
    .SYNOPSIS
        Grades a device's firmware against an operator-maintained firmware reference.
    .DESCRIPTION
        A reference is a row with vendor, model, latestVersion, endOfSupportAt and
        verifiedAt, the shape of the portal's firmware references
        (GET /v1/network/firmware-references). Vendor and model match ignoring case.

            no matching reference          review  (nothing to compare with)
            reference verified > 90 days   review  (a stale reference never passes)
            end of support reached         fail
            version older than latest      fail
            otherwise                      pass

        Returns Matched (whether a reference row was found), Grade, Note, LatestVersion
        and EndOfSupportAt.
    .PARAMETER Vendor
        The device manufacturer.
    .PARAMETER Model
        The device model.
    .PARAMETER Version
        The firmware version the device runs.
    .PARAMETER FirmwareReference
        The reference rows.
    .PARAMETER AsOf
        The date to evaluate against.
    .PARAMETER MaxReferenceAgeDays
        How old a reference's verifiedAt may be before it is treated as stale.
    .EXAMPLE
        Resolve-NetworkPostureFirmwareGrade -Vendor 'SonicWall' -Model 'TZ 370' -Version '7.0.1-5145' -FirmwareReference $references -AsOf (Get-Date)
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyString()]
        [string]$Vendor,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyString()]
        [string]$Model,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyString()]
        [string]$Version,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$FirmwareReference,

        [Parameter(Mandatory)]
        [datetime]$AsOf,

        [Parameter()]
        [ValidateRange(1, 3650)]
        [int]$MaxReferenceAgeDays = 90
    )

    $needsReview = 'review'
    $vendorKey = ([string]$Vendor).Trim()
    $modelKey = ([string]$Model).Trim()
    $running = ([string]$Version).Trim()
    $asOfText = ConvertTo-NetworkPostureTimestamp -Value $AsOf

    $reference = $null
    if ($vendorKey -and $modelKey) {
        foreach ($row in @($FirmwareReference)) {
            if ($null -eq $row) { continue }
            $rowVendor = ([string](Get-NetworkPostureValue -InputObject $row -Name 'vendor')).Trim()
            $rowModel = ([string](Get-NetworkPostureValue -InputObject $row -Name 'model')).Trim()
            if ($rowVendor -ieq $vendorKey -and $rowModel -ieq $modelKey) {
                $reference = $row
                break
            }
        }
    }

    if ($null -eq $reference) {
        $note = 'No firmware reference for this vendor and model, so the version could not be compared'
        if ($running) { $note = "Running $running; no firmware reference for $vendorKey $modelKey to compare with" }
        return [PSCustomObject]@{ Matched = $false; Grade = $needsReview; Note = $note; LatestVersion = $null; EndOfSupportAt = $null }
    }

    $latest = ([string](Get-NetworkPostureValue -InputObject $reference -Name 'latestVersion')).Trim()
    $endOfSupport = ConvertTo-NetworkPostureTimestamp -Value (Get-NetworkPostureValue -InputObject $reference -Name 'endOfSupportAt')
    $verified = ConvertTo-NetworkPostureTimestamp -Value (Get-NetworkPostureValue -InputObject $reference -Name 'verifiedAt')
    $result = [ordered]@{ Matched = $true; Grade = 'pass'; Note = ''; LatestVersion = $latest; EndOfSupportAt = $endOfSupport }

    $referenceAge = $null
    if ($verified) {
        $referenceAge = ($AsOf.ToUniversalTime() - [datetime]::Parse($verified, [System.Globalization.CultureInfo]::InvariantCulture,
                [System.Globalization.DateTimeStyles]::AdjustToUniversal)).TotalDays
    }
    if ($null -eq $referenceAge -or $referenceAge -gt $MaxReferenceAgeDays) {
        $result.Grade = $needsReview
        $result.Note = "The firmware reference for $vendorKey $modelKey has not been verified in the last $MaxReferenceAgeDays days"
    }
    elseif ($endOfSupport -and $endOfSupport -le $asOfText) {
        $result.Grade = 'fail'
        $result.Note = "$vendorKey $modelKey reached end of support on $($endOfSupport.Substring(0, 10))"
    }
    elseif (-not $running) {
        $result.Grade = $needsReview
        $result.Note = "The latest version is $latest, but the device's firmware version is not known"
    }
    elseif (-not $latest) {
        $result.Grade = $needsReview
        $result.Note = "The firmware reference for $vendorKey $modelKey has no latest version"
    }
    elseif ((Compare-NetworkPostureVersion -Current $running -Reference $latest) -lt 0) {
        $result.Grade = 'fail'
        $result.Note = "Running $running; the latest version is $latest"
    }
    else {
        $result.Note = "Running $running; the latest version is $latest"
    }
    [PSCustomObject]$result
}

function ConvertFrom-NetworkPostureSecureString {
    <#
    .SYNOPSIS
        Returns the plain text of a SecureString, for an HTTP header or a sign-in body.
    .DESCRIPTION
        Call this at the point of use and do not keep the result in a script-scope
        variable, a report, or any output stream.
    .PARAMETER SecureString
        The SecureString to read.
    .EXAMPLE
        ConvertFrom-NetworkPostureSecureString -SecureString $ApiKey
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNull()]
        [securestring]$SecureString
    )

    [System.Net.NetworkCredential]::new('', $SecureString).Password
}

function Get-NetworkPostureRequestError {
    <#
    .SYNOPSIS
        Describes a failed HTTP request without repeating headers, the query string or the body.
    .DESCRIPTION
        Returns the method, the scheme, host and path, and the HTTP status code when
        there is one, otherwise the exception type. The exception message itself is
        never used: a device can echo a key, token or password back in it.
    .PARAMETER Method
        The HTTP method that was sent.
    .PARAMETER Uri
        The address that was called.
    .PARAMETER ErrorRecord
        The error Invoke-RestMethod raised.
    .EXAMPLE
        Get-NetworkPostureRequestError -Method GET -Uri $uri -ErrorRecord $_
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [string]$Method,

        [Parameter(Mandatory)]
        [uri]$Uri,

        [Parameter(Mandatory)]
        [System.Management.Automation.ErrorRecord]$ErrorRecord
    )

    $target = "$($Uri.Scheme)://$($Uri.Authority)$($Uri.AbsolutePath)"
    $statusCode = $null
    $response = Get-NetworkPostureValue -InputObject $ErrorRecord.Exception -Name 'Response'
    if ($null -ne $response) {
        $statusCode = Get-NetworkPostureValue -InputObject $response -Name 'StatusCode'
    }
    if ($null -ne $statusCode) {
        return "$($Method.ToUpperInvariant()) $target failed with HTTP $([int]$statusCode) ($statusCode)."
    }
    "$($Method.ToUpperInvariant()) $target failed: $($ErrorRecord.Exception.GetType().Name)."
}

function Assert-NetworkPostureHttpsUri {
    <#
    .SYNOPSIS
        Throws unless an address is an absolute https address with no user info.
    .DESCRIPTION
        Credentials and API keys are only ever sent over TLS, and never inside the URL.
    .PARAMETER Uri
        The address to check.
    .EXAMPLE
        Assert-NetworkPostureHttpsUri -Uri $uri
    #>
    [CmdletBinding()]
    [OutputType([void])]
    param(
        [Parameter(Mandatory)]
        [uri]$Uri
    )

    if (-not $Uri.IsAbsoluteUri -or $Uri.Scheme -ne 'https') {
        throw "Only https addresses are supported. '$($Uri.OriginalString -replace '\?.*$', '')' is not one."
    }
    if ($Uri.UserInfo) {
        throw 'Do not put credentials in the address. Pass them as a credential or API key parameter.'
    }
}

function Invoke-NetworkPostureRestGet {
    <#
    .SYNOPSIS
        Sends one HTTPS GET request and returns the parsed response.
    .DESCRIPTION
        The only way the collectors read from a device. It cannot send any other verb.
        A failure is reported by method, host, path and status code only.
    .PARAMETER Uri
        The https address to read.
    .PARAMETER Headers
        Request headers, such as an API key header.
    .PARAMETER Token
        A bearer token, sent in the Authorization header.
    .PARAMETER WebSession
        A signed-in session from Invoke-NetworkPostureSessionRequest.
    .PARAMETER SkipCertificateCheck
        Accept a certificate that does not validate, such as a device's self-signed one.
    .PARAMETER TimeoutSec
        Seconds to wait for the response.
    .EXAMPLE
        Invoke-NetworkPostureRestGet -Uri 'https://fw.example.com/api/v2/monitor/system/status' -Token $ApiToken
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter(Mandatory)]
        [uri]$Uri,

        [Parameter()]
        [hashtable]$Headers,

        [Parameter()]
        [securestring]$Token,

        [Parameter()]
        [Microsoft.PowerShell.Commands.WebRequestSession]$WebSession,

        [Parameter()]
        [switch]$SkipCertificateCheck,

        [Parameter()]
        [ValidateRange(1, 600)]
        [int]$TimeoutSec = 30
    )

    Assert-NetworkPostureHttpsUri -Uri $Uri
    $request = @{
        Method      = 'Get'
        Uri         = $Uri
        TimeoutSec  = $TimeoutSec
        ErrorAction = 'Stop'
    }
    if ($Headers) { $request.Headers = $Headers }
    if ($Token) {
        $request.Authentication = 'Bearer'
        $request.Token = $Token
    }
    if ($WebSession) { $request.WebSession = $WebSession }
    if ($SkipCertificateCheck) { $request.SkipCertificateCheck = $true }

    try {
        Invoke-RestMethod @request
    }
    catch {
        throw (Get-NetworkPostureRequestError -Method 'GET' -Uri $Uri -ErrorRecord $_)
    }
}

function Invoke-NetworkPostureSessionRequest {
    <#
    .SYNOPSIS
        Signs in to, or out of, a device's API. The only non-GET requests a collector sends.
    .DESCRIPTION
        Some devices issue a session instead of accepting an API key. This sends the
        sign-in POST or the sign-out POST or DELETE, and nothing else: the path must be
        one of the fixed sign-in and sign-out paths below, so this cannot be used to
        change a device.

            /api/auth/login   /api/auth/logout    UniFi OS console
            /api/login        /api/logout         UniFi Network, self-hosted
            /api/sonicos/auth                     SonicOS

        Returns an object with Body (the parsed response) and Headers (the response
        headers, which carry the UniFi OS CSRF token).
    .PARAMETER Method
        Post or Delete.
    .PARAMETER Uri
        The https sign-in or sign-out address.
    .PARAMETER Body
        The sign-in body, sent as JSON.
    .PARAMETER Credential
        A credential to send as HTTP Basic authentication.
    .PARAMETER Headers
        Extra request headers.
    .PARAMETER WebSession
        The session that receives, or carries, the session cookie.
    .PARAMETER SkipCertificateCheck
        Accept a certificate that does not validate, such as a device's self-signed one.
    .PARAMETER TimeoutSec
        Seconds to wait for the response.
    .EXAMPLE
        Invoke-NetworkPostureSessionRequest -Method Post -Uri 'https://fw.example.com/api/sonicos/auth' -Credential $Credential -WebSession $session
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('Post', 'Delete')]
        [string]$Method,

        [Parameter(Mandatory)]
        [uri]$Uri,

        [Parameter()]
        [hashtable]$Body,

        [Parameter()]
        [pscredential]$Credential,

        [Parameter()]
        [hashtable]$Headers,

        [Parameter(Mandatory)]
        [Microsoft.PowerShell.Commands.WebRequestSession]$WebSession,

        [Parameter()]
        [switch]$SkipCertificateCheck,

        [Parameter()]
        [ValidateRange(1, 600)]
        [int]$TimeoutSec = 30
    )

    Assert-NetworkPostureHttpsUri -Uri $Uri
    $sessionPaths = @('/api/auth/login', '/api/auth/logout', '/api/login', '/api/logout', '/api/sonicos/auth')
    $path = $Uri.AbsolutePath.TrimEnd('/')
    if ($sessionPaths -notcontains $path) {
        throw "Refusing to send $($Method.ToUpperInvariant()) to '$path': it is not a sign-in or sign-out path."
    }
    if ($Uri.Query) {
        throw 'A sign-in or sign-out request must not carry a query string.'
    }

    $request = @{
        Method      = $Method
        Uri         = $Uri
        WebSession  = $WebSession
        TimeoutSec  = $TimeoutSec
        ErrorAction = 'Stop'
    }
    if ($Headers) { $request.Headers = $Headers }
    if ($Body) {
        $request.Body = ConvertTo-Json -InputObject $Body -Depth 5 -Compress
        $request.ContentType = 'application/json'
    }
    if ($Credential) {
        $request.Authentication = 'Basic'
        $request.Credential = $Credential
    }
    if ($SkipCertificateCheck) { $request.SkipCertificateCheck = $true }

    $responseHeaders = $null
    try {
        $responseBody = Invoke-RestMethod @request -ResponseHeadersVariable 'responseHeaders'
    }
    catch {
        throw (Get-NetworkPostureRequestError -Method $Method -Uri $Uri -ErrorRecord $_)
    }
    [PSCustomObject]@{
        Body    = $responseBody
        Headers = $responseHeaders
    }
}
