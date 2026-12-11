<#
.SYNOPSIS
    Reads the security posture of Hyper-V hosts and reports it as fleet devices, facts and findings.
.DESCRIPTION
    A strictly read-only collector (EPIC-047). For each Hyper-V host it reads the OS
    build and installed updates, BitLocker and firewall state, installed roles, and the
    Secure Boot and virtual TPM state of each virtual machine. It changes nothing on the
    host: every command it runs there is a Get-* cmdlet or Confirm-SecureBootUEFI.

    It grades three controls from controls/manual-controls.json, one fact per host:

      HYP-PATCH-001   fail when the host OS is past its end of support or its newest
                      installed update is older than -MaxPatchAgeDays; review when the
                      host returned no update history.
      HYP-HARDEN-001  fail when a host volume is not BitLocker-protected or a firewall
                      profile is off; warning when the host has no ready TPM or also
                      runs a workload role (domain controller, DNS, DHCP, web server
                      and similar); review when BitLocker or firewall state was unreadable.
      HYP-VMSEC-001   fail when a generation 2 virtual machine has Secure Boot off;
                      warning when a virtual machine is generation 1 or has no virtual
                      TPM. The collector cannot tell which virtual machines are
                      sensitive, so it reports on all of them. A host with no virtual
                      machines gets no fact for this control.

    The output is the network posture report described in NetworkPostureHelper.ps1:
    { schemaVersion, collectorKind, collectedAt, devices[], facts[], findings[], warnings[] }.
    Each device is kind = hypervisor, platform = hyper-v, source = network-collector.

    Three ways to run it:

      Live, local    Run on the Hyper-V host itself, elevated, with no -ComputerName.
      Live, remote   -ComputerName (and -Credential) reads each host over PowerShell
                     remoting. A host that cannot be reached becomes a warning.
      Offline        -SnapshotOnly on the host writes the raw readings to a file;
                     -InputPath on another machine grades that file. Use this when the
                     host has no remoting path to the machine that reports.

    A snapshot holds no secrets: BitLocker key protectors are recorded by type only, and
    recovery passwords are never read into it.
.PARAMETER ComputerName
    The Hyper-V hosts to read over PowerShell remoting. Omit to read the local host.
.PARAMETER Credential
    The credential for PowerShell remoting. It needs local administrator rights on the
    host to read BitLocker and Hyper-V state.
.PARAMETER InputObject
    Host snapshots already in memory, as returned by -SnapshotOnly.
.PARAMETER InputPath
    A JSON file of host snapshots written by -SnapshotOnly -OutputPath.
.PARAMETER MaxPatchAgeDays
    The oldest the newest installed update may be before HYP-PATCH-001 fails.
.PARAMETER SnapshotOnly
    Return the raw host snapshots instead of the graded report.
.PARAMETER OutputPath
    Optional path to write the report (or, with -SnapshotOnly, the snapshots) as JSON.
.EXAMPLE
    PS> .\Network\Get-HyperVPosture.ps1 -ComputerName 'hv01', 'hv02' -Credential (Get-Credential) -OutputPath '.\hyperv-posture.json'

    Reads two hosts over PowerShell remoting and saves the report for upload to the portal.
.EXAMPLE
    PS> .\Network\Get-HyperVPosture.ps1 -SnapshotOnly -OutputPath 'C:\Temp\hv01-snapshot.json'
    PS> .\Network\Get-HyperVPosture.ps1 -InputPath '.\hv01-snapshot.json'

    Captures the raw readings on an isolated host, then grades the file somewhere else.
.EXAMPLE
    PS> (.\Network\Get-HyperVPosture.ps1).findings | Format-Table checkId, status, currentValue

    Reads the local host and lists one row per control.
#>
[CmdletBinding(DefaultParameterSetName = 'Live')]
[OutputType([PSCustomObject])]
param(
    [Parameter(ParameterSetName = 'Live')]
    [ValidateNotNullOrEmpty()]
    [string[]]$ComputerName,

    [Parameter(ParameterSetName = 'Live')]
    [ValidateNotNull()]
    [pscredential]$Credential,

    [Parameter(Mandatory, ParameterSetName = 'Snapshot')]
    [AllowEmptyCollection()]
    [object[]]$InputObject,

    [Parameter(Mandatory, ParameterSetName = 'Path')]
    [ValidateNotNullOrEmpty()]
    [string]$InputPath,

    [Parameter()]
    [ValidateRange(1, 3650)]
    [int]$MaxPatchAgeDays = 45,

    [Parameter(ParameterSetName = 'Live')]
    [switch]$SnapshotOnly,

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$OutputPath
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'NetworkPostureHelper.ps1')

