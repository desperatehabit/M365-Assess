<#
.SYNOPSIS
    Lists MeshCentral session recordings and archives one to the portal's Evidence Locker.
.DESCRIPTION
    The export hook between MeshCentral's recordings folder and the portal.

    MeshCentral writes one .mcrec file per recorded session into the folder that
    docker-compose.yml mounts from MESHCENTRAL_RECORDINGS_DIR. That folder is a staging area:
    MeshCentral deletes files older than MESHCENTRAL_RECORDING_STAGING_DAYS. The portal's
    Evidence Locker keeps the archived copy.

    List mode (-RecordingsPath) reads the header of every recording and returns the device
    node ID (also as 96 hex characters, the form to store in the portal), the MeshCentral
    user, the protocol and the UTC start time taken from the file name. Use it to match a
    recording to a portal remote-control session. The portal does not correlate recordings
    to sessions itself, so the match is made by the operator: same device, and a start time
    just after the portal session's startedAt.

    Archive mode (-Path) uploads one recording to
    POST /v1/tenants/{tenantId}/remote-control/sessions/{sessionId}/recording
    with its SHA-256, checks that the portal stored the same digest, then moves the file to
    an "archived" subfolder so it is not uploaded twice. MeshCentral's retention only looks
    at the top level of the recordings folder, so prune the archived subfolder yourself.

    The access token is read from an environment variable and is never accepted on the
    command line or written to output. The caller needs the Endpoint.RemoteControl.Connect
    permission in the portal.

    Limits: the portal route rejects recordings over 50 MB. The portal's JSON body limit is
    1 MiB unless the portal host raises it, which caps a recording at roughly 780 KB; the
    script warns before sending a larger file and reports the portal's answer.

    Runs under PowerShell 7 (pwsh) on the Docker host. This is operator tooling, not an
    endpoint script.
.PARAMETER RecordingsPath
    List mode. Folder that holds the .mcrec files (MESHCENTRAL_RECORDINGS_DIR on the host).
.PARAMETER MinimumAgeMinutes
    List mode. A recording counts as complete when it has not been written to for this many
    minutes. Default 5.
.PARAMETER Path
    Archive mode. The recording file to upload.
.PARAMETER PortalBaseUrl
    Archive mode. Base URL of the portal API, https only, for example https://portal.example.com.
.PARAMETER TenantId
    Archive mode. Portal tenant ID that owns the remote-control session.
.PARAMETER SessionId
    Archive mode. Portal remote-control session ID the recording belongs to.
.PARAMETER DurationSeconds
    Archive mode. Optional session length to store with the recording.
.PARAMETER TokenEnvironmentVariable
    Archive mode. Name of the environment variable that holds the portal bearer token.
    Default PORTAL_ACCESS_TOKEN.
.PARAMETER ClientSecretEnvironmentVariable
    Archive mode. Name of the environment variable that holds the portal API client secret,
    sent as the X-Client-Secret header when the variable is set. Default PORTAL_CLIENT_SECRET.
.PARAMETER ArchivedPath
    Archive mode. Folder the file is moved to after a successful upload. Defaults to an
    "archived" folder next to the recording.
.PARAMETER KeepInPlace
    Archive mode. Leave the file where it is after a successful upload.
.EXAMPLE
    PS> pwsh ./deploy/meshcentral/Export-MeshSessionRecording.ps1 -RecordingsPath /srv/meshcentral/recordings | Where-Object IsComplete | Format-Table Name, StartedUtc, NodeIdHex, UserId
    Lists finished recordings with the fields needed to match them to portal sessions.
.EXAMPLE
    PS> $env:PORTAL_ACCESS_TOKEN = Get-Secret -Name PortalToken -AsPlainText
    PS> pwsh ./deploy/meshcentral/Export-MeshSessionRecording.ps1 -Path /srv/meshcentral/recordings/relaysession-2026-12-11-14-03-22-portal-broker-WS01.mcrec -PortalBaseUrl https://portal.example.com -TenantId 11111111-1111-1111-1111-111111111111 -SessionId rcs_example -DurationSeconds 840
    Uploads one recording to the Evidence Locker for a portal session and moves it to the
    archived folder.
