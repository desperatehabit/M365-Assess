<#
.SYNOPSIS
    Reads management exposure, administrator MFA, FIPS mode and firmware posture from a FortiGate or SonicWall firewall and reports it as fleet devices, facts and findings.
.DESCRIPTION
    A strictly read-only collector (EPIC-047). It reads a firewall over its REST API, or
    parses a configuration export offline, and changes nothing on the device.

    It grades four controls from controls/manual-controls.json, one fact per firewall:

      NET-WANMGMT-001   fail when HTTP, HTTPS, SSH, Telnet or SNMP management is enabled
                        on a WAN interface; warning when only ping is; review when no
                        WAN interface could be identified. On a FortiGate where every
                        administrator is limited to trusted hosts, an exposed service is
                        review instead of fail, for you to confirm the trusted hosts.
      NET-MFA-001       fail when an administrator account signs in without a second
                        factor; review when accounts authenticate against a remote
                        server, or the accounts could not be read in full.
      NET-FIPS-001      pass when FIPS mode is on, fail when it is off, review when the
                        source does not say.
      NET-FW-PATCH-001  graded from a matching -FirmwareReference row when there is
                        one, otherwise from the device's own update check; review when
                        neither is available. A configuration export never says whether
                        newer firmware exists.

    Administrator accounts are counted, never named.

    The output is the network posture report described in NetworkPostureHelper.ps1:
    { schemaVersion, collectorKind, collectedAt, devices[], facts[], findings[], warnings[] }.
    Each device is kind = network, platform = fortigate or sonicwall, source =
    network-collector. One report holds one vendor.

    FortiGate, live. Sends GET requests only, with a REST API administrator's token in
    the Authorization header. Give the API administrator a read-only profile with read
    access to System. A profile that is not super_admin cannot list administrator
    accounts, so NET-MFA-001 is then review. Firmware availability comes from
    FortiGuard and needs a valid support contract. Some FIPS-CC firmware builds do not
    offer REST API administrators at all; use a configuration backup for those.

    SonicWall, live. SonicOS issues a session instead of accepting a token, so the
    collector sends one sign-in request (POST /api/sonicos/auth, HTTP Basic, with
    override = false so it never pre-empts another administrator), then GET requests,
    then one sign-out request (DELETE /api/sonicos/auth). Know these SonicOS behaviours
    before you run it against a production firewall:
      - SonicOS allows one API session at a time, and on SonicOS 6.5 an API sign-in can
        end another administrator's web session.
      - Signing in can take configuration mode when nobody else holds it. The collector
        sends no configuration request and releases the session when it signs out.
      - SonicOS documents API access for full administrators. A read-only administrator
        may be refused; whether it works depends on the firmware and the account's group.
      - Accounts that sign in with TOTP are not supported.
    If any of that is unacceptable, export the settings file and use -InputPath.

    Offline. -InputPath reads a FortiGate configuration backup (.conf), a SonicWall
    settings export (.exp), or a snapshot written by -SnapshotOnly, and works out which
    it is. Only the settings the checks need are read; passwords, keys and shared
    secrets in the file are never loaded into the snapshot. A SonicWall export does
    not record FIPS mode, and only its built-in admin account's one-time-password
    setting is read, so NET-FIPS-001 and (at best) NET-MFA-001 are review from an .exp.
.PARAMETER Uri
    The firewall's https management address, for example https://fw.example.com:4443.
.PARAMETER ApiToken
    A FortiGate REST API administrator token. Selects the FortiGate reader.
.PARAMETER Credential
    A SonicWall administrator account. Selects the SonicWall reader.
.PARAMETER InputPath
    One or more files: FortiGate .conf backups, SonicWall .exp exports, or snapshots.
.PARAMETER Format
    The format of the -InputPath files. Auto works it out from the content.
.PARAMETER ExportedAt
    When the -InputPath export was taken. Defaults to each file's last-write time.
.PARAMETER InputObject
    Firewall snapshots already in memory, as returned by -SnapshotOnly.
.PARAMETER FirmwareReference
    Firmware reference rows (vendor, model, latestVersion, endOfSupportAt, verifiedAt),
    for example the items of the portal's GET /v1/network/firmware-references. The
    vendor is Fortinet or SonicWall.
.PARAMETER SkipCertificateCheck
    Accept the firewall's certificate without validating it.
.PARAMETER TimeoutSec
    Seconds to wait for each response.
.PARAMETER SnapshotOnly
    Return the normalised snapshot instead of the graded report. A snapshot holds no secrets.
.PARAMETER OutputPath
    Optional path to write the report (or, with -SnapshotOnly, the snapshots) as JSON.
.EXAMPLE
    PS> $token = Read-Host -Prompt 'FortiGate API token' -AsSecureString
    PS> .\Network\Get-FirewallPosture.ps1 -Uri 'https://fw.example.com' -ApiToken $token -OutputPath '.\firewall-posture.json'

    Reads a FortiGate with a read-only REST API administrator and saves the report.
.EXAMPLE
    PS> .\Network\Get-FirewallPosture.ps1 -Uri 'https://192.0.2.1' -Credential (Get-Credential) -SkipCertificateCheck

    Reads a SonicWall over the SonicOS API. Read the SonicWall notes in the description first.
.EXAMPLE
    PS> .\Network\Get-FirewallPosture.ps1 -InputPath '.\hq-fw.conf', '.\branch-fw.conf' -FirmwareReference $references

    Grades two FortiGate configuration backups offline against your firmware references.
.EXAMPLE
    PS> (.\Network\Get-FirewallPosture.ps1 -InputPath '.\sonicwall-settings.exp').findings | Format-Table checkId, status, currentValue

    Grades a SonicWall settings export and lists one row per control.
#>
[CmdletBinding(DefaultParameterSetName = 'FortiGate')]
[OutputType([PSCustomObject])]
param(
    [Parameter(Mandatory, ParameterSetName = 'FortiGate')]
    [Parameter(Mandatory, ParameterSetName = 'SonicWall')]
    [ValidateNotNull()]
    [uri]$Uri,

    [Parameter(Mandatory, ParameterSetName = 'FortiGate')]
    [ValidateNotNull()]
    [securestring]$ApiToken,

    [Parameter(Mandatory, ParameterSetName = 'SonicWall')]
    [ValidateNotNull()]
    [pscredential]$Credential,

    [Parameter(Mandatory, ParameterSetName = 'Path')]
    [ValidateNotNullOrEmpty()]
    [string[]]$InputPath,

    [Parameter(ParameterSetName = 'Path')]
    [ValidateSet('Auto', 'FortiGateConfig', 'SonicWallExport', 'Snapshot')]
    [string]$Format = 'Auto',

    [Parameter(ParameterSetName = 'Path')]
    [datetime]$ExportedAt,

    [Parameter(Mandatory, ParameterSetName = 'Snapshot')]
    [AllowEmptyCollection()]
    [object[]]$InputObject,

    [Parameter()]
    [AllowNull()]
    [AllowEmptyCollection()]
    [object[]]$FirmwareReference,

    [Parameter(ParameterSetName = 'FortiGate')]
    [Parameter(ParameterSetName = 'SonicWall')]
    [switch]$SkipCertificateCheck,

    [Parameter(ParameterSetName = 'FortiGate')]
    [Parameter(ParameterSetName = 'SonicWall')]
    [ValidateRange(1, 600)]
    [int]$TimeoutSec = 30,

    [Parameter(ParameterSetName = 'FortiGate')]
    [Parameter(ParameterSetName = 'SonicWall')]
    [switch]$SnapshotOnly,

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$OutputPath
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'NetworkPostureHelper.ps1')

# Management services that must not be reachable on a WAN interface.
$script:FirewallManagementServices = @('http', 'https', 'ssh', 'telnet', 'snmp')