# Runs on the Hyper-V host. Read-only: Get-* cmdlets and Confirm-SecureBootUEFI only. It is
# self-contained because PowerShell remoting sends it to the host without this script's
# functions. Every value is reduced to text, numbers and booleans so a snapshot is the
# same whether it was read locally, read over remoting, or loaded from a JSON file.
$script:HyperVSnapshotScript = {
    $sectionErrors = [System.Collections.Generic.List[string]]::new()
    $utcFormat = "yyyy-MM-dd'T'HH:mm:ss.fff'Z'"

    function Read-HostSection {
        param([string]$Name, [scriptblock]$Action)
        try {
            & $Action
        }
        catch {
            $message = [string]$_.Exception.Message
            if ($message.Length -gt 200) { $message = $message.Substring(0, 200) }
            $sectionErrors.Add("${Name}: $message")
        }
    }

    $os = Read-HostSection -Name 'os' -Action {
        $cim = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
        $registry = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction Stop
        $lastBoot = $null
        if ($cim.LastBootUpTime) { $lastBoot = $cim.LastBootUpTime.ToUniversalTime().ToString($utcFormat) }
        [pscustomobject]@{
            caption          = [string]$cim.Caption
            version          = [string]$cim.Version
            buildNumber      = [string]$cim.BuildNumber
            updateRevision   = $registry.UBR
            installationType = [string]$registry.InstallationType
            lastBootUpTime   = $lastBoot
        }
    }

    $hardware = Read-HostSection -Name 'hardware' -Action {
        $system = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop
        $bios = Get-CimInstance -ClassName Win32_BIOS -ErrorAction Stop
        [pscustomobject]@{
            manufacturer = [string]$system.Manufacturer
            model        = [string]$system.Model
            serialNumber = [string]$bios.SerialNumber
        }
    }

    $network = Read-HostSection -Name 'network' -Action {
        $adapters = @(Get-CimInstance -ClassName Win32_NetworkAdapterConfiguration -Filter 'IPEnabled = TRUE' -ErrorAction Stop)
        $adapter = $adapters | Where-Object { $_.DefaultIPGateway } | Select-Object -First 1
        if (-not $adapter) { $adapter = $adapters | Select-Object -First 1 }
        if ($adapter) {
            [pscustomobject]@{
                ipAddress  = [string](@($adapter.IPAddress) | Where-Object { $_ -notmatch ':' } | Select-Object -First 1)
                macAddress = [string]$adapter.MACAddress
            }
        }
    }

    $hotfixes = Read-HostSection -Name 'hotfixes' -Action {
        $installed = @(Get-HotFix -ErrorAction Stop | Where-Object { $_.InstalledOn } |
                Sort-Object -Property InstalledOn -Descending | Select-Object -First 20)
        , @($installed | ForEach-Object {
                [pscustomobject]@{
                    hotFixId    = [string]$_.HotFixID
                    installedOn = $_.InstalledOn.ToString('yyyy-MM-dd')
                    description = [string]$_.Description
                }
            })
    }

    # KeyProtector objects hold the recovery password, so only their type names are read.
    $bitLocker = Read-HostSection -Name 'bitLocker' -Action {
        if (-not (Get-Command -Name 'Get-BitLockerVolume' -ErrorAction SilentlyContinue)) {
            $sectionErrors.Add('bitLocker: the BitLocker feature is not installed on the host')
            return , @()
        }
        , @(Get-BitLockerVolume -ErrorAction Stop | ForEach-Object {
                [pscustomobject]@{
                    mountPoint        = [string]$_.MountPoint
                    volumeType        = [string]$_.VolumeType
                    protectionStatus  = [string]$_.ProtectionStatus
                    volumeStatus      = [string]$_.VolumeStatus
                    encryptionMethod  = [string]$_.EncryptionMethod
                    keyProtectorTypes = @($_.KeyProtector | ForEach-Object { [string]$_.KeyProtectorType })
                }
            })
    }

    $firewallProfiles = Read-HostSection -Name 'firewallProfiles' -Action {
        , @(Get-NetFirewallProfile -ErrorAction Stop | ForEach-Object {
                [pscustomobject]@{
                    name    = [string]$_.Name
                    enabled = ([string]$_.Enabled -eq 'True')
                }
            })
    }

    $secureBoot = Read-HostSection -Name 'secureBoot' -Action {
        [bool](Confirm-SecureBootUEFI -ErrorAction Stop)
    }

    $tpm = Read-HostSection -Name 'tpm' -Action {
        $state = Get-Tpm -ErrorAction Stop
        [pscustomobject]@{
            present = [bool]$state.TpmPresent
            ready   = [bool]$state.TpmReady
        }
    }

    $installedRoles = Read-HostSection -Name 'installedRoles' -Action {
        if (Get-Command -Name 'Get-WindowsFeature' -ErrorAction SilentlyContinue) {
            , @(Get-WindowsFeature -ErrorAction Stop |
                    Where-Object { $_.Installed -and $_.FeatureType -eq 'Role' } |
                    ForEach-Object { [string]$_.Name })
        }
    }

    $virtualMachines = Read-HostSection -Name 'virtualMachines' -Action {
        , @(Get-VM -ErrorAction Stop | ForEach-Object {
                $vm = $_
                $entry = [ordered]@{
                    name       = [string]$vm.Name
                    generation = [int]$vm.Generation
                    state      = [string]$vm.State
                    secureBoot = $null
                    tpmEnabled = $null
                    shielded   = $null
                }
                try {
                    if ([int]$vm.Generation -ge 2) {
                        $entry.secureBoot = [string](Get-VMFirmware -VM $vm -ErrorAction Stop).SecureBoot
                    }
                    $security = Get-VMSecurity -VM $vm -ErrorAction Stop
                    $entry.tpmEnabled = [bool]$security.TpmEnabled
                    $entry.shielded = [bool]$security.Shielded
                }
                catch {
                    $sectionErrors.Add("virtualMachine '$($vm.Name)': $([string]$_.Exception.Message)")
                }
                [pscustomobject]$entry
            })
    }

    [pscustomobject]@{
        snapshotVersion  = '1.0.0'
        collectedAt      = [datetime]::UtcNow.ToString($utcFormat)
        computerName     = [string]$env:COMPUTERNAME
        os               = $os
        hardware         = $hardware
        network          = $network
        hotfixes         = $hotfixes
        bitLocker        = $bitLocker
        firewallProfiles = $firewallProfiles
        secureBoot       = $secureBoot
        tpm              = $tpm
        installedRoles   = $installedRoles
        virtualMachines  = $virtualMachines
        errors           = $sectionErrors.ToArray()
    }
}

