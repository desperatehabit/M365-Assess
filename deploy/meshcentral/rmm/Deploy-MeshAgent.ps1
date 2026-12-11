<#
.SYNOPSIS
    RMM script template: silently rolls the MeshCentral MeshAgent out to one client's device group.
.DESCRIPTION
    A single self-contained script for RMM tools that run one PowerShell script as SYSTEM
    (NinjaOne, ConnectWise Automate and similar). It detects the agent, installs it when it
    is missing, and prints one line the RMM activity log can keep, including the node ID to
    store in the portal's device link.

    Scope it per client. Create one copy of the RMM script or policy per client organisation
    and give each its own values. Never let one client's device group ID reach another
    client's devices: the device group is the tenant boundary in MeshCentral, and the portal
    rejects a device whose group does not match the client's policy.

    Every value comes from a parameter or, when the parameter is omitted, from an environment
    variable that the RMM tool sets from its own per-organisation variables. Nothing is
    hardcoded in the script.

      Parameter                  Environment variable
      -ServerUrl                 MESH_SERVER_URL
      -MeshGroupId               MESH_GROUP_ID
      -ExpectedSha256            MESH_INSTALLER_SHA256
      -ExpectedSignerThumbprint  MESH_SIGNER_THUMBPRINT

    The installer is downloaded from https://<server>/meshagents?id=<arch>&meshid=<group>
    over TLS 1.2 with redirects refused, then verified before it runs. Supply the SHA-256 of
    the installer, the signer thumbprint, or both; with neither the script refuses to
    install. A file that fails verification is deleted and never executed. The SHA-256
    differs per device group and per processor architecture, and changes when MeshCentral is
    upgraded.

    Idempotent. If the agent is already installed and reports to the same server, nothing is
    changed. If it reports to a different server it is uninstalled first. -Force reinstalls.

    Compatible with Windows PowerShell 5.1. Exit code 0 means installed and running; 1 means
    failed. The device group ID is never written to output.

    This script deploys the MeshCentral agent only. It is unrelated to the read-only
    M365-Assess posture agent. To remove the agent, run ..\intune\Uninstall-MeshAgent.ps1,
    which is also a single self-contained script.
.PARAMETER ServerUrl
    Public https:// URL of the MeshCentral server, for example https://mesh.example.com.
    Defaults to the MESH_SERVER_URL environment variable.
.PARAMETER MeshGroupId
    The client's MeshCentral device group ID: the 64-character value after "meshid=" in the
    group's agent download link. Defaults to the MESH_GROUP_ID environment variable.
.PARAMETER ExpectedSha256
    SHA-256 of the installer, as 64 hex characters. Defaults to MESH_INSTALLER_SHA256.
.PARAMETER ExpectedSignerThumbprint
    Thumbprint (40 hex characters) of the certificate that signed the installer. Defaults to
    MESH_SIGNER_THUMBPRINT. The signature must also be Valid on the device.
.PARAMETER ServiceName
    Windows service name of the agent. Default 'Mesh Agent'.
.PARAMETER Force
    Reinstall even when the agent is already installed for the same server.
.EXAMPLE
    PS> powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Deploy-MeshAgent.ps1 -ServerUrl https://mesh.example.com -MeshGroupId AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA -ExpectedSha256 0000000000000000000000000000000000000000000000000000000000000000
    Runs with explicit values, the way an RMM tool passes script arguments.
.EXAMPLE
    PS> powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Deploy-MeshAgent.ps1
    Runs with every value taken from the MESH_* environment variables the RMM tool set for
    the client organisation.