function Get-FirewallSnapshotTemplate {
    <#
    .SYNOPSIS
        Returns an empty firewall snapshot for a reader to fill in.
    .DESCRIPTION
        Every reader (FortiGate API, FortiGate backup, SonicWall API, SonicWall export)
        produces this one shape, and one grader reads it. It holds only what the checks
        need, and no secrets.
    .PARAMETER Vendor
        fortigate or sonicwall.
    .PARAMETER Source
        api or config-export.
    .PARAMETER CollectedAt
        When the data was read or exported.
    .EXAMPLE
        Get-FirewallSnapshotTemplate -Vendor fortigate -Source api -CollectedAt ([datetime]::UtcNow)
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('fortigate', 'sonicwall')]
        [string]$Vendor,

        [Parameter(Mandatory)]
        [ValidateSet('api', 'config-export')]
        [string]$Source,

        [Parameter(Mandatory)]
        [object]$CollectedAt
    )

    [ordered]@{
        snapshotVersion   = '1.0.0'
        vendor            = $Vendor
        source            = $Source
        collectedAt       = ConvertTo-NetworkPostureTimestamp -Value $CollectedAt
        hostname          = $null
        model             = $null
        platformCode      = $null
        serial            = $null
        firmwareVersion   = $null
        firmwareBuild     = $null
        managementAddress = $null
        interfaces        = @()
        administrators    = [ordered]@{
            visible            = $false
            complete           = $false
            total              = 0
            withMfa            = 0
            remoteAuth         = 0
            withoutMfa         = 0
            unrestrictedSource = $null
        }
        fipsMode          = $null
        firmwareUpdate    = [ordered]@{
            available = $null
            version   = $null
            source    = $null
        }
        notes             = @()
    }
}

# ------------------------------------------------------------------
# FortiGate
# ------------------------------------------------------------------

function Get-FortiGateAccessList {
    <#
    .SYNOPSIS
        Splits a FortiGate allowaccess value into lowercase service names.
    .DESCRIPTION
        FortiOS writes the services an interface answers as one space-separated value.
        Several values (an interface and its secondary addresses) are merged, and each
        service is returned once.
    .PARAMETER Value
        The allowaccess value: space-separated text, or a list.
    .EXAMPLE
        Get-FortiGateAccessList -Value 'ping https ssh'
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Value
    )

    $names = [System.Collections.Generic.List[string]]::new()
    foreach ($item in @($Value)) {
        foreach ($token in ([string]$item -split '\s+')) {
            $name = $token.Trim().Trim('"').ToLowerInvariant()
            if ($name -and -not $names.Contains($name)) { $names.Add($name) }
        }
    }
    $names.ToArray()
}

function Test-FortiGateWanInterface {
    <#
    .SYNOPSIS
        Tests whether a FortiGate interface faces the WAN.
    .DESCRIPTION
        An interface with role wan. An interface with no role set is treated as WAN when
        it is named wan, wan1, wan2 and so on, the factory names of the WAN ports.
    .PARAMETER Name
        The interface name.
    .PARAMETER Role
        The interface role.
    .EXAMPLE
        Test-FortiGateWanInterface -Name 'wan1' -Role 'wan'
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyString()]
        [string]$Name,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyString()]
        [string]$Role
    )

    $roleName = ([string]$Role).Trim().Trim('"').ToLowerInvariant()
    if ($roleName -eq 'wan') { return $true }
    if ($roleName -in @('', 'undefined') -and ([string]$Name).Trim() -match '^wan\d*$') { return $true }
    $false
}

function Get-FortiGateAdministratorCount {
    <#
    .SYNOPSIS
        Counts FortiGate administrator accounts by how they sign in.
    .DESCRIPTION
        Takes one hashtable or object per account, with two-factor, remote-auth and
        trusthost1..trusthost10. An account with a second factor counts as withMfa; one
        without it that authenticates remotely counts as remoteAuth; the rest count as
        withoutMfa. An account is unrestrictedSource when none of its trusted hosts is
        set to anything but 0.0.0.0.
    .PARAMETER Administrator
        The administrator accounts.
    .EXAMPLE
        Get-FortiGateAdministratorCount -Administrator $admins
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$Administrator
    )

    $count = [ordered]@{
        visible            = $false
        complete           = $false
        total              = 0
        withMfa            = 0
        remoteAuth         = 0
        withoutMfa         = 0
        unrestrictedSource = 0
    }
    foreach ($account in @($Administrator)) {
        if ($null -eq $account) { continue }
        $count.total++
        $twoFactor = ([string](Get-NetworkPostureValue -InputObject $account -Name 'two-factor')).Trim().Trim('"').ToLowerInvariant()
        $remote = ConvertTo-NetworkPostureBoolean -Value (([string](Get-NetworkPostureValue -InputObject $account -Name 'remote-auth')).Trim('"'))
        if ($twoFactor -and $twoFactor -ne 'disable') { $count.withMfa++ }
        elseif ($remote -eq $true) { $count.remoteAuth++ }
        else { $count.withoutMfa++ }

        $restricted = $false
        foreach ($index in 1..10) {
            $trusted = ([string](Get-NetworkPostureValue -InputObject $account -Name "trusthost$index")).Trim().Trim('"')
            if ($trusted -and $trusted -notmatch '^0\.0\.0\.0([\s/]+0(\.0\.0\.0)?)?$') { $restricted = $true }
        }
        if (-not $restricted) { $count.unrestrictedSource++ }
    }
    if ($count.total -gt 0) {
        $count.visible = $true
        $count.complete = $true
    }
    $count
}