function Get-HyperVServerLifecycle {
    <#
    .SYNOPSIS
        Returns the Windows Server release and end-of-support date for an OS build number.
    .DESCRIPTION
        Dates are the end of extended support Microsoft publishes for each release.
        Returns $null for a build that is not a known Windows Server release.
    .PARAMETER BuildNumber
        The OS build number, for example 20348.
    .EXAMPLE
        Get-HyperVServerLifecycle -BuildNumber '20348'
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyString()]
        [string]$BuildNumber
    )

    $releases = @{
        '9200'  = @{ Name = 'Windows Server 2012'; EndOfSupport = '2023-10-10' }
        '9600'  = @{ Name = 'Windows Server 2012 R2'; EndOfSupport = '2023-10-10' }
        '14393' = @{ Name = 'Windows Server 2016'; EndOfSupport = '2027-01-12' }
        '17763' = @{ Name = 'Windows Server 2019'; EndOfSupport = '2029-01-09' }
        '20348' = @{ Name = 'Windows Server 2022'; EndOfSupport = '2031-10-14' }
        '26100' = @{ Name = 'Windows Server 2025'; EndOfSupport = '2034-10-10' }
    }
    $key = ([string]$BuildNumber).Trim()
    if (-not $releases.ContainsKey($key)) { return $null }
    [PSCustomObject]@{
        Name         = $releases[$key].Name
        EndOfSupport = $releases[$key].EndOfSupport
    }
}