#>
[CmdletBinding()]
param(
    [Parameter()]
    [string]$ServerUrl = $env:MESH_SERVER_URL,

    [Parameter()]
    [string]$MeshGroupId = $env:MESH_GROUP_ID,

    [Parameter()]
    [string]$ExpectedSha256 = $env:MESH_INSTALLER_SHA256,

    [Parameter()]
    [string]$ExpectedSignerThumbprint = $env:MESH_SIGNER_THUMBPRINT,

    [Parameter()]
    [ValidatePattern('^[A-Za-z0-9 _.-]{1,80}$')]
    [string]$ServiceName = 'Mesh Agent',

    [Parameter()]
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

function Get-MeshAgentState {
    <#
    .SYNOPSIS
        Reports whether the MeshAgent service is installed and which server and node ID it has.
    .DESCRIPTION
        Reads the Windows service, its ImagePath and the values the agent keeps under
        HKLM\SOFTWARE\Open Source\<service name> (NodeId and MeshServerUrl). The 64-bit
        registry view is opened explicitly, so the result is the same from a 32-bit host such
        as the Intune Management Extension.

        NodeIdHex is the node ID as 96 hex characters. That is the form to store in the
        portal's device link: the portal rejects the $ character that the agent's own
        base64 form can contain, and MeshCentral accepts the hex form.
    .PARAMETER ServiceName
        Windows service name of the agent. Default 'Mesh Agent'.
    .EXAMPLE
        Get-MeshAgentState -ServiceName 'Mesh Agent'
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter()]
        [ValidatePattern('^[A-Za-z0-9 _.-]{1,80}$')]
        [string]$ServiceName = 'Mesh Agent'
    )

    $service = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    $serviceStatus = $null
    if ($null -ne $service) {
        $serviceStatus = [string]$service.Status
    }

    $binaryPath = $null
    $serverUrl = $null
    $nodeId = $null
    $baseKey = $null
    try {
        $hive = [Microsoft.Win32.RegistryHive]::LocalMachine
        $view = [Microsoft.Win32.RegistryView]::Registry64
        $baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)

        $serviceKey = $baseKey.OpenSubKey('SYSTEM\CurrentControlSet\Services\' + $ServiceName)
        if ($null -ne $serviceKey) {
            $imagePath = [string]$serviceKey.GetValue('ImagePath')
            $serviceKey.Dispose()
            if ($imagePath -match '^\s*"([^"]+)"') {
                $binaryPath = $Matches[1]
            }
            elseif ($imagePath -match '^\s*(.+?\.exe)') {
                $binaryPath = $Matches[1]
            }
        }

        $agentKey = $baseKey.OpenSubKey('SOFTWARE\Open Source\' + $ServiceName)
        if ($null -ne $agentKey) {
            $nodeId = [string]$agentKey.GetValue('NodeId')
            $serverUrl = [string]$agentKey.GetValue('MeshServerUrl')
            $agentKey.Dispose()
        }
    }
    catch {
        Write-Verbose -Message "Could not read the agent registry values: $($_.Exception.Message)"
    }
    finally {
        if ($null -ne $baseKey) {
            $baseKey.Dispose()
        }
    }

    $binaryFound = $false
    if ($binaryPath) {
        $binaryFound = Test-Path -LiteralPath $binaryPath -PathType Leaf
    }

    $serverHost = $null
    if ($serverUrl) {
        $parsed = $null
        if ([System.Uri]::TryCreate($serverUrl, [System.UriKind]::Absolute, [ref]$parsed)) {
            $serverHost = $parsed.Host
        }
    }

    $nodeIdHex = $null
    if ($nodeId -and ($nodeId -match '^[A-Za-z0-9@$]{64}$')) {
        try {
            $nodeBytes = [System.Convert]::FromBase64String($nodeId.Replace('@', '+').Replace('$', '/'))
            $nodeIdHex = [System.BitConverter]::ToString($nodeBytes).Replace('-', '').ToLowerInvariant()
        }
        catch {
            $nodeIdHex = $null
        }
    }

    [pscustomobject]@{
        ServiceName   = $ServiceName
        ServiceFound  = ($null -ne $service)
        ServiceStatus = $serviceStatus
        BinaryPath    = $binaryPath
        BinaryFound   = $binaryFound
        Installed     = (($null -ne $service) -and $binaryFound)
        ServerUrl     = $serverUrl
        ServerHost    = $serverHost
        NodeId        = $nodeId
        NodeIdHex     = $nodeIdHex
    }
}

