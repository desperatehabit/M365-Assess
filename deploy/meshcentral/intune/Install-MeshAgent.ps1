<#
.SYNOPSIS
    Silently installs the MeshCentral MeshAgent for one client device group, after verifying the installer.
.DESCRIPTION
    Install command for an Intune Win32 app (see README.md in this folder). It also runs from
    any tool that can start PowerShell as SYSTEM.

    The script gets the device-group-specific MeshAgent installer in one of two ways:
      Download  -ServerUrl and -MeshGroupId. Fetches
                https://<server>/meshagents?id=<arch>&meshid=<group> over TLS 1.2, with
                redirects refused. This is the same URL the portal's deploy-script endpoint
                generates.
      Bundled   -InstallerPath. Uses an installer that was placed in the Win32 package.
                Nothing is downloaded, so MeshCentral's lockAgentDownload can stay on.

    The installer is verified before it runs. Supply -ExpectedSha256, -ExpectedSignerThumbprint,
    or both; when both are given both must pass. With neither, the script refuses to install.
    A file that fails verification is deleted and never executed.

      -ExpectedSha256            SHA-256 of the exact installer for this device group. It
                                 changes when MeshCentral is upgraded or the group changes.
      -ExpectedSignerThumbprint  Thumbprint of the Authenticode signer. The signature must
                                 also be Valid on the device, which requires a code-signing
                                 certificate the device trusts. MeshCentral's default
                                 self-signed agent signature is not trusted; use the hash.

    Idempotent. If the agent service is already installed and reports to the same server (or
    has not recorded a server yet, or the bundled mode gives no server to compare), nothing
    is changed and the exit code is 0. If it reports to a different server it is uninstalled
    first. -Force reinstalls in every case.

    Compatible with Windows PowerShell 5.1, which is what Intune and most RMM tools run as
    SYSTEM. It uses no PowerShell 7 syntax. Exit code 0 means installed and running; 1 means
    failed. A log is written to %ProgramData%\MeshAgentDeploy\Install-MeshAgent.log. The
    device group ID is never written to the log.

    This script installs the MeshCentral agent only. It is unrelated to the read-only
    M365-Assess posture agent and must not be merged into it.
.PARAMETER ServerUrl
    Download mode. Public https:// URL of the MeshCentral server, for example
    https://mesh.example.com.
.PARAMETER MeshGroupId
    Download mode. The client's MeshCentral device group ID: the 64-character value after
    "meshid=" in the group's agent download link (letters, digits, @ and $). The portal stores
    it as meshGroupId in the client's remote-control policy. A leading "mesh//" is accepted
    and removed.
.PARAMETER InstallerPath
    Bundled mode. Path of the installer inside the package. A relative path is resolved from
    the folder this script is in.
.PARAMETER ExpectedSha256
    SHA-256 of the installer, as 64 hex characters.
.PARAMETER ExpectedSignerThumbprint
    Thumbprint (40 hex characters) of the certificate that signed the installer.
.PARAMETER ServiceName
    Windows service name of the agent. Default 'Mesh Agent'. Change it only when the
    MeshCentral server sets agentCustomization.serviceName.
.PARAMETER LogPath
    Log file. Defaults to %ProgramData%\MeshAgentDeploy\Install-MeshAgent.log.
.PARAMETER Force
    Reinstall even when the agent is already installed for the same server.
.EXAMPLE
    PS> powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Install-MeshAgent.ps1 -InstallerPath .\meshagent64-ClientGroup.exe -ExpectedSha256 0000000000000000000000000000000000000000000000000000000000000000
    Intune Win32 install command for a package that carries the installer. Replace the hash
    with the SHA-256 of the bundled file.
.EXAMPLE
    PS> powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Install-MeshAgent.ps1 -ServerUrl https://mesh.example.com -MeshGroupId AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA -ExpectedSha256 0000000000000000000000000000000000000000000000000000000000000000
    Downloads the installer for one client device group, checks its SHA-256, then installs it.
