package probe

import (
	"sort"
	"time"
)

// CommandID names one entry in the allowlist.
type CommandID string

// Command is one external program the agent may run, with fixed arguments.
type Command struct {
	ID CommandID
	// OS is the operating system the command exists on.
	OS string
	// Exe is a bare file name. It is resolved against a fixed list of system
	// directories, never against PATH.
	Exe string
	// Args are constant. Nothing is appended or substituted at run time.
	Args    []string
	Timeout time.Duration
	// Purpose says, for operators and reviewers, what the command reads.
	Purpose string
}

// Windows command IDs. Each runs Windows PowerShell with one constant,
// read-only script that prints a single JSON document.
const (
	CmdWinIdentity   CommandID = "win-identity"
	CmdWinBitLocker  CommandID = "win-bitlocker"
	CmdWinDefender   CommandID = "win-defender"
	CmdWinAVProducts CommandID = "win-av-products"
	CmdWinHotfixes   CommandID = "win-hotfixes"
	CmdWinFirewall   CommandID = "win-firewall"
	CmdWinEventLog   CommandID = "win-eventlog-service"
	CmdWinSMBServer  CommandID = "win-smb-server"

	CmdWinDeviceControl CommandID = "win-device-control"
	CmdWinServerBackup  CommandID = "win-server-backup"
	CmdWinShadowCopies  CommandID = "win-shadow-copies"

	CmdWinNetworkProtection CommandID = "win-network-protection"
	CmdWinDNSFilterClients  CommandID = "win-dns-filter-clients"
	CmdWinRemoteDesktop     CommandID = "win-remote-desktop"
	CmdWinDeviceGuard       CommandID = "win-device-guard"
)

// Linux command IDs.
const (
	CmdSshdEffectiveConfig  CommandID = "linux-sshd-effective-config"
	CmdNftListRuleset       CommandID = "linux-nft-list-ruleset"
	CmdAptConfigDump        CommandID = "linux-apt-config-dump"
	CmdAptSimulateUpgrade   CommandID = "linux-apt-simulate-upgrade"
	CmdAuditctlList         CommandID = "linux-auditctl-list"
	CmdSsListening          CommandID = "linux-ss-listening"
	CmdLinuxMeshAgentNodeID CommandID = "linux-meshagent-nodeid"
	CmdLinuxRustDeskID      CommandID = "linux-rustdesk-id"
)

// macOS command IDs. Each runs one Apple-supplied tool in its status mode.
const (
	CmdMacOSVersion       CommandID = "macos-os-version"
	CmdMacSerial          CommandID = "macos-platform-serial"
	CmdMacFileVault       CommandID = "macos-filevault-status"
	CmdMacFirewall        CommandID = "macos-firewall-state"
	CmdMacGatekeeper      CommandID = "macos-gatekeeper-status"
	CmdMacMDMEnrolment    CommandID = "macos-mdm-enrolment"
	CmdMacMeshAgentNodeID CommandID = "macos-meshagent-nodeid"
)

// Systemd units the agent may ask systemctl about. SystemctlShow returns the
// command ID for one of them.
var systemdUnits = []string{
	"auditd.service",
	"ufw.service",
	"firewalld.service",
	"nftables.service",
	"apt-daily-upgrade.timer",
	"dnf-automatic.timer",
	"dnf-automatic-install.timer",
	"dnf-automatic-download.timer",
	"dnf-automatic-notifyonly.timer",
	"rsyslog.service",
	"systemd-journal-upload.service",
}

// SystemctlShow returns the command ID that reads one unit's load, active and
// enablement state. A unit outside the fixed list yields an ID that is not in
// the allowlist, so running it fails with ErrNotAllowed.
func SystemctlShow(unit string) CommandID {
	return CommandID("linux-systemctl-show:" + unit)
}

const (
	psTimeout    = 90 * time.Second
	linuxTimeout = 30 * time.Second
	macTimeout   = 30 * time.Second
)

// psPrefix and psSuffix wrap every PowerShell script: fail on the first error,
// and turn that error into a JSON document rather than text on stderr.
const (
	psPrefix = "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';try { "
	psSuffix = " } catch { ConvertTo-Json -Compress -InputObject @{ error = [string]$_.Exception.Message; code = [string]$_.Exception.NativeErrorCode } }"
)

