<#
.SYNOPSIS
    Detection script for the MeshCentral MeshAgent, for an Intune Win32 app detection rule.
.DESCRIPTION
    Intune treats an app as installed when its detection script exits with code 0 and writes
    something to standard output. This script writes one line and exits 0 when the agent is
    installed, and writes nothing and exits 1 when it is not.

    Installed means: the agent's Windows service exists and the executable it points to is on
    disk. A stopped service still counts as installed, so that a service an administrator
    stopped is not reinstalled on every Intune check-in. (The one-line detection script the
    portal generates treats a stopped service as not installed; either can be used.)

    Intune runs a detection script with no arguments, so every parameter is optional. The
    parameters exist for RMM tools and manual checks:
      -ExpectedServerHost  also require the agent to report to this MeshCentral host
      -RequireRunning      also require the service to be running

    The output line carries the node ID as 96 hex characters. Store that value as the
    device's meshNodeId in the portal.

    Compatible with Windows PowerShell 5.1 and safe to run as SYSTEM or as a standard user.
    It changes nothing on the device.
.PARAMETER ServiceName
    Windows service name of the agent. Default 'Mesh Agent'.
.PARAMETER ExpectedServerHost
    Optional. DNS name of the MeshCentral server the agent must report to, for example
    mesh.example.com.
.PARAMETER RequireRunning
    Optional. Treat an installed but stopped agent as not detected.
.EXAMPLE
    PS> powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Test-MeshAgent.ps1
    Runs the check the way Intune does. Exit code 0 with one line of output means detected.
.EXAMPLE
    PS> powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Test-MeshAgent.ps1 -ExpectedServerHost mesh.example.com -RequireRunning
    Stricter check from an RMM tool: the agent must be running and attached to the named server.
#>
[CmdletBinding()]
param(
    [Parameter()]
    [ValidatePattern('^[A-Za-z0-9 _.-]{1,80}$')]
    [string]$ServiceName = 'Mesh Agent',

    [Parameter()]
    [string]$ExpectedServerHost,

    [Parameter()]
    [switch]$RequireRunning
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

# ---- Main ---------------------------------------------------------------------

$detected = $false
$state = $null
try {
    $state = Get-MeshAgentState -ServiceName $ServiceName
    $detected = [bool]$state.Installed
    if ($detected -and $RequireRunning -and ($state.ServiceStatus -ne 'Running')) {
        Write-Verbose -Message "Service status is $($state.ServiceStatus)."
        $detected = $false
    }
    if ($detected -and $ExpectedServerHost -and ($state.ServerHost -ne $ExpectedServerHost.Trim())) {
        Write-Verbose -Message "The agent reports to '$($state.ServerHost)', not '$ExpectedServerHost'."
        $detected = $false
    }
}
catch {
    Write-Verbose -Message "Detection failed: $($_.Exception.Message)"
    $detected = $false
}

if ($detected) {
    $summary = 'MeshAgent detected: service={0}; status={1}; server={2}; nodeIdHex={3}' -f @(
        $state.ServiceName
        $state.ServiceStatus
        $state.ServerHost
        $state.NodeIdHex
    )
    Write-Output -InputObject $summary
    exit 0
}
exit 1