function Get-FortiGateApiSnapshot {
    <#
    .SYNOPSIS
        Reads a FortiGate over its REST API into a firewall snapshot. GET requests only.
    .DESCRIPTION
        Reads system status first; if that fails the error is thrown, because the
        firewall cannot be identified. Interfaces, administrators, FIPS-CC mode and
        firmware availability are then read one by one. A read that fails is recorded
        in the snapshot notes and leaves its part of the snapshot unknown, so the
        check that needs it is graded review.
    .PARAMETER BaseUri
        The firewall's scheme and authority.
    .PARAMETER ApiToken
        The REST API administrator token.
    .PARAMETER SkipCertificateCheck
        Accept the firewall's certificate without validating it.
    .PARAMETER TimeoutSec
        Seconds to wait for each response.
    .EXAMPLE
        Get-FortiGateApiSnapshot -BaseUri 'https://fw.example.com' -ApiToken $token
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [string]$BaseUri,

        [Parameter(Mandatory)]
        [securestring]$ApiToken,

        [Parameter()]
        [switch]$SkipCertificateCheck,

        [Parameter()]
        [int]$TimeoutSec = 30
    )

    $snapshot = Get-FirewallSnapshotTemplate -Vendor 'fortigate' -Source 'api' -CollectedAt ([datetime]::UtcNow)
    $notes = [System.Collections.Generic.List[string]]::new()
    $common = @{
        Token                = $ApiToken
        SkipCertificateCheck = $SkipCertificateCheck
        TimeoutSec           = $TimeoutSec
    }

    # The device has to identify itself; without this there is nothing to report on.
    $status = Invoke-NetworkPostureRestGet @common -Uri "$BaseUri/api/v2/monitor/system/status"
    $results = Get-NetworkPostureValue -InputObject $status -Name 'results'
    $snapshot.serial = [string](Get-NetworkPostureValue -InputObject $status -Name 'serial')
    $snapshot.firmwareVersion = ([string](Get-NetworkPostureValue -InputObject $status -Name 'version')).Trim() -replace '^[vV]', ''
    $snapshot.firmwareBuild = [string](Get-NetworkPostureValue -InputObject $status -Name 'build')
    $snapshot.hostname = [string](Get-NetworkPostureValue -InputObject $results -Name 'hostname')
    $snapshot.platformCode = [string](Get-NetworkPostureValue -InputObject $results -Name 'model')
    $modelName = "$(Get-NetworkPostureValue -InputObject $results -Name 'model_name') $(Get-NetworkPostureValue -InputObject $results -Name 'model_number')".Trim()
    $snapshot.model = $modelName
    if (-not $modelName) { $snapshot.model = $snapshot.platformCode }

    try {
        $response = Invoke-NetworkPostureRestGet @common -Uri "$BaseUri/api/v2/cmdb/system/interface"
        $snapshot.interfaces = @(@(Get-NetworkPostureList -InputObject $response -Name 'results') | Where-Object { $null -ne $_ } | ForEach-Object {
                $name = [string](Get-NetworkPostureValue -InputObject $_ -Name 'name')
                $role = [string](Get-NetworkPostureValue -InputObject $_ -Name 'role')
                $access = [System.Collections.Generic.List[object]]::new()
                $access.Add((Get-NetworkPostureValue -InputObject $_ -Name 'allowaccess'))
                foreach ($secondary in @(Get-NetworkPostureList -InputObject $_ -Name 'secondaryip')) {
                    $access.Add((Get-NetworkPostureValue -InputObject $secondary -Name 'allowaccess'))
                }
                [ordered]@{
                    name     = $name
                    zone     = $role
                    isWan    = Test-FortiGateWanInterface -Name $name -Role $role
                    services = @(Get-FortiGateAccessList -Value $access.ToArray())
                }
            })
    }
    catch {
        $notes.Add("Interfaces could not be read. $($_.Exception.Message)")
        $snapshot.interfaces = $null
    }

    try {
        $response = Invoke-NetworkPostureRestGet @common -Uri "$BaseUri/api/v2/cmdb/system/admin"
        $snapshot.administrators = Get-FortiGateAdministratorCount -Administrator @(Get-NetworkPostureList -InputObject $response -Name 'results')
        if (-not $snapshot.administrators.visible) {
            $notes.Add('The API administrator cannot list administrator accounts. Only a super_admin profile can.')
        }
    }
    catch {
        $notes.Add("Administrator accounts could not be read. $($_.Exception.Message)")
    }

    try {
        $response = Invoke-NetworkPostureRestGet @common -Uri "$BaseUri/api/v2/cmdb/system/fips-cc"
        $fips = @(Get-NetworkPostureList -InputObject $response -Name 'results') | Select-Object -First 1
        $snapshot.fipsMode = ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $fips -Name 'status')
    }
    catch {
        $notes.Add("FIPS-CC mode could not be read. $($_.Exception.Message)")
    }

    try {
        $response = Invoke-NetworkPostureRestGet @common -Uri "$BaseUri/api/v2/monitor/system/firmware"
        $current = Get-NetworkPostureValue -InputObject $response -Name 'results', 'current'
        $available = @(Get-NetworkPostureList -InputObject $response -Name 'results', 'available')
        $snapshot.firmwareUpdate.source = 'fortiguard'
        if ($available.Count -gt 0 -and $null -ne $current) {
            $major = [string](Get-NetworkPostureValue -InputObject $current -Name 'major')
            $minor = [string](Get-NetworkPostureValue -InputObject $current -Name 'minor')
            $running = "$major.$minor.$(Get-NetworkPostureValue -InputObject $current -Name 'patch')"
            $newest = $null
            foreach ($image in $available) {
                if ([string](Get-NetworkPostureValue -InputObject $image -Name 'major') -ne $major) { continue }
                if ([string](Get-NetworkPostureValue -InputObject $image -Name 'minor') -ne $minor) { continue }
                $candidate = "$major.$minor.$(Get-NetworkPostureValue -InputObject $image -Name 'patch')"
                if ((Compare-NetworkPostureVersion -Current $running -Reference $candidate) -lt 0 -and
                    (-not $newest -or (Compare-NetworkPostureVersion -Current $newest -Reference $candidate) -lt 0)) {
                    $newest = $candidate
                }
            }
            $snapshot.firmwareUpdate.available = [bool]$newest
            $snapshot.firmwareUpdate.version = $newest
        }
        else {
            $notes.Add('FortiGuard listed no firmware images, so firmware currency could not be checked from the device.')
        }
    }
    catch {
        $notes.Add("Firmware availability could not be read. $($_.Exception.Message)")
    }

    $snapshot.notes = $notes.ToArray()
    $snapshot
}

function ConvertFrom-FortiGateConfigText {
    <#
    .SYNOPSIS
        Parses a FortiGate configuration backup into a tree of config blocks.
    .DESCRIPTION
        Understands config / edit / set / next / end, nested to any depth, including the
        config global and config vdom wrappers of a multi-VDOM backup. Only the settings
        the checks need are kept (hostname, allowaccess, role, type, status, two-factor,
        remote-auth, trusthost1-10, fips-enforce). Every other set line, which is where
        passwords, keys and certificates live, is skipped without being stored.
    .PARAMETER Text
        The text of the backup.
    .EXAMPLE
        ConvertFrom-FortiGateConfigText -Text (Get-Content -Path '.\fw.conf' -Raw)
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$Text
    )

    $keep = '^(hostname|allowaccess|role|type|status|two-factor|remote-auth|trusthost\d+|fips-enforce)$'
    $root = @{ Kind = 'Root'; Path = ''; Settings = @{}; Entries = [ordered]@{}; Blocks = [System.Collections.Generic.List[object]]::new() }
    $stack = [System.Collections.Generic.Stack[object]]::new()
    $stack.Push($root)
    $inQuote = $false

    foreach ($line in ($Text -split "\r?\n")) {
        $quoteCount = [regex]::Matches($line, '(?<!\\)"').Count
        if ($inQuote) {
            # Inside a multi-line quoted value (a key or certificate): skip to its end.
            if (($quoteCount % 2) -eq 1) { $inQuote = $false }
            continue
        }
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }
        if (($quoteCount % 2) -eq 1) { $inQuote = $true }

        $node = $stack.Peek()
        if ($trimmed -match '^config\s+(.+)$') {
            $block = @{ Kind = 'Block'; Path = $Matches[1].Trim().ToLowerInvariant(); Settings = @{}; Entries = [ordered]@{}; Blocks = [System.Collections.Generic.List[object]]::new() }
            $node.Blocks.Add($block)
            $stack.Push($block)
        }
        elseif ($trimmed -match '^edit\s+(.+)$') {
            if ($node.Kind -eq 'Entry') {
                $null = $stack.Pop()
                $node = $stack.Peek()
            }
            $entry = @{ Kind = 'Entry'; Path = $Matches[1].Trim().Trim('"'); Settings = @{}; Entries = [ordered]@{}; Blocks = [System.Collections.Generic.List[object]]::new() }
            $node.Entries[$entry.Path] = $entry
            $stack.Push($entry)
        }
        elseif ($trimmed -eq 'next') {
            if ($node.Kind -eq 'Entry') { $null = $stack.Pop() }
        }
        elseif ($trimmed -eq 'end') {
            if ($node.Kind -eq 'Entry') { $null = $stack.Pop() }
            if ($stack.Peek().Kind -eq 'Block') { $null = $stack.Pop() }
        }
        elseif ($trimmed -match '^set\s+(\S+)\s*(.*)$') {
            # Take both captures before the next -match replaces $Matches.
            $key = $Matches[1].ToLowerInvariant()
            $value = $Matches[2].Trim()
            if ($key -match $keep -and -not $inQuote) {
                $node.Settings[$key] = $value
            }
        }
    }
    $root
}