// The PowerShell scripts. Rules, enforced by boundary_test.go: single-quoted
// strings only, no cmdlet outside the read-only set, no script blocks from
// input, no network cmdlets.
const (
	psIdentity = "$os = Get-CimInstance -ClassName Win32_OperatingSystem; $bios = Get-CimInstance -ClassName Win32_BIOS; " +
		"ConvertTo-Json -Compress -InputObject @{ caption = [string]$os.Caption; version = [string]$os.Version; build = [string]$os.BuildNumber; productType = [int]$os.ProductType; serial = [string]$bios.SerialNumber }"

	psBitLocker = "ConvertTo-Json -Compress -Depth 4 -InputObject @{ items = @(Get-CimInstance -Namespace 'root/CIMV2/Security/MicrosoftVolumeEncryption' -ClassName Win32_EncryptableVolume | " +
		"Select-Object DriveLetter,VolumeType,ProtectionStatus,ConversionStatus,EncryptionMethod) }"

	psDefender = "ConvertTo-Json -Compress -Depth 4 -InputObject @{ items = @(Get-CimInstance -Namespace 'root/Microsoft/Windows/Defender' -ClassName MSFT_MpComputerStatus | " +
		"Select-Object AMServiceEnabled,AntivirusEnabled,RealTimeProtectionEnabled,IsTamperProtected,AntivirusSignatureAge,AMRunningMode) }"

	psAVProducts = "ConvertTo-Json -Compress -Depth 4 -InputObject @{ items = @(Get-CimInstance -Namespace 'root/SecurityCenter2' -ClassName AntiVirusProduct | " +
		"Select-Object displayName,productState) }"

	psHotfixes = "ConvertTo-Json -Compress -Depth 4 -InputObject @{ items = @(Get-CimInstance -ClassName Win32_QuickFixEngineering | ForEach-Object { " +
		"@{ id = [string]$_.HotFixID; description = [string]$_.Description; " +
		"installedOn = $(if ($_.InstalledOn) { $_.InstalledOn.ToString('yyyy-MM-dd', [cultureinfo]::InvariantCulture) } else { '' }) } }) }"

	psFirewall = "ConvertTo-Json -Compress -Depth 4 -InputObject @{ items = @(Get-NetFirewallProfile -PolicyStore ActiveStore | ForEach-Object { " +
		"@{ name = [string]$_.Name; enabled = [int]$_.Enabled; inbound = [int]$_.DefaultInboundAction } }) }"

	psEventLog = "ConvertTo-Json -Compress -InputObject @{ status = [string](Get-Service -Name EventLog).Status }"

	psSMBServer = "$c = Get-CimInstance -Namespace 'root/Microsoft/Windows/SMB' -ClassName MSFT_SmbServerConfiguration; " +
		"ConvertTo-Json -Compress -InputObject @{ enableSMB1 = [bool]$c.EnableSMB1Protocol; requireSigning = [bool]$c.RequireSecuritySignature }"

	psDeviceControl = "ConvertTo-Json -Compress -Depth 4 -InputObject @{ items = @(Get-CimInstance -Namespace 'root/Microsoft/Windows/Defender' -ClassName MSFT_MpComputerStatus | " +
		"Select-Object DeviceControlState,DeviceControlDefaultEnforcement) }"

	// psUTC formats the date in $d as UTC, or as '' when Windows reports no
	// date (null, or the year-1 and year-1601 placeholders).
	psUTC = "$(if ($d -and $d.Year -gt 1601) { $d.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [cultureinfo]::InvariantCulture) } else { '' })"

	// Get-WBSummary exists only where the Windows Server Backup feature is
	// installed, so its absence is an answer, not an error.
	psServerBackup = "if (Get-Command -Name Get-WBSummary -ErrorAction SilentlyContinue) { $s = Get-WBSummary; " +
		"$d = $s.LastSuccessfulBackupTime; $ok = " + psUTC + "; $d = $s.LastBackupTime; $last = " + psUTC + "; $d = $s.NextBackupTime; $next = " + psUTC + "; " +
		"ConvertTo-Json -Compress -InputObject @{ installed = $true; versions = [int]$s.NumberOfVersions; lastSuccess = $ok; lastBackup = $last; " +
		"lastResult = [long]$s.LastBackupResultHR; nextBackup = $next } } " +
		"else { ConvertTo-Json -Compress -InputObject @{ installed = $false } }"

	psShadowCopies = "ConvertTo-Json -Compress -Depth 4 -InputObject @{ items = @(Get-CimInstance -ClassName Win32_ShadowCopy | ForEach-Object { " +
		"$d = $_.InstallDate; @{ created = " + psUTC + " } }) }"

	// The values are left uncast on purpose: a property Windows does not
	// report stays null, and the check then reads it as not determined
	// instead of as 0.
	psNetworkProtection = "$p = Get-CimInstance -Namespace 'root/Microsoft/Windows/Defender' -ClassName MSFT_MpPreference; " +
		"$s = Get-CimInstance -Namespace 'root/Microsoft/Windows/Defender' -ClassName MSFT_MpComputerStatus; " +
		"ConvertTo-Json -Compress -InputObject @{ networkProtection = $p.EnableNetworkProtection; runningMode = $s.AMRunningMode; realTimeProtection = $s.RealTimeProtectionEnabled }"

	// The services of the DNS filtering clients the control names. A service
	// that is not installed is skipped, not an error.
	psDNSFilterClients = "ConvertTo-Json -Compress -Depth 4 -InputObject @{ items = @(Get-Service -Name 'DNSFilter Agent','Umbrella_RC','csc_umbrellaagent','acumbrellaagent','CloudflareWARP' -ErrorAction SilentlyContinue | ForEach-Object { " +
		"@{ name = [string]$_.Name; status = [string]$_.Status } }) }"

	psRemoteDesktop = "$t = Get-CimInstance -Namespace 'root/CIMV2/TerminalServices' -ClassName Win32_TerminalServiceSetting; " +
		"ConvertTo-Json -Compress -Depth 4 -InputObject @{ allowConnections = $t.AllowTSConnections; listeners = @(Get-CimInstance -Namespace 'root/CIMV2/TerminalServices' -ClassName Win32_TSGeneralSetting | ForEach-Object { " +
		"@{ name = [string]$_.TerminalName; networkLevelAuthentication = $_.UserAuthenticationRequired } }) }"

	psDeviceGuard = "$g = Get-CimInstance -Namespace 'root/Microsoft/Windows/DeviceGuard' -ClassName Win32_DeviceGuard; $c = Get-CimInstance -ClassName Win32_ComputerSystem; " +
		"ConvertTo-Json -Compress -Depth 4 -InputObject @{ vbsStatus = $g.VirtualizationBasedSecurityStatus; servicesRunning = @($g.SecurityServicesRunning | ForEach-Object { [int]$_ }); domainRole = $c.DomainRole }"
)

