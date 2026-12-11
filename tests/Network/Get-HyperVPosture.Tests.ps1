#Requires -Modules Pester
<#
.SYNOPSIS
    Tests for Network/Get-HyperVPosture.ps1 (EPIC-047).
.DESCRIPTION
    Grading is tested from the synthetic host snapshots in tests/Fixtures/Network. The
    live paths are tested with stubbed host cmdlets and a mocked Invoke-Command; nothing
    here touches a real Hyper-V host. The stubs are defined inside BeforeAll, so they
    live in this Describe block's scope and need no cleanup.
#>

Describe 'Get-HyperVPosture' {
    BeforeAll {
        $script:collector = Join-Path -Path $PSScriptRoot -ChildPath '../../src/M365-Assess/Network/Get-HyperVPosture.ps1'
        $fixtureRoot = Join-Path -Path $PSScriptRoot -ChildPath '../Fixtures/Network'
        $script:healthyPath = Join-Path -Path $fixtureRoot -ChildPath 'hyperv-snapshot-healthy.json'
        $script:findingsPath = Join-Path -Path $fixtureRoot -ChildPath 'hyperv-snapshot-findings.json'

        function Get-TestSnapshot {
            # A fresh, editable copy of the healthy host snapshot.
            (Get-Content -Path $script:healthyPath -Raw | ConvertFrom-Json -AsHashtable).snapshots[0]
        }
        function Get-TestFact {
            param([Parameter(Mandatory)]$Report, [Parameter(Mandatory)][string]$CheckId, [string]$Device)
            $Report.facts | Where-Object { $_.checkId -eq $CheckId -and (-not $Device -or $_.deviceExternalId -eq $Device) }
        }
    }

    Context 'a compliant host' {
        BeforeAll {
            $script:report = & $script:collector -InputPath $script:healthyPath
        }

        It 'reports one hypervisor device in the portal fleet-device shape' {
            $script:report.collectorKind | Should -Be 'hyper-v'
            $script:report.collectedAt | Should -Be '2026-12-01T12:00:00.000Z'
            $script:report.devices.Count | Should -Be 1
            $device = $script:report.devices[0]
            $device.externalId | Should -Be 'hyper-v:hv-synth-01'
            $device.source | Should -Be 'network-collector'
            $device.kind | Should -Be 'hypervisor'
            $device.platform | Should -Be 'hyper-v'
            $device.hostname | Should -Be 'HV-SYNTH-01'
            $device.serial | Should -Be 'SYNTH-HV-0001'
            $device.macAddress | Should -Be '00:00:5e:00:53:01'
            $device.osName | Should -Be 'Windows Server 2022 Datacenter'
            $device.osVersion | Should -Be '10.0.20348.2700'
            $device.ipAddress | Should -Be '192.0.2.10'
            $device.lastSeenAt | Should -Be '2026-12-01T12:00:00.000Z'
        }

        It 'passes <CheckId> with fact kind <FactKind>' -ForEach @(
            @{ CheckId = 'HYP-PATCH-001'; FactKind = 'hypervisor-patching' }
            @{ CheckId = 'HYP-HARDEN-001'; FactKind = 'disk-encryption' }
            @{ CheckId = 'HYP-VMSEC-001'; FactKind = 'custom' }
        ) {
            $fact = Get-TestFact -Report $script:report -CheckId $CheckId
            $fact.status | Should -Be 'pass'
            $fact.factKind | Should -Be $FactKind
            $fact.source | Should -Be 'network-collector'
            $fact.observedAt | Should -Be '2026-12-01T12:00:00.000Z'
        }

        It 'emits exactly one fact per check and one passing finding per check' {
            $script:report.facts.Count | Should -Be 3
            $script:report.findings.Count | Should -Be 3
            $script:report.findings.status | Sort-Object -Unique | Should -Be 'Pass'
            $script:report.warnings.Count | Should -Be 0
        }

        It 'records the newest update and its age' {
            $fact = Get-TestFact -Report $script:report -CheckId 'HYP-PATCH-001'
            $fact.raw.newestUpdateId | Should -Be 'KB5000002'
            $fact.raw.newestUpdateOn | Should -Be '2026-11-12'
            $fact.raw.newestUpdateAgeDays | Should -Be 19
            $fact.raw.release | Should -Be 'Windows Server 2022'
        }
    }

    Context 'hosts with findings' {
        BeforeAll {
            $script:report = & $script:collector -InputPath $script:findingsPath
        }

        It 'reports both hosts and uses the newest snapshot time for the report' {
            $script:report.devices.externalId | Should -Be @('hyper-v:hv-synth-02', 'hyper-v:hv-synth-03')
            $script:report.collectedAt | Should -Be '2026-12-01T12:05:00.000Z'
        }

        It 'drops a placeholder serial number' {
            $script:report.devices[0].serial | Should -BeNullOrEmpty
            $script:report.devices[1].serial | Should -Be 'SYNTH-HV-0003'
        }

        It 'fails patching when the newest update is older than the limit' {
            $fact = Get-TestFact -Report $script:report -CheckId 'HYP-PATCH-001' -Device 'hyper-v:hv-synth-02'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Match '122 days old; the limit is 45 days'
        }

        It 'fails patching on an OS release that is past its end of support, however recent its updates' {
            $fact = Get-TestFact -Report $script:report -CheckId 'HYP-PATCH-001' -Device 'hyper-v:hv-synth-03'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Be 'Windows Server 2012 R2 reached end of support on 2023-10-10'
            $fact.raw.newestUpdateAgeDays | Should -Be 12
        }

        It 'fails hardening for an unprotected volume and a disabled firewall profile, and names the workload role' {
            $fact = Get-TestFact -Report $script:report -CheckId 'HYP-HARDEN-001' -Device 'hyper-v:hv-synth-02'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Match 'BitLocker protection is off on D:'
            $fact.summary | Should -Match 'Windows Firewall is off for the Public profile'
            $fact.summary | Should -Match 'workload role\(s\): DNS'
            $fact.currentValue | Should -Be '1/2 volume(s) BitLocker-protected; firewall on for 2/3 profile(s)'
            $fact.raw.workloadRoles | Should -Be @('DNS')
            $fact.raw.firewallProfilesOff | Should -Be @('Public')
        }

        It 'reviews hardening, and does not pass or fail it, when BitLocker and firewall state were unreadable' {
            $fact = Get-TestFact -Report $script:report -CheckId 'HYP-HARDEN-001' -Device 'hyper-v:hv-synth-03'
            $fact.status | Should -Be 'review'
            $fact.summary | Should -Be 'BitLocker state could not be read; Windows Firewall state could not be read'
        }

        It 'fails virtual machine security for Secure Boot off and lists generation 1 and missing virtual TPM' {
            $fact = Get-TestFact -Report $script:report -CheckId 'HYP-VMSEC-001' -Device 'hyper-v:hv-synth-02'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Match 'Secure Boot is off on 1 generation 2 virtual machine\(s\): SYNTH-DC-01'
            $fact.summary | Should -Match '1 generation 1 virtual machine\(s\).*SYNTH-LEGACY-01'
            $fact.currentValue | Should -Be '1/3 virtual machine(s) with Secure Boot on and a virtual TPM'
            $fact.raw.virtualMachines.Count | Should -Be 3
        }

        It 'reviews virtual machine security when the virtual machine list was unreadable' {
            $fact = Get-TestFact -Report $script:report -CheckId 'HYP-VMSEC-001' -Device 'hyper-v:hv-synth-03'
            $fact.status | Should -Be 'review'
        }

        It 'carries what the host could not read into the report warnings' {
            $script:report.warnings | Should -Contain 'HV-SYNTH-03: bitLocker: Access is denied.'
            $script:report.warnings.Count | Should -Be 2
        }

        It 'rolls each check up to its strictest host' {
            $byCheck = @{}
            foreach ($finding in $script:report.findings) { $byCheck[$finding.checkId] = $finding }
            $byCheck['HYP-PATCH-001'].status | Should -Be 'Fail'
            $byCheck['HYP-HARDEN-001'].status | Should -Be 'Fail'
            $byCheck['HYP-VMSEC-001'].status | Should -Be 'Fail'
            $byCheck['HYP-HARDEN-001'].evidence.failingDevices | Should -Be 1
            $byCheck['HYP-HARDEN-001'].evidence.reviewDevices | Should -Be 1
        }
    }

    Context 'grading rules' {
        It 'uses -MaxPatchAgeDays as the patch age limit' {
            $snapshot = Get-TestSnapshot
            (Get-TestFact -Report (& $script:collector -InputObject $snapshot -MaxPatchAgeDays 10) -CheckId 'HYP-PATCH-001').status | Should -Be 'fail'
            (Get-TestFact -Report (& $script:collector -InputObject $snapshot -MaxPatchAgeDays 19) -CheckId 'HYP-PATCH-001').status | Should -Be 'pass'
        }

        It 'reviews patching when the host returned no update history' {
            $snapshot = Get-TestSnapshot
            $snapshot.hotfixes = @()
            (Get-TestFact -Report (& $script:collector -InputObject $snapshot) -CheckId 'HYP-PATCH-001').status | Should -Be 'review'
        }

        It 'does not judge support for a build it does not know' {
            $snapshot = Get-TestSnapshot
            $snapshot.os.buildNumber = '99999'
            $fact = Get-TestFact -Report (& $script:collector -InputObject $snapshot) -CheckId 'HYP-PATCH-001'
            $fact.status | Should -Be 'pass'
            $fact.raw.release | Should -BeNullOrEmpty
        }

        It 'fails hardening when BitLocker is not in use at all' {
            $snapshot = Get-TestSnapshot
            $snapshot.bitLocker = @()
            $fact = Get-TestFact -Report (& $script:collector -InputObject $snapshot) -CheckId 'HYP-HARDEN-001'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Match 'BitLocker is not in use'
        }

        It 'warns, and does not fail, when the only hardening issue is a missing TPM' {
            $snapshot = Get-TestSnapshot
            $snapshot.tpm = @{ present = $false; ready = $false }
            $fact = Get-TestFact -Report (& $script:collector -InputObject $snapshot) -CheckId 'HYP-HARDEN-001'
            $fact.status | Should -Be 'warning'
            $fact.summary | Should -Be 'The host has no ready TPM'
        }

        It 'emits no virtual machine fact for a host with no virtual machines' {
            $snapshot = Get-TestSnapshot
            $snapshot.virtualMachines = @()
            $report = & $script:collector -InputObject $snapshot
            Get-TestFact -Report $report -CheckId 'HYP-VMSEC-001' | Should -BeNullOrEmpty
            $report.facts.Count | Should -Be 2
            $report.findings.checkId | Should -Not -Contain 'HYP-VMSEC-001'
        }

        It 'warns when a generation 2 virtual machine has Secure Boot on but no virtual TPM' {
            $snapshot = Get-TestSnapshot
            $snapshot.virtualMachines[1].tpmEnabled = $false
            $fact = Get-TestFact -Report (& $script:collector -InputObject $snapshot) -CheckId 'HYP-VMSEC-001'
            $fact.status | Should -Be 'warning'
            $fact.summary | Should -Be '1 virtual machine(s) have no virtual TPM: SYNTH-SQL-01'
        }

        It 'reviews a virtual machine whose security settings could not be read' {
            $snapshot = Get-TestSnapshot
            $snapshot.virtualMachines[0].secureBoot = $null
            $snapshot.virtualMachines[0].tpmEnabled = $null
            (Get-TestFact -Report (& $script:collector -InputObject $snapshot) -CheckId 'HYP-VMSEC-001').status | Should -Be 'review'
        }

        It 'rejects a snapshot with no computer name or no collection time' {
            $noName = Get-TestSnapshot
            $noName.computerName = ''
            { & $script:collector -InputObject $noName } | Should -Throw '*no computerName*'
            $noTime = Get-TestSnapshot
            $noTime.collectedAt = 'yesterday'
            { & $script:collector -InputObject $noTime } | Should -Throw '*no valid collectedAt*'
        }

        It 'returns an empty report for no snapshots' {
            $report = & $script:collector -InputObject @()
            $report.devices.Count | Should -Be 0
            $report.findings.Count | Should -Be 0
        }
    }

    Context 'output' {
        It 'writes the report to -OutputPath as JSON the portal can read back' {
            $path = Join-Path -Path $TestDrive -ChildPath 'hyperv-report.json'
            $null = & $script:collector -InputPath $script:healthyPath -OutputPath $path
            $loaded = Get-Content -Path $path -Raw | ConvertFrom-Json
            $loaded.schemaVersion | Should -Be '1.0.0'
            $loaded.devices[0].externalId | Should -Be 'hyper-v:hv-synth-01'
            $loaded.facts.Count | Should -Be 3
        }
    }

    Context 'reading a live host' {
        BeforeAll {
            # Stubs for cmdlets a CI runner does not have (Hyper-V, BitLocker, ServerManager),
            # and for the Windows-only ones, so the mocks below bind the same way everywhere.
            function Get-CimInstance { [CmdletBinding()] param([string]$ClassName, [string]$Filter) }
            function Get-HotFix { [CmdletBinding()] param() }
            function Get-BitLockerVolume { [CmdletBinding()] param() }
            function Get-NetFirewallProfile { [CmdletBinding()] param() }
            function Confirm-SecureBootUEFI { [CmdletBinding()] param() }
            function Get-Tpm { [CmdletBinding()] param() }
            function Get-WindowsFeature { [CmdletBinding()] param() }
            function Get-VM { [CmdletBinding()] param() }
            function Get-VMFirmware { [CmdletBinding()] param($VM) }
            function Get-VMSecurity { [CmdletBinding()] param($VM) }
        }

        BeforeEach {
            Mock Get-CimInstance {
                [pscustomobject]@{ Caption = 'Microsoft Windows Server 2022 Standard'; Version = '10.0.20348'; BuildNumber = '20348'; LastBootUpTime = [datetime]::UtcNow.AddDays(-3) }
            } -ParameterFilter { $ClassName -eq 'Win32_OperatingSystem' }
            Mock Get-CimInstance {
                [pscustomobject]@{ Manufacturer = 'Example Hardware'; Model = 'Rack Server 100' }
            } -ParameterFilter { $ClassName -eq 'Win32_ComputerSystem' }
            Mock Get-CimInstance {
                [pscustomobject]@{ SerialNumber = 'SYNTH-LIVE-0001' }
            } -ParameterFilter { $ClassName -eq 'Win32_BIOS' }
            Mock Get-CimInstance {
                [pscustomobject]@{ IPAddress = @('fe80::1', '192.0.2.30'); MACAddress = '00:00:5E:00:53:30'; DefaultIPGateway = @('192.0.2.1') }
            } -ParameterFilter { $ClassName -eq 'Win32_NetworkAdapterConfiguration' }
            Mock Get-ItemProperty {
                [pscustomobject]@{ UBR = 2700; InstallationType = 'Server Core' }
            } -ParameterFilter { $Path -like 'HKLM:*CurrentVersion' }
            Mock Get-HotFix {
                [pscustomobject]@{ HotFixID = 'KB5000099'; InstalledOn = [datetime]::UtcNow.Date.AddDays(-5); Description = 'Security Update' }
                [pscustomobject]@{ HotFixID = 'KB5000098'; InstalledOn = $null; Description = 'Update' }
            }
            Mock Get-BitLockerVolume {
                [pscustomobject]@{
                    MountPoint       = 'C:'
                    VolumeType       = 'OperatingSystem'
                    ProtectionStatus = 'On'
                    VolumeStatus     = 'FullyEncrypted'
                    EncryptionMethod = 'XtsAes256'
                    KeyProtector     = @(
                        [pscustomobject]@{ KeyProtectorType = 'Tpm' }
                        [pscustomobject]@{ KeyProtectorType = 'RecoveryPassword'; RecoveryPassword = '111111-SECRET-RECOVERY-PASSWORD' }
                    )
                }
            }
            Mock Get-NetFirewallProfile {
                [pscustomobject]@{ Name = 'Domain'; Enabled = 'True' }
                [pscustomobject]@{ Name = 'Private'; Enabled = 'True' }
                [pscustomobject]@{ Name = 'Public'; Enabled = 'False' }
            }
            Mock Confirm-SecureBootUEFI { $true }
            Mock Get-Tpm { [pscustomobject]@{ TpmPresent = $true; TpmReady = $true } }
            Mock Get-WindowsFeature {
                [pscustomobject]@{ Name = 'Hyper-V'; Installed = $true; FeatureType = 'Role' }
                [pscustomobject]@{ Name = 'DHCP'; Installed = $true; FeatureType = 'Role' }
                [pscustomobject]@{ Name = 'Web-Server'; Installed = $false; FeatureType = 'Role' }
                [pscustomobject]@{ Name = 'Failover-Clustering'; Installed = $true; FeatureType = 'Feature' }
            }
            Mock Get-VM {
                [pscustomobject]@{ Name = 'SYNTH-LIVE-VM1'; Generation = 2; State = 'Running' }
                [pscustomobject]@{ Name = 'SYNTH-LIVE-VM2'; Generation = 1; State = 'Off' }
            }
            Mock Get-VMFirmware { [pscustomobject]@{ SecureBoot = 'On' } }
            Mock Get-VMSecurity { [pscustomobject]@{ TpmEnabled = $true; Shielded = $false } }
        }

        It 'reads the local host with read-only cmdlets and grades it' -Skip:(-not $IsWindows) {
            $report = & $script:collector
            $report.devices.Count | Should -Be 1
            $device = $report.devices[0]
            $device.osVersion | Should -Be '10.0.20348.2700'
            $device.serial | Should -Be 'SYNTH-LIVE-0001'
            $device.ipAddress | Should -Be '192.0.2.30'
            $device.macAddress | Should -Be '00:00:5e:00:53:30'

            (Get-TestFact -Report $report -CheckId 'HYP-PATCH-001').status | Should -Be 'pass'
            $hardening = Get-TestFact -Report $report -CheckId 'HYP-HARDEN-001'
            $hardening.status | Should -Be 'fail'
            $hardening.raw.firewallProfilesOff | Should -Be @('Public')
            $hardening.raw.workloadRoles | Should -Be @('DHCP')
            $hardening.raw.installationType | Should -Be 'Server Core'
            $machines = Get-TestFact -Report $report -CheckId 'HYP-VMSEC-001'
            $machines.status | Should -Be 'warning'
            Should -Invoke Get-VMFirmware -Times 1 -Exactly
        }

        It 'records BitLocker key protectors by type and never reads the recovery password' -Skip:(-not $IsWindows) {
            $snapshots = @(& $script:collector -SnapshotOnly)
            $snapshots.Count | Should -Be 1
            $snapshots[0].bitLocker[0].keyProtectorTypes | Should -Be @('Tpm', 'RecoveryPassword')
            $snapshotJson = $snapshots | ConvertTo-Json -Depth 12
            $snapshotJson | Should -Not -Match 'SECRET'
            $reportJson = & $script:collector | ConvertTo-Json -Depth 20
            $reportJson | Should -Not -Match 'SECRET'
        }

        It 'records a section it could not read and still reports the host' -Skip:(-not $IsWindows) {
            Mock Get-BitLockerVolume { throw 'Access is denied.' }
            Mock Get-VM { throw 'Hyper-V management tools are not installed.' }
            $report = & $script:collector
            (Get-TestFact -Report $report -CheckId 'HYP-HARDEN-001').summary | Should -Match 'BitLocker state could not be read'
            (Get-TestFact -Report $report -CheckId 'HYP-VMSEC-001').status | Should -Be 'review'
            ($report.warnings -join "`n") | Should -Match 'bitLocker: Access is denied'
            ($report.warnings -join "`n") | Should -Match 'virtualMachines: Hyper-V management tools'
        }

        It 'writes snapshots that grade the same offline as live' -Skip:(-not $IsWindows) {
            $path = Join-Path -Path $TestDrive -ChildPath 'live-snapshot.json'
            $null = & $script:collector -SnapshotOnly -OutputPath $path
            $live = & $script:collector
            $offline = & $script:collector -InputPath $path
            $offline.facts.Count | Should -Be $live.facts.Count
            foreach ($fact in $live.facts) {
                $match = Get-TestFact -Report $offline -CheckId $fact.checkId
                $match.status | Should -Be $fact.status -Because "$($fact.checkId) must grade the same from a saved snapshot"
                $match.summary | Should -Be $fact.summary
            }
        }
    }

    Context 'reading remote hosts' {
        BeforeEach {
            # A plain variable, not a $script: one. The mock body runs beneath the collector
            # script, where $script: means the collector's own scope.
            $remoteSnapshot = (Get-Content -Path $script:healthyPath -Raw | ConvertFrom-Json).snapshots[0]
            $capture = @{}
        }

        It 'reads each host over PowerShell remoting with the credential it was given' {
            Mock Invoke-Command { $remoteSnapshot }
            $credential = [pscredential]::new('reader', (ConvertTo-SecureString -String 'not-a-real-password' -AsPlainText -Force))
            $report = & $script:collector -ComputerName 'hv-synth-01' -Credential $credential
            $report.devices.Count | Should -Be 1
            $report.facts.status | Sort-Object -Unique | Should -Be 'pass'
            Should -Invoke Invoke-Command -Times 1 -Exactly -ParameterFilter {
                $ComputerName -eq 'hv-synth-01' -and $Credential.UserName -eq 'reader' -and $null -ne $ScriptBlock
            }
        }

        It 'turns a host it cannot reach into a warning and still reports the others' {
            Mock Invoke-Command { throw 'WinRM cannot complete the operation.' } -ParameterFilter { $ComputerName -eq 'hv-unreachable' }
            Mock Invoke-Command { $remoteSnapshot } -ParameterFilter { $ComputerName -eq 'hv-synth-01' }
            $report = & $script:collector -ComputerName 'hv-unreachable', 'hv-synth-01'
            $report.devices.Count | Should -Be 1
            $report.warnings.Count | Should -Be 1
            $report.warnings[0] | Should -BeLike 'hv-unreachable: the host could not be read over PowerShell remoting*'
            $report.warnings[0] | Should -Not -Match 'WinRM cannot complete' -Because 'only the error type is reported, never the message text'
        }

        It 'turns a host that returns nothing into a warning' {
            Mock Invoke-Command { }
            $report = & $script:collector -ComputerName 'hv-silent'
            $report.devices.Count | Should -Be 0
            $report.warnings | Should -Be @('hv-silent: the host returned no data over PowerShell remoting.')
        }

        It 'sends the host only Get-* commands and Confirm-SecureBootUEFI' {
            Mock Invoke-Command {
                $capture.Script = $ScriptBlock
                $remoteSnapshot
            }
            $null = & $script:collector -ComputerName 'hv-synth-01'
            $captured = $capture.Script
            $captured | Should -Not -BeNullOrEmpty
            $commands = $captured.Ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.CommandAst] }, $true) |
                ForEach-Object { $_.GetCommandName() } | Where-Object { $_ } | Sort-Object -Unique
            $allowed = @('Confirm-SecureBootUEFI', 'ForEach-Object', 'Get-BitLockerVolume', 'Get-CimInstance', 'Get-Command', 'Get-HotFix',
                'Get-ItemProperty', 'Get-NetFirewallProfile', 'Get-Tpm', 'Get-VM', 'Get-VMFirmware', 'Get-VMSecurity',
                'Get-WindowsFeature', 'Read-HostSection', 'Select-Object', 'Sort-Object', 'Where-Object')
            foreach ($command in $commands) {
                $command | Should -BeIn $allowed -Because 'the script sent to a Hyper-V host must stay read-only'
            }
        }
    }
}