function Get-HyperVPatchGrade {
    <#
    .SYNOPSIS
        Grades HYP-PATCH-001 for one host snapshot.
    .DESCRIPTION
        fail when the Windows Server release is past its end of support, or when the
        newest installed update is older than -MaxPatchAgeDays. review when the host
        returned no dated update. Returns Grade, Summary, CurrentValue and Raw.
    .PARAMETER Snapshot
        The host snapshot.
    .PARAMETER AsOf
        The time the snapshot was taken.
    .PARAMETER MaxPatchAgeDays
        The oldest the newest installed update may be.
    .EXAMPLE
        Get-HyperVPatchGrade -Snapshot $snapshot -AsOf $asOf -MaxPatchAgeDays 45
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [object]$Snapshot,

        [Parameter(Mandatory)]
        [datetime]$AsOf,

        [Parameter(Mandatory)]
        [int]$MaxPatchAgeDays
    )

    $invariant = [System.Globalization.CultureInfo]::InvariantCulture
    $needsReview = 'review'
    $os = Get-NetworkPostureValue -InputObject $Snapshot -Name 'os'
    $build = [string](Get-NetworkPostureValue -InputObject $os -Name 'buildNumber')
    $version = Get-HyperVOsVersion -Snapshot $Snapshot
    $lifecycle = Get-HyperVServerLifecycle -BuildNumber $build

    $newest = $null
    foreach ($hotfix in @(Get-NetworkPostureList -InputObject $Snapshot -Name 'hotfixes')) {
        $installedOn = ConvertTo-NetworkPostureTimestamp -Value (Get-NetworkPostureValue -InputObject $hotfix -Name 'installedOn')
        if ($installedOn -and (-not $newest -or $installedOn -gt $newest.InstalledOn)) {
            $newest = [PSCustomObject]@{
                InstalledOn = $installedOn
                HotFixId    = [string](Get-NetworkPostureValue -InputObject $hotfix -Name 'hotFixId')
            }
        }
    }

    $ageDays = $null
    if ($newest) {
        $installedDate = [datetime]::Parse($newest.InstalledOn, $invariant, [System.Globalization.DateTimeStyles]::AdjustToUniversal)
        $ageDays = [int][Math]::Max(0, [Math]::Floor(($AsOf.ToUniversalTime() - $installedDate).TotalDays))
    }

    $buildText = 'unknown build'
    if ($version) { $buildText = "build $version" }
    $grade = 'pass'
    if ($lifecycle -and $lifecycle.EndOfSupport -le $AsOf.ToUniversalTime().ToString('yyyy-MM-dd', $invariant)) {
        $grade = 'fail'
        $summary = "$($lifecycle.Name) reached end of support on $($lifecycle.EndOfSupport)"
    }
    elseif (-not $newest) {
        $grade = $needsReview
        $summary = 'The host returned no installed-update history, so patch recency could not be checked'
    }
    elseif ($ageDays -gt $MaxPatchAgeDays) {
        $grade = 'fail'
        $summary = "The newest installed update ($($newest.HotFixId)) is $ageDays days old; the limit is $MaxPatchAgeDays days"
    }
    else {
        $summary = "The newest installed update ($($newest.HotFixId)) is $ageDays days old"
    }

    $current = "OS $buildText; no update history"
    if ($newest) {
        $current = "OS $buildText; newest update $($newest.HotFixId) installed $($newest.InstalledOn.Substring(0, 10))"
    }

    $release = $null
    $endOfSupport = $null
    if ($lifecycle) {
        $release = $lifecycle.Name
        $endOfSupport = $lifecycle.EndOfSupport
    }
    $newestId = $null
    $newestOn = $null
    if ($newest) {
        $newestId = $newest.HotFixId
        $newestOn = $newest.InstalledOn.Substring(0, 10)
    }

    [PSCustomObject]@{
        Grade            = $grade
        Summary          = $summary
        CurrentValue     = $current
        RecommendedValue = "Supported OS release with an update installed in the last $MaxPatchAgeDays days"
        Raw              = [ordered]@{
            osBuild             = $version
            release             = $release
            endOfSupport        = $endOfSupport
            newestUpdateId      = $newestId
            newestUpdateOn      = $newestOn
            newestUpdateAgeDays = $ageDays
            maxPatchAgeDays     = $MaxPatchAgeDays
        }
    }
}