// commands is the allowlist. It is built once and never modified.
var commands = buildCommands()

func powershell(id CommandID, script, purpose string) Command {
	return Command{
		ID:      id,
		OS:      OSWindows,
		Exe:     "powershell.exe",
		Args:    []string{"-NoLogo", "-NoProfile", "-NonInteractive", "-Command", psPrefix + script + psSuffix},
		Timeout: psTimeout,
		Purpose: purpose,
	}
}

func linux(id CommandID, exe, purpose string, args ...string) Command {
	return Command{ID: id, OS: OSLinux, Exe: exe, Args: args, Timeout: linuxTimeout, Purpose: purpose}
}

func macos(id CommandID, exe, purpose string, args ...string) Command {
	return Command{ID: id, OS: OSMacOS, Exe: exe, Args: args, Timeout: macTimeout, Purpose: purpose}
}

func buildCommands() map[CommandID]Command {
	list := []Command{
		powershell(CmdWinIdentity, psIdentity, "OS caption, version, build, product type and BIOS serial number"),
		powershell(CmdWinBitLocker, psBitLocker, "BitLocker protection and conversion status per volume"),
		powershell(CmdWinDefender, psDefender, "Microsoft Defender Antivirus service, real-time and tamper protection state"),
		powershell(CmdWinAVProducts, psAVProducts, "Antivirus products registered with Windows Security Center"),
		powershell(CmdWinHotfixes, psHotfixes, "Installed hotfix IDs and install dates"),
		powershell(CmdWinFirewall, psFirewall, "Effective Defender Firewall state per profile"),
		powershell(CmdWinEventLog, psEventLog, "Windows Event Log service status"),
		powershell(CmdWinSMBServer, psSMBServer, "Whether the SMB server accepts SMBv1, and whether it requires SMB signing"),
		powershell(CmdWinDeviceControl, psDeviceControl, "Whether Microsoft Defender Device Control is enabled, and its default enforcement"),
		powershell(CmdWinServerBackup, psServerBackup, "Whether Windows Server Backup is installed, and when it last ran and last succeeded"),
		powershell(CmdWinShadowCopies, psShadowCopies, "Creation times of the volume shadow copies on this machine"),
		powershell(CmdWinNetworkProtection, psNetworkProtection, "Microsoft Defender Network Protection mode, and whether Defender Antivirus is the active antivirus"),
		powershell(CmdWinDNSFilterClients, psDNSFilterClients, "Service status of the DNSFilter, Cisco Umbrella and Cloudflare WARP clients, where installed"),
		powershell(CmdWinRemoteDesktop, psRemoteDesktop, "Whether Remote Desktop accepts connections, and whether each listener requires Network Level Authentication"),
		powershell(CmdWinDeviceGuard, psDeviceGuard, "Virtualization-based security status, the security services running under it, and the domain role"),

		linux(CmdSshdEffectiveConfig, "sshd", "Effective OpenSSH server configuration (root only)", "-T"),
		linux(CmdNftListRuleset, "nft", "Loaded nftables ruleset (root only)", "list", "ruleset"),
		linux(CmdAptConfigDump, "apt-config", "Merged APT configuration, for the periodic-upgrade settings", "dump"),
		// Simulation only. The empty cache paths make apt build its package
		// cache in memory, so even as root nothing under /var/cache changes.
		linux(CmdAptSimulateUpgrade, "apt-get", "Count of pending upgrades from the existing package lists (simulation)",
			"-s", "-o", "Debug::NoLocking=true", "-o", "Dir::Cache::pkgcache=", "-o", "Dir::Cache::srcpkgcache=", "upgrade"),
		linux(CmdAuditctlList, "auditctl", "Loaded audit rules (root only)", "-l"),
		// Listening sockets only, numeric, no header. No -p: owning processes
		// are not read, so the answer is the same at every privilege level.
		linux(CmdSsListening, "ss", "Listening TCP and UDP sockets, by address and port", "-H", "-l", "-n", "-t", "-u"),
		linux(CmdLinuxMeshAgentNodeID, "meshagent", "Public MeshCentral NodeId of the locally installed MeshAgent", "-nodeid"),
		linux(CmdLinuxRustDeskID, "rustdesk", "Public RustDesk device ID of the locally installed RustDesk client", "--get-id"),

		// macOS: each tool is run in the mode that prints a status. None of
		// these invocations can change a setting.
		macos(CmdMacOSVersion, "sw_vers", "macOS product name, version and build"),
		macos(CmdMacSerial, "ioreg", "Hardware serial number from the I/O Registry", "-rd1", "-c", "IOPlatformExpertDevice"),
		macos(CmdMacFileVault, "fdesetup", "Whether FileVault is on", "status"),
		macos(CmdMacFirewall, "socketfilterfw", "Whether the Application Firewall is on", "--getglobalstate"),
		macos(CmdMacGatekeeper, "spctl", "Whether Gatekeeper assessments are enabled", "--status"),
		macos(CmdMacMDMEnrolment, "profiles", "Whether the Mac is enrolled in an MDM service", "status", "-type", "enrollment"),
		macos(CmdMacMeshAgentNodeID, "meshagent", "Public MeshCentral NodeId of the locally installed MeshAgent", "-nodeid"),
	}
	for _, unit := range systemdUnits {
		list = append(list, linux(SystemctlShow(unit), "systemctl", "Load, active and enablement state of "+unit,
			"show", "--no-pager", "--property=LoadState,ActiveState,SubState,UnitFileState", unit))
	}
	m := make(map[CommandID]Command, len(list))
	for _, c := range list {
		if _, dup := m[c.ID]; dup {
			panic("probe: duplicate command id " + string(c.ID))
		}
		m[c.ID] = c
	}
	return m
}

// Lookup returns the allowlisted command for an ID.
func Lookup(id CommandID) (Command, bool) {
	c, ok := commands[id]
	return c, ok
}

// Commands returns a copy of the allowlist sorted by ID, for documentation and
// for the tests that hold the boundary.
func Commands() []Command {
	out := make([]Command, 0, len(commands))
	for _, c := range commands {
		c.Args = append([]string(nil), c.Args...)
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}