#>
[CmdletBinding(DefaultParameterSetName = 'Download')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Download')]
    [ValidateNotNullOrEmpty()]
    [string]$ServerUrl,

    [Parameter(Mandatory, ParameterSetName = 'Download')]
    [ValidateNotNullOrEmpty()]
    [string]$MeshGroupId,

    [Parameter(Mandatory, ParameterSetName = 'Bundled')]
    [ValidateNotNullOrEmpty()]
    [string]$InstallerPath,

    [Parameter()]
    [string]$ExpectedSha256,

    [Parameter()]
    [string]$ExpectedSignerThumbprint,

    [Parameter()]
    [ValidatePattern('^[A-Za-z0-9 _.-]{1,80}$')]
    [string]$ServiceName = 'Mesh Agent',

    [Parameter()]
    [string]$LogPath,

    [Parameter()]
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

function Write-MeshLog {
    <#
    .SYNOPSIS
        Appends a timestamped line to the deployment log and to the verbose stream.
    .DESCRIPTION
        Logging never fails the deployment: a log file that cannot be written is ignored.
        Nothing is written to the output stream, so callers' return values stay clean.
    .PARAMETER Message
        Text to record. Do not pass secrets or device group IDs.
    .PARAMETER LogPath
        Log file. When empty, only the verbose stream is used.
    .EXAMPLE
        Write-MeshLog -Message 'Installer verified.' -LogPath $LogPath
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Message,

        [Parameter()]
        [string]$LogPath
    )

    $line = '{0} {1}' -f (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'), $Message
    Write-Verbose -Message $line
    if ($LogPath) {
        try {
            $folder = Split-Path -Path $LogPath -Parent
            if ($folder -and (-not (Test-Path -LiteralPath $folder -PathType Container))) {
                $null = New-Item -Path $folder -ItemType Directory -Force
            }
            Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8
        }
        catch {
            Write-Verbose -Message "Could not write to the log file: $($_.Exception.Message)"
        }
    }
}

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

if ((-not $LogPath) -and $env:ProgramData) {
    $LogPath = Join-Path -Path (Join-Path -Path $env:ProgramData -ChildPath 'MeshAgentDeploy') -ChildPath 'Install-MeshAgent.log'
}

$exitCode = 1
$workFolder = $null
try {
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object -TypeName System.Security.Principal.WindowsPrincipal -ArgumentList $identity
    if (-not $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'This script must run elevated (SYSTEM or an administrator).'
    }

    if ((-not $ExpectedSha256) -and (-not $ExpectedSignerThumbprint)) {
        throw 'Refusing to install: supply -ExpectedSha256, -ExpectedSignerThumbprint, or both.'
    }

    $installerUri = $null
    $targetHost = $null
    if ($PSCmdlet.ParameterSetName -eq 'Download') {
        $agentId = Get-MeshAgentArchitectureId
        $installerUri = Get-MeshInstallerUri -ServerUrl $ServerUrl -MeshGroupId $MeshGroupId -AgentId $agentId
        $targetHost = ([System.Uri]$installerUri).Host
    }

    $state = Get-MeshAgentState -ServiceName $ServiceName
    # An agent that has not recorded its server yet is treated as belonging to this one,
    # so a repeated run never reinstalls in a loop. Use -Force to override.
    $sameServer = ((-not $targetHost) -or (-not $state.ServerHost) -or ($state.ServerHost -eq $targetHost))

    if ($state.Installed -and $sameServer -and (-not $Force)) {
        Write-MeshLog -Message "MeshAgent service '$ServiceName' is already installed (status $($state.ServiceStatus)). Nothing to do." -LogPath $LogPath
        $exitCode = 0
    }
    else {
        $installer = $null
        if ($PSCmdlet.ParameterSetName -eq 'Download') {
            # Windows PowerShell 5.1 negotiates old protocols by default. Allow TLS 1.2 only.
            [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12

            $workFolder = Join-Path -Path ([System.IO.Path]::GetTempPath()) -ChildPath ('MeshAgentDeploy-' + [guid]::NewGuid().ToString('N'))
            $null = New-Item -Path $workFolder -ItemType Directory
            $installer = Join-Path -Path $workFolder -ChildPath 'meshagent-setup.exe'

            Write-MeshLog -Message "Downloading the MeshAgent installer (agent id $agentId) from $targetHost." -LogPath $LogPath
            $download = @{
                Uri                = $installerUri
                OutFile            = $installer
                UseBasicParsing    = $true
                MaximumRedirection = 0
                TimeoutSec         = 300
            }
            Invoke-WebRequest @download
        }
        else {
            $installer = $InstallerPath
            if (-not [System.IO.Path]::IsPathRooted($installer)) {
                $installer = Join-Path -Path $PSScriptRoot -ChildPath $installer
            }
            if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
                throw "Bundled installer not found: $InstallerPath"
            }
        }

        $trust = @{
            Path                     = $installer
            ExpectedSha256           = $ExpectedSha256
            ExpectedSignerThumbprint = $ExpectedSignerThumbprint
        }
        if (-not (Test-MeshInstallerTrust @trust)) {
            if ($workFolder) {
                Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
            }
            throw 'Installer verification failed. The installer was not run.'
        }
        Write-MeshLog -Message 'Installer verified.' -LogPath $LogPath

        if ($state.BinaryFound -and ((-not $sameServer) -or $Force)) {
            Write-MeshLog -Message "Removing the existing MeshAgent (server $($state.ServerHost)) before reinstalling." -LogPath $LogPath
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

        if ($state.Installed -and ($state.ServiceStatus -eq 'Running')) {
            Write-MeshLog -Message "MeshAgent installed and running. Node ID (hex): $($state.NodeIdHex)" -LogPath $LogPath
            $exitCode = 0
        }
        else {
            throw "The MeshAgent service '$ServiceName' is not running after the install (status: $($state.ServiceStatus))."
        }
    }
}
catch {
    Write-MeshLog -Message "FAILED: $($_.Exception.Message)" -LogPath $LogPath
    Write-Warning -Message "MeshAgent install failed: $($_.Exception.Message)"
    $exitCode = 1
}
finally {
    if ($workFolder -and (Test-Path -LiteralPath $workFolder)) {
        Remove-Item -LiteralPath $workFolder -Recurse -Force -ErrorAction SilentlyContinue
    }
}

if ($exitCode -eq 0) {
    Write-Output -InputObject 'MeshAgent is installed.'
}
exit $exitCode