function Find-FortiGateConfigBlock {
    <#
    .SYNOPSIS
        Finds every config block with a given path, at any depth of a parsed backup.
    .DESCRIPTION
        A multi-VDOM backup nests its sections inside config global and config vdom,
        and secondary addresses sit inside an interface entry, so the search walks
        blocks and entries recursively. Emits each matching block; nothing when none.
    .PARAMETER Node
        The tree from ConvertFrom-FortiGateConfigText, or any node of it.
    .PARAMETER Path
        The block path, for example 'system interface'.
    .EXAMPLE
        Find-FortiGateConfigBlock -Node $tree -Path 'system admin'
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Node,

        [Parameter(Mandatory)]
        [string]$Path
    )

    foreach ($block in $Node.Blocks) {
        if ($block.Path -eq $Path.ToLowerInvariant()) { $block }
        Find-FortiGateConfigBlock -Node $block -Path $Path
    }
    foreach ($entry in $Node.Entries.Values) {
        Find-FortiGateConfigBlock -Node $entry -Path $Path
    }
}

function ConvertFrom-FortiGateConfig {
    <#
    .SYNOPSIS
        Turns the text of a FortiGate configuration backup into a firewall snapshot.
    .DESCRIPTION
        Reads the model and firmware version from the #config-version header, and the
        host name, interfaces, administrator accounts and FIPS-CC mode from the config
        sections. A section the backup does not have is recorded in the snapshot
        notes. A backup never holds the serial number or firmware availability.
    .PARAMETER Text
        The text of the backup.
    .PARAMETER CollectedAt
        When the backup was taken.
    .EXAMPLE
        ConvertFrom-FortiGateConfig -Text $text -CollectedAt $exportedAt
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [string]$Text,

        [Parameter(Mandatory)]
        [object]$CollectedAt
    )

    $snapshot = Get-FirewallSnapshotTemplate -Vendor 'fortigate' -Source 'config-export' -CollectedAt $CollectedAt
    $notes = [System.Collections.Generic.List[string]]::new()

    if ($Text -match '(?m)^#config-version=([A-Za-z0-9]+)-(\d+\.\d+\.\d+)-FW-build(\d+)') {
        $snapshot.platformCode = $Matches[1]
        $snapshot.model = $Matches[1]
        $snapshot.firmwareVersion = $Matches[2]
        $snapshot.firmwareBuild = $Matches[3]
    }
    else {
        $notes.Add('The backup has no #config-version header, so the model and firmware version are unknown.')
    }

    $tree = ConvertFrom-FortiGateConfigText -Text $Text

    foreach ($block in @(Find-FortiGateConfigBlock -Node $tree -Path 'system global')) {
        $hostname = ([string]$block.Settings['hostname']).Trim('"')
        if ($hostname) { $snapshot.hostname = $hostname }
    }

    $interfaceBlocks = @(Find-FortiGateConfigBlock -Node $tree -Path 'system interface')
    if ($interfaceBlocks.Count -eq 0) {
        $notes.Add('The backup has no system interface section.')
        $snapshot.interfaces = $null
    }
    else {
        $interfaces = [System.Collections.Generic.List[object]]::new()
        foreach ($block in $interfaceBlocks) {
            foreach ($entry in $block.Entries.Values) {
                $access = [System.Collections.Generic.List[object]]::new()
                $access.Add($entry.Settings['allowaccess'])
                foreach ($secondary in @(Find-FortiGateConfigBlock -Node $entry -Path 'secondaryip')) {
                    foreach ($address in $secondary.Entries.Values) { $access.Add($address.Settings['allowaccess']) }
                }
                $role = ([string]$entry.Settings['role']).Trim('"')
                $interfaces.Add([ordered]@{
                        name     = $entry.Path
                        zone     = $role
                        isWan    = Test-FortiGateWanInterface -Name $entry.Path -Role $role
                        services = @(Get-FortiGateAccessList -Value $access.ToArray())
                    })
            }
        }
        $snapshot.interfaces = $interfaces.ToArray()
    }

    $adminBlocks = @(Find-FortiGateConfigBlock -Node $tree -Path 'system admin')
    if ($adminBlocks.Count -eq 0) {
        $notes.Add('The backup has no system admin section, so administrator accounts could not be checked.')
    }
    else {
        $accounts = @($adminBlocks | ForEach-Object { $_.Entries.Values } | ForEach-Object { $_.Settings })
        $snapshot.administrators = Get-FortiGateAdministratorCount -Administrator $accounts
    }

    # A backup lists only non-default settings, so a missing fips-cc status is not proof
    # that FIPS-CC mode is off.
    foreach ($block in @(Find-FortiGateConfigBlock -Node $tree -Path 'system fips-cc')) {
        $fips = ConvertTo-NetworkPostureBoolean -Value $block.Settings['status']
        if ($null -ne $fips) { $snapshot.fipsMode = $fips }
    }
    if ($null -eq $snapshot.fipsMode) {
        $notes.Add('The backup does not state the FIPS-CC mode.')
    }

    $snapshot.notes = $notes.ToArray()
    $snapshot
}

# ------------------------------------------------------------------
# SonicWall
# ------------------------------------------------------------------

function ConvertTo-SonicWallFirmwareVersion {
    <#
    .SYNOPSIS
        Extracts the version number from a SonicOS firmware string.
    .DESCRIPTION
        'SonicOS 7.0.1-5145' and 'SonicOS Enhanced 6.5.4.15-117n' become '7.0.1-5145' and
        '6.5.4.15-117n'. A release suffix such as -R6288 is dropped.
    .PARAMETER Value
        The firmware string.
    .EXAMPLE
        ConvertTo-SonicWallFirmwareVersion -Value 'SonicOS 7.0.1-5145'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Value
    )

    $text = ([string]$Value).Trim()
    if ($text -match '(\d+\.\d+[0-9A-Za-z.\-]*)') {
        return ($Matches[1] -replace '-R\d+$', '')
    }
    $null
}

function Test-SonicWallOneTimePassword {
    <#
    .SYNOPSIS
        Tests whether a SonicOS one_time_password setting turns a second factor on.
    .DESCRIPTION
        SonicOS returns the setting as an object whose totp or otp member is true, or
        as a plain boolean on older firmware. A missing or empty value is off.
    .PARAMETER Value
        The one_time_password value of an administrator, user or group.
    .EXAMPLE
        Test-SonicWallOneTimePassword -Value $user.one_time_password
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Value
    )

    if ($null -eq $Value) { return $false }
    if ($Value -is [bool]) { return $Value }
    foreach ($method in @('totp', 'otp')) {
        if ((ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $Value -Name $method)) -eq $true) { return $true }
    }
    $false
}