#>
#Requires -Version 7.0
[CmdletBinding(DefaultParameterSetName = 'List')]
param(
    [Parameter(Mandatory, ParameterSetName = 'List')]
    [ValidateNotNullOrEmpty()]
    [string]$RecordingsPath,

    [Parameter(ParameterSetName = 'List')]
    [ValidateRange(0, 1440)]
    [int]$MinimumAgeMinutes = 5,

    [Parameter(Mandatory, ParameterSetName = 'Archive')]
    [ValidateNotNullOrEmpty()]
    [string]$Path,

    [Parameter(Mandatory, ParameterSetName = 'Archive')]
    [ValidateNotNullOrEmpty()]
    [string]$PortalBaseUrl,

    [Parameter(Mandatory, ParameterSetName = 'Archive')]
    [ValidateNotNullOrEmpty()]
    [string]$TenantId,

    [Parameter(Mandatory, ParameterSetName = 'Archive')]
    [ValidateNotNullOrEmpty()]
    [string]$SessionId,

    [Parameter(ParameterSetName = 'Archive')]
    [ValidateRange(0, 604800)]
    [Nullable[int]]$DurationSeconds,

    [Parameter(ParameterSetName = 'Archive')]
    [ValidatePattern('^[A-Za-z_][A-Za-z0-9_]*$')]
    [string]$TokenEnvironmentVariable = 'PORTAL_ACCESS_TOKEN',

    [Parameter(ParameterSetName = 'Archive')]
    [ValidatePattern('^[A-Za-z_][A-Za-z0-9_]*$')]
    [string]$ClientSecretEnvironmentVariable = 'PORTAL_CLIENT_SECRET',

    [Parameter(ParameterSetName = 'Archive')]
    [ValidateNotNullOrEmpty()]
    [string]$ArchivedPath,

    [Parameter(ParameterSetName = 'Archive')]
    [switch]$KeepInPlace
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# Hard cap enforced by the portal route (portal/bff/src/routes/remote-control.ts).
$portalRecordingByteLimit = 50 * 1024 * 1024
# Default JSON body limit of the portal server (portal/bff/src/server.ts).
$portalJsonBodyByteLimit = 1024 * 1024

function ConvertTo-MeshNodeIdHex {
    <#
    .SYNOPSIS
        Converts a MeshCentral node ID to its 96-character hex form.
    .DESCRIPTION
        MeshCentral writes node IDs as node/<domain>/<base64>, where the base64 text uses @
        for + and $ for /. The hex form holds the same 48 bytes. MeshCentral's web interface
        accepts either form in the gotonode URL argument; the portal only accepts the hex
        form for every device because its node ID check does not allow the $ character.
        Returns $null when the input is not a 48-byte node ID.
    .PARAMETER NodeId
        A full node ID (node/<domain>/<base64>) or only its last segment.
    .EXAMPLE
        ConvertTo-MeshNodeIdHex -NodeId 'node//AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$NodeId
    )

    $short = $NodeId.Trim()
    if ($short -match '^node/[^/]*/(.+)$') {
        $short = $Matches[1]
    }
    if ($short -notmatch '^[A-Za-z0-9@$]{64}$') {
        return $null
    }
    try {
        $bytes = [System.Convert]::FromBase64String($short.Replace('@', '+').Replace('$', '/'))
    }
    catch {
        return $null
    }
    if ($bytes.Length -ne 48) {
        return $null
    }
    return [System.Convert]::ToHexString($bytes).ToLowerInvariant()
}

function Read-MeshRecordingHeader {
    <#
    .SYNOPSIS
        Reads the metadata block at the start of a MeshCentral .mcrec recording.
    .DESCRIPTION
        A recording is a sequence of blocks. Each block has a 16-byte header: type (2 bytes),
        flags (2 bytes), size (4 bytes) and time (8 bytes), all big-endian. The first block
        has type 1 and holds JSON with magic "MeshCentralRelaySession". Returns the parsed
        metadata, or $null when the file does not start with such a block.
    .PARAMETER Path
        Path of the .mcrec file.
    .EXAMPLE
        Read-MeshRecordingHeader -Path '/srv/meshcentral/recordings/relaysession-2026-12-11-14-03-22-portal-broker-WS01.mcrec'
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.IDictionary])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    $stream = $null
    try {
        $share = [System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete
        $stream = [System.IO.FileStream]::new($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, $share)
        $header = [byte[]]::new(16)
        if ($stream.Read($header, 0, 16) -ne 16) {
            return $null
        }
        $type = ([int]$header[0] -shl 8) -bor [int]$header[1]
        $size = ([int]$header[4] -shl 24) -bor ([int]$header[5] -shl 16) -bor ([int]$header[6] -shl 8) -bor [int]$header[7]
        if (($type -ne 1) -or ($size -lt 2) -or ($size -gt 65536)) {
            return $null
        }
        $block = [byte[]]::new($size)
        if ($stream.Read($block, 0, $size) -ne $size) {
            return $null
        }
        $metadata = [System.Text.Encoding]::UTF8.GetString($block) | ConvertFrom-Json -AsHashtable
        if (($metadata -isnot [System.Collections.IDictionary]) -or ($metadata['magic'] -ne 'MeshCentralRelaySession')) {
            return $null
        }
        return $metadata
    }
    catch {
        Write-Verbose -Message "Could not read the header of ${Path}: $($_.Exception.Message)"
        return $null
    }
    finally {
        if ($null -ne $stream) {
            $stream.Dispose()
        }
    }
}