function Test-MeshInstallerTrust {
    <#
    .SYNOPSIS
        Verifies a downloaded or bundled installer against a pinned hash, a pinned signer, or both.
    .DESCRIPTION
        Returns $true only when every pin that was supplied matches. Returns $false when no
        pin is supplied, when the file is missing, or when any check fails. The reason is
        written to the warning stream.

        The signer check requires the Authenticode status to be Valid and the signer
        certificate thumbprint to equal the pinned thumbprint. A Valid status alone is not
        accepted, because any trusted publisher would then pass.
    .PARAMETER Path
        Installer file to verify.
    .PARAMETER ExpectedSha256
        Expected SHA-256 as 64 hex characters.
    .PARAMETER ExpectedSignerThumbprint
        Expected signer certificate thumbprint as 40 hex characters.
    .EXAMPLE
        Test-MeshInstallerTrust -Path $installer -ExpectedSha256 $ExpectedSha256
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path,

        [Parameter()]
        [string]$ExpectedSha256,

        [Parameter()]
        [string]$ExpectedSignerThumbprint
    )

    if ((-not $ExpectedSha256) -and (-not $ExpectedSignerThumbprint)) {
        Write-Warning -Message 'No SHA-256 and no signer thumbprint were supplied. The installer cannot be verified.'
        return $false
    }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        Write-Warning -Message 'The installer file does not exist.'
        return $false
    }

    if ($ExpectedSha256) {
        $expectedHash = ($ExpectedSha256 -replace '\s', '').ToLowerInvariant()
        if ($expectedHash -notmatch '^[0-9a-f]{64}$') {
            Write-Warning -Message 'ExpectedSha256 is not 64 hex characters.'
            return $false
        }
        $actualHash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            Write-Warning -Message "SHA-256 mismatch. Expected $expectedHash, got $actualHash."
            return $false
        }
    }

    if ($ExpectedSignerThumbprint) {
        $expectedThumbprint = ($ExpectedSignerThumbprint -replace '[^0-9A-Fa-f]', '').ToUpperInvariant()
        if ($expectedThumbprint.Length -ne 40) {
            Write-Warning -Message 'ExpectedSignerThumbprint is not 40 hex characters.'
            return $false
        }
        $signature = Get-AuthenticodeSignature -LiteralPath $Path
        if ([string]$signature.Status -ne 'Valid') {
            Write-Warning -Message "Authenticode status is $($signature.Status), not Valid."
            return $false
        }
        if (($null -eq $signature.SignerCertificate) -or ($signature.SignerCertificate.Thumbprint.ToUpperInvariant() -ne $expectedThumbprint)) {
            Write-Warning -Message 'The installer is signed by a different certificate than the pinned one.'
            return $false
        }
    }

    return $true
}

function Get-MeshAgentArchitectureId {
    <#
    .SYNOPSIS
        Returns the MeshCentral agent ID for this machine's processor architecture.
    .DESCRIPTION
        MeshCentral identifies Windows service agents by number: 4 for x64, 43 for ARM64 and
        3 for 32-bit x86. The native architecture is used even from a 32-bit host process.
    .EXAMPLE
        Get-MeshAgentArchitectureId
    #>
    [CmdletBinding()]
    [OutputType([int])]
    param()

    $architecture = $env:PROCESSOR_ARCHITEW6432
    if (-not $architecture) {
        $architecture = $env:PROCESSOR_ARCHITECTURE
    }
    switch ($architecture) {
        'AMD64' { return 4 }
        'ARM64' { return 43 }
        'x86' { return 3 }
        default { throw "Unsupported processor architecture: $architecture" }
    }
}

function Get-MeshInstallerUri {
    <#
    .SYNOPSIS
        Builds the MeshCentral agent download URL for one device group.
    .DESCRIPTION
        Validates that the server URL is https with no credentials, query or fragment, and
        that the device group ID has the shape MeshCentral uses, then returns
        <server>/meshagents?id=<agent id>&meshid=<group id>.
    .PARAMETER ServerUrl
        Public https:// URL of the MeshCentral server.
    .PARAMETER MeshGroupId
        Device group ID, with or without the leading "mesh/<domain>/".
    .PARAMETER AgentId
        MeshCentral agent ID for the processor architecture.
    .EXAMPLE
        Get-MeshInstallerUri -ServerUrl 'https://mesh.example.com' -MeshGroupId $MeshGroupId -AgentId 4
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$ServerUrl,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$MeshGroupId,

        [Parameter(Mandatory)]
        [ValidateRange(1, 99999)]
        [int]$AgentId
    )

    $serverUri = $null
    if (-not [System.Uri]::TryCreate($ServerUrl.Trim(), [System.UriKind]::Absolute, [ref]$serverUri)) {
        throw 'ServerUrl is not a valid URL.'
    }
    if ($serverUri.Scheme -ne 'https') {
        throw 'ServerUrl must use https://.'
    }
    if ($serverUri.UserInfo -or $serverUri.Query -or $serverUri.Fragment) {
        throw 'ServerUrl must not contain credentials, a query string or a fragment.'
    }

    $groupId = $MeshGroupId.Trim()
    if ($groupId -match '^mesh/[^/]*/(.+)$') {
        $groupId = $Matches[1]
    }
    if ($groupId -notmatch '^[A-Za-z0-9@$]{64}$') {
        throw 'MeshGroupId must be the 64-character device group ID (letters, digits, @ and $).'
    }

    $base = $serverUri.GetLeftPart([System.UriPartial]::Authority) + $serverUri.AbsolutePath.TrimEnd('/')
    return '{0}/meshagents?id={1}&meshid={2}' -f $base, $AgentId, [System.Uri]::EscapeDataString($groupId)
}