function Get-SonicWallApiSnapshot {
    <#
    .SYNOPSIS
        Reads a SonicWall over the SonicOS API into a firewall snapshot.
    .DESCRIPTION
        Signs in (POST /api/sonicos/auth with override = false), sends GET requests, and
        signs out (DELETE /api/sonicos/auth) even when a read fails. No other request is
        sent: it never asks for configuration mode and never starts a management session.
    .PARAMETER BaseUri
        The firewall's scheme and authority.
    .PARAMETER Credential
        The administrator account.
    .PARAMETER SkipCertificateCheck
        Accept the firewall's certificate without validating it.
    .PARAMETER TimeoutSec
        Seconds to wait for each response.
    .EXAMPLE
        Get-SonicWallApiSnapshot -BaseUri 'https://192.0.2.1' -Credential $credential
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [string]$BaseUri,

        [Parameter(Mandatory)]
        [pscredential]$Credential,

        [Parameter()]
        [switch]$SkipCertificateCheck,

        [Parameter()]
        [int]$TimeoutSec = 30
    )

    $snapshot = Get-FirewallSnapshotTemplate -Vendor 'sonicwall' -Source 'api' -CollectedAt ([datetime]::UtcNow)
    $notes = [System.Collections.Generic.List[string]]::new()
    $session = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
    $common = @{
        WebSession           = $session
        SkipCertificateCheck = $SkipCertificateCheck
        TimeoutSec           = $TimeoutSec
    }
    $api = "$BaseUri/api/sonicos"
    $headers = @{ 'Accept' = 'application/json' }

    $null = Invoke-NetworkPostureSessionRequest @common -Method Post -Uri "$api/auth" -Credential $Credential -Body @{ override = $false } -Headers $headers
    try {
        try {
            $version = Invoke-NetworkPostureRestGet @common -Headers $headers -Uri "$api/version"
        }
        catch {
            throw "$($_.Exception.Message) The account signed in but could not read management data. SonicOS allows API management only for administrator accounts that go straight to the management interface on sign-in."
        }
        $snapshot.model = [string](Get-NetworkPostureValue -InputObject $version -Name 'model')
        $snapshot.serial = [string](Get-NetworkPostureValue -InputObject $version -Name 'serial_number')
        $snapshot.firmwareVersion = ConvertTo-SonicWallFirmwareVersion -Value (Get-NetworkPostureValue -InputObject $version -Name 'firmware_version')

        $zoneTypes = @{}
        $zonesRead = $false
        try {
            $response = Invoke-NetworkPostureRestGet @common -Headers $headers -Uri "$api/zones"
            foreach ($zone in @(Get-NetworkPostureList -InputObject $response -Name 'zones')) {
                $zoneName = [string](Get-NetworkPostureValue -InputObject $zone -Name 'name')
                if ($zoneName) { $zoneTypes[$zoneName] = ([string](Get-NetworkPostureValue -InputObject $zone -Name 'security_type')).ToLowerInvariant() }
            }
            $zonesRead = $zoneTypes.Count -gt 0
        }
        catch {
            $notes.Add("Zones could not be read, so WAN interfaces were identified by the zone name WAN. $($_.Exception.Message)")
        }

        try {
            $response = Invoke-NetworkPostureRestGet @common -Headers $headers -Uri "$api/interfaces/ipv4"
            $snapshot.interfaces = @(@(Get-NetworkPostureList -InputObject $response -Name 'interfaces') | Where-Object { $null -ne $_ } | ForEach-Object {
                    $ipv4 = Get-NetworkPostureValue -InputObject $_ -Name 'ipv4'
                    $zone = [string](Get-NetworkPostureValue -InputObject $ipv4 -Name 'ip_assignment', 'zone')
                    $isWan = $zone -eq 'WAN'
                    if ($zonesRead -and $zone) { $isWan = $zoneTypes[$zone] -eq 'untrusted' }
                    $management = Get-NetworkPostureValue -InputObject $ipv4 -Name 'management'
                    $services = @('http', 'https', 'ssh', 'snmp', 'ping' | Where-Object {
                            (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $management -Name $_)) -eq $true
                        })
                    [ordered]@{
                        name     = [string](Get-NetworkPostureValue -InputObject $ipv4 -Name 'name')
                        zone     = $zone
                        isWan    = [bool]$isWan
                        services = $services
                    }
                })
        }
        catch {
            $notes.Add("Interfaces could not be read. $($_.Exception.Message)")
            $snapshot.interfaces = $null
        }

        try {
            $response = Invoke-NetworkPostureRestGet @common -Headers $headers -Uri "$api/fips"
            $fips = Get-NetworkPostureValue -InputObject $response -Name 'fips'
            if ($null -ne $fips -and $fips -isnot [bool] -and $fips -isnot [string]) {
                $fips = Get-NetworkPostureValue -InputObject $fips -Name 'enable'
            }
            $snapshot.fipsMode = ConvertTo-NetworkPostureBoolean -Value $fips
        }
        catch {
            $notes.Add("FIPS mode could not be read. $($_.Exception.Message)")
        }

        # Administrators: the built-in admin, plus local users in an administrator group.
        try {
            $response = Invoke-NetworkPostureRestGet @common -Headers $headers -Uri "$api/administration/global"
            $administration = Get-NetworkPostureValue -InputObject $response -Name 'administration'
            $snapshot.hostname = [string](Get-NetworkPostureValue -InputObject $administration -Name 'firewall_name')
            $count = $snapshot.administrators
            $count.visible = $true
            $count.total = 1
            if (Test-SonicWallOneTimePassword -Value (Get-NetworkPostureValue -InputObject $administration -Name 'admin', 'one_time_password')) {
                $count.withMfa = 1
            }
            else {
                $count.withoutMfa = 1
            }

            try {
                $groupOtp = @{}
                $groups = Invoke-NetworkPostureRestGet @common -Headers $headers -Uri "$api/user/local/groups"
                foreach ($group in @(Get-NetworkPostureList -InputObject $groups -Name 'user', 'local', 'group')) {
                    $groupName = [string](Get-NetworkPostureValue -InputObject $group -Name 'name')
                    if ($groupName -match '(?i)admin') {
                        $groupOtp[$groupName] = Test-SonicWallOneTimePassword -Value (Get-NetworkPostureValue -InputObject $group -Name 'one_time_password')
                    }
                }
                $users = Invoke-NetworkPostureRestGet @common -Headers $headers -Uri "$api/user/local/users"
                foreach ($user in @(Get-NetworkPostureList -InputObject $users -Name 'user', 'local', 'user')) {
                    $memberOf = @(@(Get-NetworkPostureList -InputObject $user -Name 'member_of') |
                            ForEach-Object { [string](Get-NetworkPostureValue -InputObject $_ -Name 'name') } |
                            Where-Object { $_ -match '(?i)admin' })
                    if ($memberOf.Count -eq 0) { continue }
                    $count.total++
                    $hasMfa = Test-SonicWallOneTimePassword -Value (Get-NetworkPostureValue -InputObject $user -Name 'one_time_password')
                    foreach ($groupName in $memberOf) {
                        if ($groupOtp[$groupName] -eq $true) { $hasMfa = $true }
                    }
                    if ($hasMfa) { $count.withMfa++ } else { $count.withoutMfa++ }
                }
                $count.complete = $true
            }
            catch {
                $notes.Add("Local administrator accounts could not be read; only the built-in admin account was checked. $($_.Exception.Message)")
            }
        }
        catch {
            $notes.Add("Administrator settings could not be read. $($_.Exception.Message)")
        }

        try {
            $response = Invoke-NetworkPostureRestGet @common -Headers $headers -Uri "$api/reporting/firmware-update"
            $offered = ConvertTo-SonicWallFirmwareVersion -Value (Get-NetworkPostureValue -InputObject $response -Name 'update_version')
            $snapshot.firmwareUpdate.source = 'device'
            if ($offered -and $snapshot.firmwareVersion) {
                $snapshot.firmwareUpdate.available = (Compare-NetworkPostureVersion -Current $snapshot.firmwareVersion -Reference $offered) -lt 0
                if ($snapshot.firmwareUpdate.available) { $snapshot.firmwareUpdate.version = $offered }
            }
            elseif (Test-NetworkPostureValue -InputObject $response -Name 'current_status') {
                $snapshot.firmwareUpdate.available = $false
            }
        }
        catch {
            $notes.Add('The firewall did not report whether newer firmware is available (SonicOS 6.5 has no such check).')
        }
    }
    finally {
        try {
            $null = Invoke-NetworkPostureSessionRequest @common -Method Delete -Uri "$api/auth" -Headers $headers
        }
        catch {
            $notes.Add('The SonicOS API session could not be signed out; it ends on the inactivity timer.')
        }
    }

    if (-not $snapshot.hostname) { $snapshot.hostname = "$($snapshot.model)-$($snapshot.serial)".Trim('-').Replace(' ', '') }
    $snapshot.notes = $notes.ToArray()
    $snapshot
}