function Get-HyperVHardeningGrade {
    <#
    .SYNOPSIS
        Grades HYP-HARDEN-001 for one host snapshot.
    .DESCRIPTION
        fail when a fixed volume is not BitLocker-protected or a Windows Firewall
        profile is off. warning when the only issues are a host with no ready TPM or
        workload roles installed beside Hyper-V. review when BitLocker or firewall
        state could not be read. The host's own Secure Boot state is recorded in Raw
        but not graded. Returns Grade, Summary, CurrentValue and Raw.
    .PARAMETER Snapshot
        The host snapshot.
    .EXAMPLE
        Get-HyperVHardeningGrade -Snapshot $snapshot
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [object]$Snapshot
    )

    $needsReview = 'review'
    $grades = [System.Collections.Generic.List[string]]::new()
    $issues = [System.Collections.Generic.List[string]]::new()

    # BitLocker: every operating system and fixed data volume must be protected.
    $volumesRead = Test-NetworkPostureValue -InputObject $Snapshot -Name 'bitLocker'
    $volumes = @(Get-NetworkPostureList -InputObject $Snapshot -Name 'bitLocker')
    $unprotected = @()
    if (-not $volumesRead) {
        $grades.Add($needsReview)
        $issues.Add('BitLocker state could not be read')
    }
    else {
        $unprotected = @($volumes | Where-Object {
                [string](Get-NetworkPostureValue -InputObject $_ -Name 'protectionStatus') -ne 'On'
            } | ForEach-Object { [string](Get-NetworkPostureValue -InputObject $_ -Name 'mountPoint') })
        if ($volumes.Count -eq 0) {
            $grades.Add('fail')
            $issues.Add('BitLocker is not in use on the host')
        }
        elseif ($unprotected.Count -gt 0) {
            $grades.Add('fail')
            $issues.Add("BitLocker protection is off on $($unprotected -join ', ')")
        }
        else {
            $grades.Add('pass')
        }
    }

    # Firewall: every profile must be on.
    $profiles = @(Get-NetworkPostureList -InputObject $Snapshot -Name 'firewallProfiles')
    $profilesOff = @()
    if ($profiles.Count -eq 0) {
        $grades.Add($needsReview)
        $issues.Add('Windows Firewall state could not be read')
    }
    else {
        $profilesOff = @($profiles | Where-Object {
                (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $_ -Name 'enabled')) -ne $true
            } | ForEach-Object { [string](Get-NetworkPostureValue -InputObject $_ -Name 'name') })
        if ($profilesOff.Count -gt 0) {
            $grades.Add('fail')
            $issues.Add("Windows Firewall is off for the $($profilesOff -join ', ') profile(s)")
        }
        else {
            $grades.Add('pass')
        }
    }

    # TPM: BitLocker without a ready TPM depends on a weaker key protector.
    $tpm = Get-NetworkPostureValue -InputObject $Snapshot -Name 'tpm'
    $tpmReady = $null
    if ($null -ne $tpm) {
        $tpmReady = (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $tpm -Name 'present')) -eq $true -and
            (ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $tpm -Name 'ready')) -eq $true
        if (-not $tpmReady) {
            $grades.Add('warning')
            $issues.Add('The host has no ready TPM')
        }
    }

    # Roles: a hypervisor should not also be a domain controller, a web server and so on.
    $workloadRoles = @('AD-Domain-Services', 'ADCS-Cert-Authority', 'AD-Certificate', 'ADFS-Federation', 'ADLDS', 'ADRMS',
        'DHCP', 'DNS', 'Fax', 'NPAS', 'Print-Services', 'RemoteAccess', 'Remote-Desktop-Services', 'UpdateServices',
        'VolumeActivation', 'WDS', 'Web-Server')
    $roles = @(Get-NetworkPostureList -InputObject $Snapshot -Name 'installedRoles')
    $extraRoles = @($roles | Where-Object { $workloadRoles -contains [string]$_ } | ForEach-Object { [string]$_ })
    if ($extraRoles.Count -gt 0) {
        $grades.Add('warning')
        $issues.Add("The host also runs workload role(s): $($extraRoles -join ', ')")
    }

    $grade = Get-NetworkPostureStrictestGrade -Grade $grades
    $summary = 'BitLocker protects every host volume and Windows Firewall is on for every profile'
    if ($issues.Count -gt 0) { $summary = $issues -join '; ' }

    $current = "$($volumes.Count - $unprotected.Count)/$($volumes.Count) volume(s) BitLocker-protected"
    if (-not $volumesRead) { $current = 'BitLocker state unknown' }
    if ($profiles.Count -gt 0) {
        $current = "$current; firewall on for $($profiles.Count - $profilesOff.Count)/$($profiles.Count) profile(s)"
    }
    else {
        $current = "$current; firewall state unknown"
    }

    $os = Get-NetworkPostureValue -InputObject $Snapshot -Name 'os'
    [PSCustomObject]@{
        Grade            = $grade
        Summary          = $summary
        CurrentValue     = $current
        RecommendedValue = $null
        Raw              = [ordered]@{
            volumes             = @($volumes | Where-Object { $null -ne $_ } | ForEach-Object {
                    [ordered]@{
                        mountPoint        = [string](Get-NetworkPostureValue -InputObject $_ -Name 'mountPoint')
                        volumeType        = [string](Get-NetworkPostureValue -InputObject $_ -Name 'volumeType')
                        protectionStatus  = [string](Get-NetworkPostureValue -InputObject $_ -Name 'protectionStatus')
                        volumeStatus      = [string](Get-NetworkPostureValue -InputObject $_ -Name 'volumeStatus')
                        encryptionMethod  = [string](Get-NetworkPostureValue -InputObject $_ -Name 'encryptionMethod')
                        keyProtectorTypes = @(Get-NetworkPostureList -InputObject $_ -Name 'keyProtectorTypes')
                    }
                })
            firewallProfilesOff = $profilesOff
            tpmReady            = $tpmReady
            hostSecureBoot      = ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $Snapshot -Name 'secureBoot')
            installationType    = [string](Get-NetworkPostureValue -InputObject $os -Name 'installationType')
            workloadRoles       = $extraRoles
        }
    }
}