function Get-MeshRecordingStartTime {
    <#
    .SYNOPSIS
        Returns the UTC start time encoded in a MeshCentral recording file name.
    .DESCRIPTION
        MeshCentral names recordings <prefix>-YYYY-MM-DD-HH-MM-SS-<suffix>.mcrec using UTC.
        Returns $null when the name does not contain such a timestamp.
    .PARAMETER Name
        File name of the recording.
    .EXAMPLE
        Get-MeshRecordingStartTime -Name 'relaysession-2026-12-11-14-03-22-portal-broker-WS01.mcrec'
    #>
    [CmdletBinding()]
    [OutputType([datetime])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Name
    )

    $match = [regex]::Match($Name, '-(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})(?:-|\.)')
    if (-not $match.Success) {
        return $null
    }
    $parts = @(1..6 | ForEach-Object -Process { [int]$match.Groups[$_].Value })
    try {
        return [datetime]::new($parts[0], $parts[1], $parts[2], $parts[3], $parts[4], $parts[5], [System.DateTimeKind]::Utc)
    }
    catch {
        return $null
    }
}

function Get-MeshRecordingInfo {
    <#
    .SYNOPSIS
        Describes one recording file for matching against a portal session.
    .DESCRIPTION
        Combines file facts with the recording's own metadata block.
    .PARAMETER File
        The recording file.
    .PARAMETER MinimumAgeMinutes
        Minutes without a write after which the recording counts as complete.
    .PARAMETER ByteLimit
        Largest recording the portal accepts.
    .EXAMPLE
        Get-MeshRecordingInfo -File (Get-Item -LiteralPath $path) -MinimumAgeMinutes 5 -ByteLimit 52428800
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [System.IO.FileInfo]$File,

        [Parameter(Mandatory)]
        [int]$MinimumAgeMinutes,

        [Parameter(Mandatory)]
        [long]$ByteLimit
    )

    $metadata = Read-MeshRecordingHeader -Path $File.FullName
    $nodeId = $null
    $userId = $null
    $protocol = $null
    $deviceName = $null
    if ($null -ne $metadata) {
        $nodeId = $metadata['nodeid']
        $userId = $metadata['userid']
        $protocol = $metadata['protocol']
        $deviceName = $metadata['devicename']
    }
    $nodeIdHex = $null
    if ($nodeId) {
        $nodeIdHex = ConvertTo-MeshNodeIdHex -NodeId ([string]$nodeId)
    }
    $ageMinutes = ([datetime]::UtcNow - $File.LastWriteTimeUtc).TotalMinutes

    [pscustomobject]@{
        Name               = $File.Name
        FullName           = $File.FullName
        SizeBytes          = $File.Length
        StartedUtc         = Get-MeshRecordingStartTime -Name $File.Name
        LastWriteUtc       = $File.LastWriteTimeUtc
        IsComplete         = ($ageMinutes -ge $MinimumAgeMinutes)
        HasValidHeader     = ($null -ne $metadata)
        NodeId             = $nodeId
        NodeIdHex          = $nodeIdHex
        UserId             = $userId
        Protocol           = $protocol
        DeviceName         = $deviceName
        ExceedsPortalLimit = ($File.Length -gt $ByteLimit)
    }
}

if ($PSCmdlet.ParameterSetName -eq 'List') {
    if (-not (Test-Path -LiteralPath $RecordingsPath -PathType Container)) {
        throw "Recordings folder not found: $RecordingsPath"
    }
    $files = @(Get-ChildItem -LiteralPath $RecordingsPath -Filter '*.mcrec' -File | Sort-Object -Property Name)
    foreach ($file in $files) {
        Get-MeshRecordingInfo -File $file -MinimumAgeMinutes $MinimumAgeMinutes -ByteLimit $portalRecordingByteLimit
    }
    return
}