function ConvertFrom-SonicWallExport {
    <#
    .SYNOPSIS
        Turns the text of a SonicWall settings export (.exp) into a firewall snapshot.
    .DESCRIPTION
        An .exp file is base64 text that decodes to key=value pairs joined by &. Only
        the keys the checks need are decoded and kept: model, serial, firmware, firewall
        name, interface names, zones and management flags, zone types, and the built-in
        admin's one-time-password requirement. Every other pair, which is where the
        export's encrypted passwords and shared secrets live, is skipped unread.

        The export does not record FIPS mode, and only the built-in admin's setting is
        read, so the snapshot marks the administrator count as incomplete.
    .PARAMETER Text
        The base64 text of the export.
    .PARAMETER CollectedAt
        When the export was taken.
    .EXAMPLE
        ConvertFrom-SonicWallExport -Text (Get-Content -Path '.\settings.exp' -Raw) -CollectedAt $exportedAt
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [string]$Text,

        [Parameter(Mandatory)]
        [object]$CollectedAt
    )

    $snapshot = Get-FirewallSnapshotTemplate -Vendor 'sonicwall' -Source 'config-export' -CollectedAt $CollectedAt
    $notes = [System.Collections.Generic.List[string]]::new()

    try {
        $bytes = [System.Convert]::FromBase64String(($Text -replace '\s', ''))
    }
    catch {
        throw 'The file is not a SonicWall settings export: it is not base64 text.'
    }
    if ($bytes.Length -ge 2 -and $bytes[0] -eq 0x50 -and $bytes[1] -eq 0x4B) {
        throw 'The export is a zip archive. Extract the .exp file from it and pass that.'
    }
    $decoded = [System.Text.Encoding]::UTF8.GetString($bytes)

    $keep = '^(buildNum|shortProdName|serialNumber|firewallName|adminOtpReq|' +
        'iface_name_\d+|interface_Zone_\d+|iface_(http|https|ping|snmp|ssh)_mgmt_\d+|zoneObjId_\d+|zoneObjZoneType_\d+)$'
    $values = @{}
    foreach ($pair in $decoded.Split('&')) {
        $separator = $pair.IndexOf('=')
        if ($separator -lt 1) { continue }
        $key = $pair.Substring(0, $separator)
        if ($key -notmatch $keep) { continue }
        $values[$key] = [System.Uri]::UnescapeDataString($pair.Substring($separator + 1).Replace('+', ' '))
    }
    $decoded = $null
    if ($values.Count -eq 0) {
        throw 'The file decoded, but none of the expected SonicWall settings were found in it.'
    }

    $snapshot.model = $values['shortProdName']
    $snapshot.serial = $values['serialNumber']
    $snapshot.firmwareVersion = ConvertTo-SonicWallFirmwareVersion -Value $values['buildNum']
    $snapshot.hostname = $values['firewallName']
    if (-not $snapshot.hostname) { $snapshot.hostname = "$($snapshot.model)-$($snapshot.serial)".Trim('-').Replace(' ', '') }

    # Zone type 0 is WAN (untrusted). Without a zone table, fall back to the zone name.
    $zoneTypes = @{}
    foreach ($key in @($values.Keys | Where-Object { $_ -match '^zoneObjId_(\d+)$' })) {
        $index = $key -replace '^zoneObjId_', ''
        if ($values.ContainsKey("zoneObjZoneType_$index")) { $zoneTypes[$values[$key]] = $values["zoneObjZoneType_$index"] }
    }

    $interfaces = [System.Collections.Generic.List[object]]::new()
    $indexes = @($values.Keys | Where-Object { $_ -match '^iface_name_\d+$' } | ForEach-Object { [int]($_ -replace '^iface_name_', '') } | Sort-Object)
    foreach ($index in $indexes) {
        $zone = [string]$values["interface_Zone_$index"]
        $isWan = $zone -eq 'WAN'
        if ($zone -and $zoneTypes.ContainsKey($zone)) { $isWan = $zoneTypes[$zone] -eq '0' }
        $services = @('http', 'https', 'ssh', 'snmp', 'ping' | Where-Object {
                (ConvertTo-NetworkPostureBoolean -Value $values["iface_${_}_mgmt_$index"]) -eq $true
            })
        $interfaces.Add([ordered]@{
                name     = [string]$values["iface_name_$index"]
                zone     = $zone
                isWan    = [bool]$isWan
                services = $services
            })
    }
    if ($interfaces.Count -eq 0) {
        $notes.Add('The export lists no interfaces.')
        $snapshot.interfaces = $null
    }
    else {
        $snapshot.interfaces = $interfaces.ToArray()
    }

    $adminOtp = ConvertTo-NetworkPostureBoolean -Value $values['adminOtpReq']
    if ($null -ne $adminOtp) {
        $count = $snapshot.administrators
        $count.visible = $true
        $count.total = 1
        if ($adminOtp) { $count.withMfa = 1 } else { $count.withoutMfa = 1 }
    }
    $notes.Add('A settings export covers only the built-in admin account; other administrator accounts were not checked.')
    $notes.Add('A settings export does not record FIPS mode.')

    $snapshot.notes = $notes.ToArray()
    $snapshot
}

# ------------------------------------------------------------------
# Grading
# ------------------------------------------------------------------