function Get-HyperVVirtualMachineGrade {
    <#
    .SYNOPSIS
        Grades HYP-VMSEC-001 for one host snapshot. Returns $null for a host with no virtual machines.
    .DESCRIPTION
        fail when a generation 2 virtual machine has Secure Boot off. warning for a
        generation 1 virtual machine (which cannot have Secure Boot or a virtual TPM)
        or a generation 2 one with no virtual TPM. review when the list or a virtual
        machine's settings could not be read. Returns Grade, Summary, CurrentValue and Raw.
    .PARAMETER Snapshot
        The host snapshot.
    .EXAMPLE
        Get-HyperVVirtualMachineGrade -Snapshot $snapshot
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [object]$Snapshot
    )

    $needsReview = 'review'
    if (-not (Test-NetworkPostureValue -InputObject $Snapshot -Name 'virtualMachines')) {
        return [PSCustomObject]@{
            Grade            = $needsReview
            Summary          = 'The virtual machine list could not be read from the host'
            CurrentValue     = 'Virtual machine state unknown'
            RecommendedValue = $null
            Raw              = [ordered]@{ virtualMachineCount = $null }
        }
    }
    $machines = @(Get-NetworkPostureList -InputObject $Snapshot -Name 'virtualMachines' | Where-Object { $null -ne $_ })
    if ($machines.Count -eq 0) { return $null }

    $rows = [System.Collections.Generic.List[object]]::new()
    $secureBootOff = [System.Collections.Generic.List[string]]::new()
    $generationOne = [System.Collections.Generic.List[string]]::new()
    $noTpm = [System.Collections.Generic.List[string]]::new()
    $unread = [System.Collections.Generic.List[string]]::new()

    foreach ($machine in $machines) {
        $name = [string](Get-NetworkPostureValue -InputObject $machine -Name 'name')
        $generation = [int](Get-NetworkPostureValue -InputObject $machine -Name 'generation')
        $secureBoot = Get-NetworkPostureValue -InputObject $machine -Name 'secureBoot'
        $tpmEnabled = ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $machine -Name 'tpmEnabled')

        if ($generation -lt 2) {
            $generationOne.Add($name)
        }
        elseif ($null -eq $secureBoot -or $null -eq $tpmEnabled) {
            $unread.Add($name)
        }
        else {
            if ((ConvertTo-NetworkPostureBoolean -Value $secureBoot) -ne $true) { $secureBootOff.Add($name) }
            if ($tpmEnabled -ne $true) { $noTpm.Add($name) }
        }
        $secureBootText = $null
        if ($null -ne $secureBoot) { $secureBootText = [string]$secureBoot }
        $rows.Add([ordered]@{
                name       = $name
                generation = $generation
                state      = [string](Get-NetworkPostureValue -InputObject $machine -Name 'state')
                secureBoot = $secureBootText
                tpmEnabled = $tpmEnabled
                shielded   = ConvertTo-NetworkPostureBoolean -Value (Get-NetworkPostureValue -InputObject $machine -Name 'shielded')
            })
    }

    $grades = [System.Collections.Generic.List[string]]::new()
    $issues = [System.Collections.Generic.List[string]]::new()
    $grades.Add('pass')
    if ($secureBootOff.Count -gt 0) {
        $grades.Add('fail')
        $issues.Add("Secure Boot is off on $($secureBootOff.Count) generation 2 virtual machine(s): $($secureBootOff -join ', ')")
    }
    if ($generationOne.Count -gt 0) {
        $grades.Add('warning')
        $issues.Add("$($generationOne.Count) generation 1 virtual machine(s) cannot use Secure Boot or a virtual TPM: $($generationOne -join ', ')")
    }
    if ($noTpm.Count -gt 0) {
        $grades.Add('warning')
        $issues.Add("$($noTpm.Count) virtual machine(s) have no virtual TPM: $($noTpm -join ', ')")
    }
    if ($unread.Count -gt 0) {
        $grades.Add($needsReview)
        $issues.Add("Security settings could not be read for $($unread.Count) virtual machine(s): $($unread -join ', ')")
    }

    $compliant = $machines.Count - @($secureBootOff + $generationOne + $noTpm + $unread | Select-Object -Unique).Count
    $summary = "All $($machines.Count) virtual machine(s) are generation 2 with Secure Boot on and a virtual TPM"
    if ($issues.Count -gt 0) { $summary = $issues -join '; ' }

    [PSCustomObject]@{
        Grade            = Get-NetworkPostureStrictestGrade -Grade $grades
        Summary          = $summary
        CurrentValue     = "$compliant/$($machines.Count) virtual machine(s) with Secure Boot on and a virtual TPM"
        RecommendedValue = $null
        Raw              = [ordered]@{
            virtualMachineCount = $machines.Count
            compliantCount      = $compliant
            listed              = [Math]::Min($rows.Count, 100)
            virtualMachines     = @($rows | Select-Object -First 100)
        }
    }
}

