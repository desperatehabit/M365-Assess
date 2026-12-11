<#
.SYNOPSIS
    Silently removes the MeshCentral MeshAgent.
.DESCRIPTION
    Uninstall command for an Intune Win32 app. It also runs from any tool that can start
    PowerShell as SYSTEM, so it is the uninstall template for RMM use as well.

    The script runs the installed agent's own uninstaller (MeshAgent.exe -fulluninstall),
    then waits for the Windows service to disappear. If the executable is missing but the
    service entry is still registered, the service is stopped and deleted with sc.exe.

    Idempotent. When no agent is installed the script changes nothing and exits 0.

    Removing the agent from the device does not remove the device from MeshCentral. Delete
    the device in MeshCentral, and its link in the portal, when a machine is retired.

    Compatible with Windows PowerShell 5.1. Exit code 0 means the agent is absent; 1 means
    the removal failed. A log is written to %ProgramData%\MeshAgentDeploy\Uninstall-MeshAgent.log.
.PARAMETER ServiceName
    Windows service name of the agent. Default 'Mesh Agent'.
.PARAMETER LogPath
    Log file. Defaults to %ProgramData%\MeshAgentDeploy\Uninstall-MeshAgent.log.
.EXAMPLE
    PS> powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Uninstall-MeshAgent.ps1
    Intune Win32 uninstall command.
#>
[CmdletBinding()]
param(
    [Parameter()]
    [ValidatePattern('^[A-Za-z0-9 _.-]{1,80}$')]
    [string]$ServiceName = 'Mesh Agent',

    [Parameter()]
    [string]$LogPath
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

# ---- Main ---------------------------------------------------------------------

if ((-not $LogPath) -and $env:ProgramData) {
    $LogPath = Join-Path -Path (Join-Path -Path $env:ProgramData -ChildPath 'MeshAgentDeploy') -ChildPath 'Uninstall-MeshAgent.log'
}

$exitCode = 1
try {
    $state = Get-MeshAgentState -ServiceName $ServiceName
    if ((-not $state.ServiceFound) -and (-not $state.BinaryFound)) {
        Write-MeshLog -Message "MeshAgent service '$ServiceName' is not installed. Nothing to do." -LogPath $LogPath
        $exitCode = 0
    }
    else {
        $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object -TypeName System.Security.Principal.WindowsPrincipal -ArgumentList $identity
        if (-not $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
            throw 'This script must run elevated (SYSTEM or an administrator).'
        }

        if ($state.BinaryFound) {
            Write-MeshLog -Message "Running the agent uninstaller for service '$ServiceName'." -LogPath $LogPath
            $removal = @{
                FilePath     = $state.BinaryPath
                ArgumentList = '-fulluninstall'
                Wait         = $true
                PassThru     = $true
                WindowStyle  = 'Hidden'
            }
            $process = Start-Process @removal
            Write-MeshLog -Message "The agent uninstaller exited with code $($process.ExitCode)." -LogPath $LogPath
        }

        $deadline = (Get-Date).AddSeconds(60)
        do {
            Start-Sleep -Seconds 2
            $state = Get-MeshAgentState -ServiceName $ServiceName
        } while ($state.ServiceFound -and ((Get-Date) -lt $deadline))

        if ($state.ServiceFound) {
            Write-MeshLog -Message 'The service entry is still registered. Stopping and deleting it.' -LogPath $LogPath
            Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
            $scPath = Join-Path -Path $env:SystemRoot -ChildPath 'System32\sc.exe'
            $deletion = @{
                FilePath     = $scPath
                ArgumentList = @('delete', ('"{0}"' -f $ServiceName))
                Wait         = $true
                PassThru     = $true
                WindowStyle  = 'Hidden'
            }
            $null = Start-Process @deletion
            Start-Sleep -Seconds 2
            $state = Get-MeshAgentState -ServiceName $ServiceName
        }

        if ($state.ServiceFound) {
            throw "The service '$ServiceName' is still registered after the uninstall."
        }
        Write-MeshLog -Message 'MeshAgent removed.' -LogPath $LogPath
        $exitCode = 0
    }
}
catch {
    Write-MeshLog -Message "FAILED: $($_.Exception.Message)" -LogPath $LogPath
    Write-Warning -Message "MeshAgent uninstall failed: $($_.Exception.Message)"
    $exitCode = 1
}

if ($exitCode -eq 0) {
    Write-Output -InputObject 'MeshAgent is not installed.'
}
exit $exitCode