function ConvertFrom-FirewallSnapshot {
    <#
    .SYNOPSIS
        Turns one firewall snapshot into a device row and its fact rows.
    .DESCRIPTION
        Grades NET-WANMGMT-001, NET-MFA-001, NET-FIPS-001 and NET-FW-PATCH-001 from a
        snapshot, whichever reader produced it. Returns Vendor, Device, Facts, Warnings
        (the snapshot notes, prefixed with the host name) and CollectedAt. Anything the
        snapshot does not know is graded review, never pass.
    .PARAMETER Snapshot
        The firewall snapshot.
    .PARAMETER FirmwareReference
        Firmware reference rows.
    .EXAMPLE
        ConvertFrom-FirewallSnapshot -Snapshot $snapshot -FirmwareReference $references
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [object]$Snapshot,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$FirmwareReference
    )

    $needsReview = 'review'
    $vendor = ([string](Get-NetworkPostureValue -InputObject $Snapshot -Name 'vendor')).ToLowerInvariant()
    if ($vendor -notin @('fortigate', 'sonicwall')) { throw "A firewall snapshot has an unsupported vendor '$vendor'." }
    $vendorName = 'Fortinet'
    $osName = 'FortiOS'
    if ($vendor -eq 'sonicwall') {
        $vendorName = 'SonicWall'
        $osName = 'SonicOS'
    }
    $collectedAt = ConvertTo-NetworkPostureTimestamp -Value (Get-NetworkPostureValue -InputObject $Snapshot -Name 'collectedAt')
    if (-not $collectedAt) { throw 'A firewall snapshot has no valid collectedAt.' }
    $asOf = [datetime]::Parse($collectedAt, [System.Globalization.CultureInfo]::InvariantCulture,
        [System.Globalization.DateTimeStyles]::AdjustToUniversal)

    $model = ([string](Get-NetworkPostureValue -InputObject $Snapshot -Name 'model')).Trim()
    $serial = ([string](Get-NetworkPostureValue -InputObject $Snapshot -Name 'serial')).Trim()
    $version = ([string](Get-NetworkPostureValue -InputObject $Snapshot -Name 'firmwareVersion')).Trim()
    $hostname = ([string](Get-NetworkPostureValue -InputObject $Snapshot -Name 'hostname')).Trim()
    if (-not $hostname) { $hostname = $serial }
    if (-not $hostname) { $hostname = $model }
    if (-not $hostname) { throw 'A firewall snapshot has no hostname, serial number or model to identify the device.' }

    $externalId = "${vendor}:$($hostname.ToLowerInvariant())"
    $deviceParams = @{
        ExternalId = $externalId
        Hostname   = $hostname
        Kind       = 'network'
        Platform   = $vendor
        Serial     = $serial
        OsName     = $osName
        OsVersion  = $version
        Vendor     = $vendorName
        Model      = $model
        IpAddress  = Get-NetworkPostureValue -InputObject $Snapshot -Name 'managementAddress'
        LastSeenAt = $collectedAt
    }
    $device = ConvertTo-NetworkPostureDevice @deviceParams
    $source = [string](Get-NetworkPostureValue -InputObject $Snapshot -Name 'source')
    $results = [ordered]@{}

    # ---- NET-WANMGMT-001 ----
    $interfaces = @(Get-NetworkPostureList -InputObject $Snapshot -Name 'interfaces' | Where-Object { $null -ne $_ })
    $wanInterfaces = @($interfaces | Where-Object { (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $_ -Name 'isWan')) -eq $true })
    $exposed = [System.Collections.Generic.List[string]]::new()
    $pingOnly = [System.Collections.Generic.List[string]]::new()
    $wanDetail = [System.Collections.Generic.List[object]]::new()
    foreach ($interface in $wanInterfaces) {
        $name = [string](Get-NetworkPostureValue -InputObject $interface -Name 'name')
        $services = @(Get-NetworkPostureList -InputObject $interface -Name 'services' | ForEach-Object { ([string]$_).ToLowerInvariant() })
        $management = @($services | Where-Object { $script:FirewallManagementServices -contains $_ })
        if ($management.Count -gt 0) { $exposed.Add("$name ($(($management | ForEach-Object { $_.ToUpperInvariant() }) -join ', '))") }
        elseif ($services -contains 'ping') { $pingOnly.Add($name) }
        $wanDetail.Add([ordered]@{ name = $name; zone = [string](Get-NetworkPostureValue -InputObject $interface -Name 'zone'); services = $services })
    }
    $administrators = Get-NetworkPostureValue -InputObject $Snapshot -Name 'administrators'
    $adminVisible = (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $administrators -Name 'visible')) -eq $true
    $adminComplete = (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $administrators -Name 'complete')) -eq $true
    $adminTotal = [int](Get-NetworkPostureValue -InputObject $administrators -Name 'total')
    $unrestricted = Get-NetworkPostureValue -InputObject $administrators -Name 'unrestrictedSource'
    $allTrustedHosts = $adminVisible -and $adminComplete -and $adminTotal -gt 0 -and $null -ne $unrestricted -and [int]$unrestricted -eq 0

    if ($interfaces.Count -eq 0) {
        $grade = $needsReview
        $summary = 'The interface list could not be read, so WAN management exposure was not checked'
        $current = 'Interfaces unknown'
    }
    elseif ($wanInterfaces.Count -eq 0) {
        $grade = $needsReview
        $summary = "None of the $($interfaces.Count) interface(s) could be identified as a WAN interface"
        $current = 'No WAN interface identified'
    }
    elseif ($exposed.Count -gt 0 -and $allTrustedHosts) {
        $grade = $needsReview
        $summary = "Management services are enabled on WAN interface(s) $($exposed -join '; '), and every administrator is limited to trusted hosts; confirm those hosts are your management addresses"
        $current = "Management enabled on WAN: $($exposed -join '; ')"
    }
    elseif ($exposed.Count -gt 0) {
        $grade = 'fail'
        $summary = "Management services are enabled on WAN interface(s) $($exposed -join '; ')"
        $current = "Management enabled on WAN: $($exposed -join '; ')"
    }
    elseif ($pingOnly.Count -gt 0) {
        $grade = 'warning'
        $summary = "No management service is enabled on a WAN interface, but ping is answered on $($pingOnly -join ', ')"
        $current = "Ping only on WAN: $($pingOnly -join ', ')"
    }
    else {
        $grade = 'pass'
        $summary = "No management service is enabled on the $($wanInterfaces.Count) WAN interface(s)"
        $current = "No management services on $($wanInterfaces.Count) WAN interface(s)"
    }
    $results['NET-WANMGMT-001'] = @{
        FactKind = 'management-exposure'
        Grade    = $grade
        Summary  = $summary
        Current  = $current
        Raw      = [ordered]@{
            readFrom                            = $source
            interfaceCount                      = $interfaces.Count
            wanInterfaces                       = $wanDetail.ToArray()
            administratorsLimitedToTrustedHosts = $allTrustedHosts
        }
    }

    # ---- NET-MFA-001 ----
    $withMfa = [int](Get-NetworkPostureValue -InputObject $administrators -Name 'withMfa')
    $remoteAuth = [int](Get-NetworkPostureValue -InputObject $administrators -Name 'remoteAuth')
    $withoutMfa = [int](Get-NetworkPostureValue -InputObject $administrators -Name 'withoutMfa')
    if (-not $adminVisible -or $adminTotal -eq 0) {
        $grade = $needsReview
        $summary = 'Administrator accounts could not be read, so multi-factor authentication was not checked'
        $current = 'Administrator accounts unknown'
    }
    elseif ($withoutMfa -gt 0) {
        $grade = 'fail'
        $summary = "$withoutMfa of $adminTotal administrator account(s) sign in without a second factor"
        $current = "$withMfa/$adminTotal administrator account(s) with a second factor"
    }
    elseif ($remoteAuth -gt 0) {
        $grade = $needsReview
        $summary = "$remoteAuth of $adminTotal administrator account(s) authenticate against a remote server; confirm that server enforces a second factor"
        $current = "$withMfa/$adminTotal administrator account(s) with a second factor, $remoteAuth remote"
    }
    elseif (-not $adminComplete) {
        $grade = $needsReview
        $summary = "The $adminTotal administrator account(s) that could be read use a second factor, but not every account could be read"
        $current = "$withMfa/$adminTotal administrator account(s) read, all with a second factor"
    }
    else {
        $grade = 'pass'
        $summary = "All $adminTotal administrator account(s) sign in with a second factor"
        $current = "$withMfa/$adminTotal administrator account(s) with a second factor"
    }
    $results['NET-MFA-001'] = @{
        FactKind = 'custom'
        Grade    = $grade
        Summary  = $summary
        Current  = $current
        Raw      = [ordered]@{
            readFrom           = $source
            accountsRead       = $adminTotal
            accountsWithMfa    = $withMfa
            accountsRemoteAuth = $remoteAuth
            accountsWithoutMfa = $withoutMfa
            allAccountsRead    = $adminComplete
        }
    }

    # ---- NET-FIPS-001 ----
    $fips = ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $Snapshot -Name 'fipsMode')
    if ($fips -eq $true) {
        $grade = 'pass'
        $summary = 'FIPS mode is enabled'
        $current = 'FIPS mode enabled'
    }
    elseif ($fips -eq $false) {
        $grade = 'fail'
        $summary = 'FIPS mode is not enabled'
        $current = 'FIPS mode disabled'
    }
    else {
        $grade = $needsReview
        $summary = 'The FIPS mode could not be read from this source'
        $current = 'FIPS mode unknown'
    }
    $results['NET-FIPS-001'] = @{
        FactKind = 'custom'
        Grade    = $grade
        Summary  = $summary
        Current  = $current
        Raw      = [ordered]@{ readFrom = $source; fipsMode = $fips }
    }

    # ---- NET-FW-PATCH-001 ----
    $update = Get-NetworkPostureValue -InputObject $Snapshot -Name 'firmwareUpdate'
    $updateAvailable = ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $update -Name 'available')
    $offered = [string](Get-NetworkPostureValue -InputObject $update -Name 'version')
    $reference = Resolve-NetworkPostureFirmwareGrade -Vendor $vendorName -Model $model -Version $version -FirmwareReference $FirmwareReference -AsOf $asOf
    # The API names a FortiGate 'FortiGate 60F' and a backup names it 'FGT60F'; a
    # reference row may use either, so try the platform code when the model has no row.
    $platformCode = ([string](Get-NetworkPostureValue -InputObject $Snapshot -Name 'platformCode')).Trim()
    if (-not $reference.Matched -and $platformCode -and $platformCode -ne $model) {
        $reference = Resolve-NetworkPostureFirmwareGrade -Vendor $vendorName -Model $platformCode -Version $version -FirmwareReference $FirmwareReference -AsOf $asOf
    }
    $running = 'an unknown firmware version'
    if ($version) { $running = "$osName $version" }
    $basis = 'device'
    if ($reference.Matched) {
        $basis = 'firmware-reference'
        $grade = $reference.Grade
        $summary = $reference.Note
    }
    elseif ($updateAvailable -eq $true) {
        $grade = 'fail'
        $summary = "Running $running; newer firmware is available"
        if ($offered) { $summary = "Running $running; $offered is available" }
    }
    elseif ($updateAvailable -eq $false) {
        $grade = 'pass'
        $summary = "Running $running; the device reports no newer firmware for this release"
    }
    else {
        $basis = 'none'
        $grade = $needsReview
        $summary = "Running $running; there is no firmware reference for $vendorName $model and the device did not report whether newer firmware exists"
    }
    $current = 'Firmware version unknown'
    if ($version) { $current = "$osName $version" }
    $results['NET-FW-PATCH-001'] = @{
        FactKind = 'firmware'
        Grade    = $grade
        Summary  = $summary
        Current  = $current
        Raw      = [ordered]@{
            readFrom        = $source
            model           = $model
            platformCode    = $platformCode
            firmwareVersion = $version
            firmwareBuild   = [string](Get-NetworkPostureValue -InputObject $Snapshot -Name 'firmwareBuild')
            gradedFrom      = $basis
            updateAvailable = $updateAvailable
            offeredVersion  = $offered
            latestVersion   = $reference.LatestVersion
            endOfSupportAt  = $reference.EndOfSupportAt
        }
    }

    $facts = [System.Collections.Generic.List[object]]::new()
    foreach ($checkId in $results.Keys) {
        $result = $results[$checkId]
        $fact = @{
            DeviceExternalId = $externalId
            FactKind         = $result.FactKind
            CheckId          = $checkId
            Status           = $result.Grade
            Summary          = $result.Summary
            CurrentValue     = $result.Current
            ObservedAt       = $collectedAt
            Raw              = $result.Raw
        }
        $facts.Add((ConvertTo-NetworkPostureFact @fact))
    }

    [PSCustomObject]@{
        Vendor      = $vendor
        Device      = $device
        Facts       = $facts.ToArray()
        Warnings    = @(@(Get-NetworkPostureList -InputObject $Snapshot -Name 'notes') | Where-Object { $_ } | ForEach-Object { "${hostname}: $_" })
        CollectedAt = $collectedAt
    }
}