function Get-HyperVOsVersion {
    <#
    .SYNOPSIS
        Returns the full OS build of a host snapshot, for example 10.0.20348.2700.
    .DESCRIPTION
        Joins the OS version (10.0.20348) with the update revision from the registry
        (2700). Returns the plain OS version when the revision is not known.
    .PARAMETER Snapshot
        The host snapshot.
    .EXAMPLE
        Get-HyperVOsVersion -Snapshot $snapshot
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [object]$Snapshot
    )

    $os = Get-NetworkPostureValue -InputObject $Snapshot -Name 'os'
    $version = ([string](Get-NetworkPostureValue -InputObject $os -Name 'version')).Trim()
    if (-not $version) { return $null }
    $revision = Get-NetworkPostureValue -InputObject $os -Name 'updateRevision'
    if ($null -ne $revision -and [string]$revision -match '^\d+$') { return "$version.$revision" }
    $version
}

function ConvertFrom-HyperVSnapshot {
    <#
    .SYNOPSIS
        Turns one host snapshot into a device row and its fact rows.
    .DESCRIPTION
        Builds the fleet device row for the host and one fact each for HYP-PATCH-001,
        HYP-HARDEN-001 and, when the host has virtual machines, HYP-VMSEC-001. Returns
        Device, Facts, Warnings (what the host could not read) and CollectedAt. Throws
        when the snapshot has no computer name or no valid collection time.
    .PARAMETER Snapshot
        The host snapshot.
    .PARAMETER MaxPatchAgeDays
        The oldest the newest installed update may be.
    .EXAMPLE
        ConvertFrom-HyperVSnapshot -Snapshot $snapshot -MaxPatchAgeDays 45
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [object]$Snapshot,

        [Parameter(Mandatory)]
        [int]$MaxPatchAgeDays
    )

    $hostname = ([string](Get-NetworkPostureValue -InputObject $Snapshot -Name 'computerName')).Trim()
    if (-not $hostname) { throw 'A host snapshot has no computerName.' }
    $collectedAt = ConvertTo-NetworkPostureTimestamp -Value (Get-NetworkPostureValue -InputObject $Snapshot -Name 'collectedAt')
    if (-not $collectedAt) { throw "The snapshot for '$hostname' has no valid collectedAt." }
    $asOf = [datetime]::Parse($collectedAt, [System.Globalization.CultureInfo]::InvariantCulture,
        [System.Globalization.DateTimeStyles]::AdjustToUniversal)

    $os = Get-NetworkPostureValue -InputObject $Snapshot -Name 'os'
    $hardware = Get-NetworkPostureValue -InputObject $Snapshot -Name 'hardware'
    $network = Get-NetworkPostureValue -InputObject $Snapshot -Name 'network'

    # Placeholder serials that whitebox and virtual hardware report are not identifiers.
    $serial = ([string](Get-NetworkPostureValue -InputObject $hardware -Name 'serialNumber')).Trim()
    if ($serial -match '(?i)^(to be filled|default string|system serial|none|not specified|0+$|n/?a$)') { $serial = $null }

    $externalId = "hyper-v:$($hostname.ToLowerInvariant())"
    $deviceParams = @{
        ExternalId = $externalId
        Hostname   = $hostname
        Kind       = 'hypervisor'
        Platform   = 'hyper-v'
        Serial     = $serial
        MacAddress = Get-NetworkPostureValue -InputObject $network -Name 'macAddress'
        OsName     = ([string](Get-NetworkPostureValue -InputObject $os -Name 'caption')) -replace '^Microsoft\s+', ''
        OsVersion  = Get-HyperVOsVersion -Snapshot $Snapshot
        Vendor     = Get-NetworkPostureValue -InputObject $hardware -Name 'manufacturer'
        Model      = Get-NetworkPostureValue -InputObject $hardware -Name 'model'
        IpAddress  = Get-NetworkPostureValue -InputObject $network -Name 'ipAddress'
        LastSeenAt = $collectedAt
    }
    $device = ConvertTo-NetworkPostureDevice @deviceParams

    $graded = [ordered]@{
        'HYP-PATCH-001'  = @{ FactKind = 'hypervisor-patching'; Result = Get-HyperVPatchGrade -Snapshot $Snapshot -AsOf $asOf -MaxPatchAgeDays $MaxPatchAgeDays }
        'HYP-HARDEN-001' = @{ FactKind = 'disk-encryption'; Result = Get-HyperVHardeningGrade -Snapshot $Snapshot }
        'HYP-VMSEC-001'  = @{ FactKind = 'custom'; Result = Get-HyperVVirtualMachineGrade -Snapshot $Snapshot }
    }
    $facts = [System.Collections.Generic.List[object]]::new()
    foreach ($checkId in $graded.Keys) {
        $result = $graded[$checkId].Result
        if ($null -eq $result) { continue }
        $fact = @{
            DeviceExternalId = $externalId
            FactKind         = $graded[$checkId].FactKind
            CheckId          = $checkId
            Status           = $result.Grade
            Summary          = $result.Summary
            CurrentValue     = $result.CurrentValue
            RecommendedValue = $result.RecommendedValue
            ObservedAt       = $collectedAt
            Raw              = $result.Raw
        }
        $facts.Add((ConvertTo-NetworkPostureFact @fact))
    }

    $warnings = @(@(Get-NetworkPostureList -InputObject $Snapshot -Name 'errors') | Where-Object { $_ } |
            ForEach-Object { "${hostname}: $_" })

    [PSCustomObject]@{
        Device      = $device
        Facts       = $facts.ToArray()
        Warnings    = $warnings
        CollectedAt = $collectedAt
    }
}