# ---- Main ---------------------------------------------------------------------

$exitCode = 1
$workFolder = $null
$state = $null
try {
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object -TypeName System.Security.Principal.WindowsPrincipal -ArgumentList $identity
    if (-not $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'This script must run elevated (SYSTEM or an administrator).'
    }

    if (-not $ServerUrl) {
        throw 'ServerUrl is not set. Pass -ServerUrl or set MESH_SERVER_URL.'
    }
    if (-not $MeshGroupId) {
        throw 'MeshGroupId is not set. Pass -MeshGroupId or set MESH_GROUP_ID.'
    }
    if ((-not $ExpectedSha256) -and (-not $ExpectedSignerThumbprint)) {
        throw 'Refusing to install: set MESH_INSTALLER_SHA256, MESH_SIGNER_THUMBPRINT, or both.'
    }

    $agentId = Get-MeshAgentArchitectureId
    $installerUri = Get-MeshInstallerUri -ServerUrl $ServerUrl -MeshGroupId $MeshGroupId -AgentId $agentId
    $targetHost = ([System.Uri]$installerUri).Host

    $state = Get-MeshAgentState -ServiceName $ServiceName
    # An agent that has not recorded its server yet is treated as belonging to this one,
    # so a repeated run never reinstalls in a loop. Use -Force to override.
    $sameServer = ((-not $state.ServerHost) -or ($state.ServerHost -eq $targetHost))

    if ($state.Installed -and $sameServer -and (-not $Force)) {
        Write-Verbose -Message 'MeshAgent is already installed for this server.'
        $exitCode = 0
    }
    else {
        # Windows PowerShell 5.1 negotiates old protocols by default. Allow TLS 1.2 only.
        [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12

        $workFolder = Join-Path -Path ([System.IO.Path]::GetTempPath()) -ChildPath ('MeshAgentDeploy-' + [guid]::NewGuid().ToString('N'))
        $null = New-Item -Path $workFolder -ItemType Directory
        $installer = Join-Path -Path $workFolder -ChildPath 'meshagent-setup.exe'

        $download = @{
            Uri                = $installerUri
            OutFile            = $installer
            UseBasicParsing    = $true
            MaximumRedirection = 0
            TimeoutSec         = 300
        }
        Invoke-WebRequest @download

        $trust = @{
            Path                     = $installer
            ExpectedSha256           = $ExpectedSha256
            ExpectedSignerThumbprint = $ExpectedSignerThumbprint
        }
        if (-not (Test-MeshInstallerTrust @trust)) {
            Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
            throw 'Installer verification failed. The installer was not run.'
        }

        if ($state.BinaryFound -and ((-not $sameServer) -or $Force)) {
            $removal = @{
                FilePath     = $state.BinaryPath
                ArgumentList = '-fulluninstall'
                Wait         = $true
                PassThru     = $true
                WindowStyle  = 'Hidden'
            }
            $null = Start-Process @removal
        }

        $install = @{
            FilePath     = $installer
            ArgumentList = '-fullinstall'
            Wait         = $true
            PassThru     = $true
            WindowStyle  = 'Hidden'
        }
        $process = Start-Process @install
        if ($process.ExitCode -ne 0) {
            throw "The MeshAgent installer exited with code $($process.ExitCode)."
        }

        $deadline = (Get-Date).AddSeconds(90)
        do {
            Start-Sleep -Seconds 3
            $state = Get-MeshAgentState -ServiceName $ServiceName
        } while ((-not ($state.Installed -and ($state.ServiceStatus -eq 'Running'))) -and ((Get-Date) -lt $deadline))

        if (-not ($state.Installed -and ($state.ServiceStatus -eq 'Running'))) {
            throw "The MeshAgent service '$ServiceName' is not running after the install (status: $($state.ServiceStatus))."
        }
        $exitCode = 0
    }
}
catch {
    Write-Warning -Message "MeshAgent rollout failed: $($_.Exception.Message)"
    $exitCode = 1
}
finally {
    if ($workFolder -and (Test-Path -LiteralPath $workFolder)) {
        Remove-Item -LiteralPath $workFolder -Recurse -Force -ErrorAction SilentlyContinue
    }
}

if (($exitCode -eq 0) -and ($null -ne $state)) {
    $summary = 'MeshAgent OK: service={0}; status={1}; server={2}; nodeIdHex={3}' -f @(
        $state.ServiceName
        $state.ServiceStatus
        $state.ServerHost
        $state.NodeIdHex
    )
    Write-Output -InputObject $summary
}
exit $exitCode