# ------------------------------------------------------------------
# Read the snapshots
# ------------------------------------------------------------------
$snapshots = [System.Collections.Generic.List[object]]::new()

switch ($PSCmdlet.ParameterSetName) {
    'Snapshot' {
        foreach ($item in @($InputObject)) {
            if ($null -ne $item) { $snapshots.Add($item) }
        }
    }
    'Path' {
        foreach ($file in $InputPath) {
            if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "File not found: $file" }
            $text = Get-Content -LiteralPath $file -Raw -Encoding utf8
            $exported = (Get-Item -LiteralPath $file).LastWriteTimeUtc
            if ($PSBoundParameters.ContainsKey('ExportedAt')) { $exported = $ExportedAt }

            $fileFormat = $Format
            if ($fileFormat -eq 'Auto') {
                if ($text.StartsWith('PK')) { throw "'$file' is a zip archive. Extract the export from it and pass that." }
                if ($text -match '^\s*[\{\[]') { $fileFormat = 'Snapshot' }
                elseif ($text -match '(?m)^#config-version=|^\s*config system ') { $fileFormat = 'FortiGateConfig' }
                elseif ($text -match '^[A-Za-z0-9+/=\s]+$') { $fileFormat = 'SonicWallExport' }
                else { throw "The format of '$file' was not recognised. Use -Format to say what it is." }
            }
            switch ($fileFormat) {
                'FortiGateConfig' { $snapshots.Add((ConvertFrom-FortiGateConfig -Text $text -CollectedAt $exported)) }
                'SonicWallExport' { $snapshots.Add((ConvertFrom-SonicWallExport -Text $text -CollectedAt $exported)) }
                default {
                    $content = Read-NetworkPostureJsonFile -Path $file
                    if (Test-NetworkPostureValue -InputObject $content -Name 'snapshots') {
                        $content = @(Get-NetworkPostureList -InputObject $content -Name 'snapshots')
                    }
                    foreach ($item in @($content)) {
                        if ($null -ne $item) { $snapshots.Add($item) }
                    }
                }
            }
        }
    }
    default {
        Assert-NetworkPostureHttpsUri -Uri $Uri
        $read = @{
            BaseUri              = "https://$($Uri.Authority)"
            SkipCertificateCheck = $SkipCertificateCheck
            TimeoutSec           = $TimeoutSec
        }
        if ($PSCmdlet.ParameterSetName -eq 'SonicWall') {
            $snapshot = Get-SonicWallApiSnapshot @read -Credential $Credential
        }
        else {
            $snapshot = Get-FortiGateApiSnapshot @read -ApiToken $ApiToken
        }
        $address = $null
        if ([System.Net.IPAddress]::TryParse($Uri.Host, [ref]$address)) { $snapshot.managementAddress = $Uri.Host }
        $snapshots.Add($snapshot)
    }
}

if ($SnapshotOnly) {
    $rawSnapshots = $snapshots.ToArray()
    if ($OutputPath) {
        Export-NetworkPostureReport -InputObject ([PSCustomObject]@{ snapshots = $rawSnapshots }) -Path $OutputPath
    }
    return $rawSnapshots
}

# ------------------------------------------------------------------
# Grade them
# ------------------------------------------------------------------
$devices = [System.Collections.Generic.List[object]]::new()
$facts = [System.Collections.Generic.List[object]]::new()
$warnings = [System.Collections.Generic.List[string]]::new()
$vendors = [System.Collections.Generic.List[string]]::new()
$newestCollectedAt = $null

foreach ($snapshot in $snapshots) {
    $converted = ConvertFrom-FirewallSnapshot -Snapshot $snapshot -FirmwareReference $FirmwareReference
    if (-not $vendors.Contains($converted.Vendor)) { $vendors.Add($converted.Vendor) }
    $devices.Add($converted.Device)
    foreach ($fact in $converted.Facts) { $facts.Add($fact) }
    foreach ($warning in $converted.Warnings) { $warnings.Add($warning) }
    if (-not $newestCollectedAt -or $converted.CollectedAt -gt $newestCollectedAt) { $newestCollectedAt = $converted.CollectedAt }
}

if ($vendors.Count -eq 0) { throw 'There is no firewall data to report on.' }
if ($vendors.Count -gt 1) {
    throw "One report holds one vendor, but the input has $($vendors -join ' and '). Run the collector once for each vendor."
}

$reportParams = @{
    CollectorKind = $vendors[0]
    CollectedAt   = $newestCollectedAt
    Device        = $devices.ToArray()
    Fact          = $facts.ToArray()
    Warning       = $warnings.ToArray()
}
$report = ConvertTo-NetworkPostureReport @reportParams

if ($OutputPath) {
    Export-NetworkPostureReport -InputObject $report -Path $OutputPath
}
$report
