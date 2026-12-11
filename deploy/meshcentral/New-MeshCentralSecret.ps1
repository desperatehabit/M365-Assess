<#
.SYNOPSIS
    Generates the MeshCentral secrets into the git-ignored .env file.
.DESCRIPTION
    Fills every secret in the .env file that is still empty or set to CHANGE_ME with a
    cryptographically random value. A secret that already has a value is left alone, so
    the script is safe to run again.

    Secrets generated:
      MESHCENTRAL_SESSION_KEY                  48 random bytes as hex. Encrypts web session cookies.
      MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY  80 random bytes as hex (160 characters). MeshCentral
                                               uses the first 32 bytes as the AES-256-GCM key for
                                               login tokens.
      MESHCENTRAL_BACKUP_ZIP_PASSWORD          32 random bytes as hex. Protects automatic backups.

    If the .env file does not exist it is created from .env.example first.

    Secret values are never written to the console. The one exception is -EmitPortalTokenKey,
    which writes the portal's login-token key to the pipeline so it can be handed to the portal
    once. That key is the first 64 hex characters of MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY.
    The portal treats a 64-character hex string as the raw 32-byte key; any other string is
    hashed with SHA-256 first, and MeshCentral then rejects every token. Never give the portal
    the full 160-character value.

    Runs under PowerShell 7 (pwsh). This is operator tooling, not an endpoint script.
.PARAMETER EnvFile
    Path of the .env file to update. Defaults to .env next to this script.
.PARAMETER ExampleFile
    Path of the placeholder file used to create the .env file when it does not exist.
    Defaults to .env.example next to this script.
.PARAMETER EmitPortalTokenKey
    Writes only the portal's login-token key (64 hex characters) to the pipeline and changes
    nothing. Run the script without this switch first.
.EXAMPLE
    PS> pwsh ./deploy/meshcentral/New-MeshCentralSecret.ps1
    Creates .env from .env.example if needed and replaces every CHANGE_ME secret with a
    random value. Prints the names of the variables it generated, not their values.
.EXAMPLE
    PS> pwsh ./deploy/meshcentral/New-MeshCentralSecret.ps1 -EmitPortalTokenKey | Set-Clipboard
    Copies the portal's login-token key to the clipboard so it can be pasted into the portal's
    remote-control settings without appearing on screen.
#>
#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$EnvFile = (Join-Path -Path $PSScriptRoot -ChildPath '.env'),

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$ExampleFile = (Join-Path -Path $PSScriptRoot -ChildPath '.env.example'),

    [Parameter()]
    [switch]$EmitPortalTokenKey
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function New-MeshRandomHex {
    <#
    .SYNOPSIS
        Returns cryptographically random bytes as a lowercase hex string.
    .DESCRIPTION
        Uses the operating system random number generator. The result has two hex
        characters for each byte requested.
    .PARAMETER ByteCount
        Number of random bytes to generate.
    .EXAMPLE
        New-MeshRandomHex -ByteCount 80
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [ValidateRange(16, 1024)]
        [int]$ByteCount
    )

    $bytes = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes($ByteCount)
    return [System.Convert]::ToHexString($bytes).ToLowerInvariant()
}

function Get-MeshEnvLineValue {
    <#
    .SYNOPSIS
        Returns the value of one KEY=VALUE line, or $null when the line is for another key.
    .DESCRIPTION
        Matches an assignment for the named variable, trims the value and removes one pair of
        surrounding single or double quotes.
    .PARAMETER Line
        A single line of the .env file.
    .PARAMETER Name
        The variable name to look for.
    .EXAMPLE
        Get-MeshEnvLineValue -Line 'MESHCENTRAL_SESSION_KEY=CHANGE_ME' -Name 'MESHCENTRAL_SESSION_KEY'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$Line,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Name
    )

    $pattern = '^\s*(?:export\s+)?' + [regex]::Escape($Name) + '\s*=(.*)$'
    $match = [regex]::Match($Line, $pattern)
    if (-not $match.Success) {
        return $null
    }
    $value = $match.Groups[1].Value.Trim()
    if ($value.Length -ge 2) {
        $first = $value[0]
        $last = $value[$value.Length - 1]
        if (($first -eq $last) -and (($first -eq [char]34) -or ($first -eq [char]39))) {
            $value = $value.Substring(1, $value.Length - 2)
        }
    }
    return $value
}

# Secret name -> number of random bytes.
$secretSpec = [ordered]@{
    MESHCENTRAL_SESSION_KEY                 = 48
    MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY = 80
    MESHCENTRAL_BACKUP_ZIP_PASSWORD         = 32
}
$placeholder = 'CHANGE_ME'
$loginKeyName = 'MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY'

if ($EmitPortalTokenKey) {
    if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
        throw "Env file not found: $EnvFile. Run this script without -EmitPortalTokenKey first."
    }
    $loginKey = $null
    foreach ($line in (Get-Content -LiteralPath $EnvFile)) {
        $candidate = Get-MeshEnvLineValue -Line $line -Name $loginKeyName
        if ($null -ne $candidate) {
            $loginKey = $candidate
        }
    }
    if (($null -eq $loginKey) -or ($loginKey -notmatch '^[0-9a-fA-F]{160}$')) {
        throw "$loginKeyName in $EnvFile is not a 160-character hex string. Run this script without -EmitPortalTokenKey first."
    }
    Write-Output -InputObject $loginKey.Substring(0, 64).ToLowerInvariant()
    return
}

if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
    if (-not (Test-Path -LiteralPath $ExampleFile -PathType Leaf)) {
        throw "Neither $EnvFile nor $ExampleFile exists."
    }
    Copy-Item -LiteralPath $ExampleFile -Destination $EnvFile
    Write-Verbose -Message "Created $EnvFile from $ExampleFile."
}

$lines = [System.Collections.Generic.List[string]]::new()
foreach ($line in (Get-Content -LiteralPath $EnvFile)) {
    $lines.Add([string]$line)
}

$generated = [System.Collections.Generic.List[string]]::new()
$unchanged = [System.Collections.Generic.List[string]]::new()

foreach ($name in $secretSpec.Keys) {
    $index = -1
    $current = $null
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $candidate = Get-MeshEnvLineValue -Line $lines[$i] -Name $name
        if ($null -ne $candidate) {
            $index = $i
            $current = $candidate
        }
    }

    if (($index -ge 0) -and ($current -ne '') -and ($current -ne $placeholder)) {
        $unchanged.Add($name)
        continue
    }

    $assignment = '{0}={1}' -f $name, (New-MeshRandomHex -ByteCount $secretSpec[$name])
    if ($index -ge 0) {
        $lines[$index] = $assignment
    }
    else {
        $lines.Add($assignment)
    }
    $generated.Add($name)
}

if ($generated.Count -gt 0) {
    Set-Content -LiteralPath $EnvFile -Value $lines -Encoding utf8NoBOM
    if (-not $IsWindows) {
        & chmod 600 $EnvFile
    }
}

[pscustomobject]@{
    EnvFile   = (Resolve-Path -LiteralPath $EnvFile).Path
    Generated = $generated.ToArray()
    Unchanged = $unchanged.ToArray()
}