# ------------------------------------------------------------------
# Read the snapshots
# ------------------------------------------------------------------
$snapshots = [System.Collections.Generic.List[object]]::new()
$warnings = [System.Collections.Generic.List[string]]::new()

switch ($PSCmdlet.ParameterSetName) {
    'Snapshot' {
        foreach ($item in @($InputObject)) {
            if ($null -ne $item) { $snapshots.Add($item) }
        }
    }
    'Path' {
        $content = Read-NetworkPostureJsonFile -Path $InputPath
        $nested = Get-NetworkPostureValue -InputObject $content -Name 'snapshots'
        if ($null -ne $nested) { $content = $nested }
        foreach ($item in @($content)) {
            if ($null -ne $item) { $snapshots.Add($item) }
        }
    }
    default {
        if ($ComputerName) {
            foreach ($computer in $ComputerName) {
                $remote = @{
                    ComputerName = $computer
                    ScriptBlock  = $script:HyperVSnapshotScript
                    ErrorAction  = 'Stop'
                }
                if ($Credential) { $remote.Credential = $Credential }
                try {
                    $remoteSnapshot = Invoke-Command @remote | Select-Object -First 1
                    if ($null -eq $remoteSnapshot) {
                        $warnings.Add("${computer}: the host returned no data over PowerShell remoting.")
                    }
                    else {
                        $snapshots.Add($remoteSnapshot)
                    }
                }
                catch {
                    $warnings.Add("${computer}: the host could not be read over PowerShell remoting ($($_.Exception.GetType().Name)).")
                }
            }
        }
        else {
            if (-not $IsWindows) {
                throw 'Reading the local host needs Windows. Use -ComputerName to read a remote Hyper-V host, or -InputPath to grade a snapshot.'
            }
            $snapshots.Add((& $script:HyperVSnapshotScript))
        }
    }
}

if ($SnapshotOnly) {
    $rawSnapshots = $snapshots.ToArray()
    foreach ($warning in $warnings) { Write-Warning -Message $warning }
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
$newestCollectedAt = $null

foreach ($snapshot in $snapshots) {
    $converted = ConvertFrom-HyperVSnapshot -Snapshot $snapshot -MaxPatchAgeDays $MaxPatchAgeDays
    $devices.Add($converted.Device)
    foreach ($fact in $converted.Facts) { $facts.Add($fact) }
    foreach ($warning in $converted.Warnings) { $warnings.Add($warning) }
    if (-not $newestCollectedAt -or $converted.CollectedAt -gt $newestCollectedAt) { $newestCollectedAt = $converted.CollectedAt }
}
if (-not $newestCollectedAt) { $newestCollectedAt = [datetime]::UtcNow }

$reportParams = @{
    CollectorKind = 'hyper-v'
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