# ---- Archive mode -----------------------------------------------------------

$baseUri = $null
if ((-not [System.Uri]::TryCreate($PortalBaseUrl, [System.UriKind]::Absolute, [ref]$baseUri)) -or ($baseUri.Scheme -ne 'https')) {
    throw 'PortalBaseUrl must be an absolute https:// URL.'
}
if ($baseUri.UserInfo) {
    throw 'PortalBaseUrl must not contain credentials.'
}

$token = [System.Environment]::GetEnvironmentVariable($TokenEnvironmentVariable)
if ([string]::IsNullOrWhiteSpace($token)) {
    throw "Environment variable $TokenEnvironmentVariable is not set. Put the portal bearer token in it."
}

if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw "Recording not found: $Path"
}
$recording = Get-Item -LiteralPath $Path
if ($recording.Length -eq 0) {
    throw "Recording is empty: $Path"
}
if ($recording.Length -gt $portalRecordingByteLimit) {
    throw "Recording is $($recording.Length) bytes; the portal accepts at most $portalRecordingByteLimit bytes. Store it outside the Evidence Locker and record that in the session notes."
}

$bytes = [System.IO.File]::ReadAllBytes($recording.FullName)
$sha256 = (Get-FileHash -LiteralPath $recording.FullName -Algorithm SHA256).Hash.ToLowerInvariant()

$body = [ordered]@{
    filename       = $recording.Name
    mediaType      = 'application/octet-stream'
    contentBase64  = [System.Convert]::ToBase64String($bytes)
    expectedSha256 = $sha256
}
if ($null -ne $DurationSeconds) {
    $body['durationSeconds'] = [int]$DurationSeconds
}
$json = $body | ConvertTo-Json -Compress
if ($json.Length -gt $portalJsonBodyByteLimit) {
    Write-Warning -Message "The request is $($json.Length) bytes. The portal's default JSON body limit is $portalJsonBodyByteLimit bytes, so the upload is likely to be rejected unless the portal host raised that limit."
}

$headers = @{ Authorization = "Bearer $token" }
$clientSecret = [System.Environment]::GetEnvironmentVariable($ClientSecretEnvironmentVariable)
if (-not [string]::IsNullOrWhiteSpace($clientSecret)) {
    $headers['X-Client-Secret'] = $clientSecret
}

$uri = '{0}/v1/tenants/{1}/remote-control/sessions/{2}/recording' -f @(
    $baseUri.AbsoluteUri.TrimEnd('/')
    [System.Uri]::EscapeDataString($TenantId)
    [System.Uri]::EscapeDataString($SessionId)
)

$request = @{
    Method      = 'Post'
    Uri         = $uri
    Headers     = $headers
    ContentType = 'application/json'
    Body        = $json
    SslProtocol = 'Tls12', 'Tls13'
}
$response = Invoke-RestMethod @request

$storedSha256 = $null
$artifactId = $null
if ($response -is [psobject]) {
    $sha256Property = $response.PSObject.Properties['sha256']
    if ($null -ne $sha256Property) {
        $storedSha256 = [string]$sha256Property.Value
    }
    $artifactProperty = $response.PSObject.Properties['artifactId']
    if ($null -ne $artifactProperty) {
        $artifactId = $artifactProperty.Value
    }
}
if ((-not $storedSha256) -or ($storedSha256.ToLowerInvariant() -ne $sha256)) {
    throw "The portal did not confirm the SHA-256 of $($recording.Name). The file was left in place."
}

$archivedTo = $null
if (-not $KeepInPlace) {
    if (-not $ArchivedPath) {
        $ArchivedPath = Join-Path -Path $recording.DirectoryName -ChildPath 'archived'
    }
    if (-not (Test-Path -LiteralPath $ArchivedPath -PathType Container)) {
        $null = New-Item -Path $ArchivedPath -ItemType Directory -Force
    }
    $archivedTo = Join-Path -Path $ArchivedPath -ChildPath $recording.Name
    Move-Item -LiteralPath $recording.FullName -Destination $archivedTo
}

[pscustomobject]@{
    Recording  = $recording.Name
    TenantId   = $TenantId
    SessionId  = $SessionId
    ArtifactId = $artifactId
    Sha256     = $sha256
    SizeBytes  = $recording.Length
    ArchivedTo = $archivedTo
}
