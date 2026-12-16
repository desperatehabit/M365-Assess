package probe

import (
	"path"
	"strings"
)

// Registry keys the agent reads, all under HKEY_LOCAL_MACHINE.
const (
	RegKeyPoliciesSystem     = `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System`
	RegKeyMDMDeviceLock      = `SOFTWARE\Microsoft\PolicyManager\current\device\DeviceLock`
	RegKeyScriptBlockLogging = `SOFTWARE\Policies\Microsoft\Windows\PowerShell\ScriptBlockLogging`
	RegKeySecurityLogPolicy  = `SOFTWARE\Policies\Microsoft\Windows\EventLog\Security`
	RegKeySecurityLog        = `SYSTEM\CurrentControlSet\Services\EventLog\Security`
	RegKeySchannelProtocols  = `SYSTEM\CurrentControlSet\Control\SecurityProviders\SCHANNEL\Protocols`
	RegKeyLanmanServer       = `SYSTEM\CurrentControlSet\Services\LanmanServer\Parameters`
	RegKeyWURebootRequired   = `SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired`

	// Removable storage and AutoPlay policy, read by WIN-USB-001.
	RegKeyRemovableStorage      = `SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices`
	RegKeyMDMStorage            = `SOFTWARE\Microsoft\PolicyManager\current\device\Storage`
	RegKeyBitLockerPolicy       = `SOFTWARE\Policies\Microsoft\FVE`
	RegKeyDeviceInstallRestrict = `SOFTWARE\Policies\Microsoft\Windows\DeviceInstall\Restrictions`
	RegKeyUSBStorService        = `SYSTEM\CurrentControlSet\Services\USBSTOR`
	RegKeyExplorerPolicies      = `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer`
)

// RegKeyRemovableDisks is the removable-disk device class beneath
// RegKeyRemovableStorage, where Group Policy and Intune write the per-class
// deny settings.
const RegKeyRemovableDisks = RegKeyRemovableStorage + `\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}`

// Keys added with check set 1.2.0. Each holds settings only. Keys that also
// hold a credential or key material are deliberately absent: the LSA key
// (its subkeys carry the boot key), Winlogon (an auto-logon password), the
// RDP listener key (a legacy stored password) and the Windows LAPS state key.
const (
	// SmartScreen and browser policy, read by WIN-DNS-001.
	RegKeyWindowsSystemPolicy = `SOFTWARE\Policies\Microsoft\Windows\System`
	RegKeyMDMSmartScreen      = `SOFTWARE\Microsoft\PolicyManager\current\device\SmartScreen`
	RegKeyEdgePolicy          = `SOFTWARE\Policies\Microsoft\Edge`
	RegKeyChromePolicy        = `SOFTWARE\Policies\Google\Chrome`

	// Local administrator password rotation policy, read by WIN-ADMIN-001.
	RegKeyLAPSPolicyMDM    = `SOFTWARE\Microsoft\Policies\LAPS`
	RegKeyLAPSPolicyGPO    = `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\LAPS`
	RegKeyLegacyLAPSPolicy = `SOFTWARE\Policies\Microsoft Services\AdmPwd`

	// Remote Desktop policy, read by SVR-HARDEN-001 and SVR-STIG-001.
	RegKeyTerminalServicesPolicy = `SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services`

	// Settings the Windows Server STIG names, read by SVR-STIG-001.
	RegKeyExplorerMachinePolicy = `SOFTWARE\Policies\Microsoft\Windows\Explorer`
	RegKeyInstallerPolicy       = `SOFTWARE\Policies\Microsoft\Windows\Installer`
	RegKeyWinRMPolicy           = `SOFTWARE\Policies\Microsoft\Windows\WinRM`
	RegKeyLanmanWorkstation     = `SYSTEM\CurrentControlSet\Services\LanmanWorkstation\Parameters`
	RegKeyWDigest               = `SYSTEM\CurrentControlSet\Control\SecurityProviders\WDigest`
	RegKeySecureBootState       = `SYSTEM\CurrentControlSet\Control\SecureBoot\State`

	// MeshCentral MeshAgent public node and mesh identifiers (non-secret; no
	// private key or certificate material is stored under this key).
	RegKeyMeshAgent2 = `SOFTWARE\Open Source\MeshAgent2`
)

// The client and service halves of the WinRM policy key.
const (
	RegKeyWinRMClientPolicy  = RegKeyWinRMPolicy + `\Client`
	RegKeyWinRMServicePolicy = RegKeyWinRMPolicy + `\Service`
)

// registryAllowlist holds the keys, and the parents of keys, that may be read.
var registryAllowlist = []string{
	RegKeyPoliciesSystem,
	RegKeyMDMDeviceLock,
	RegKeyScriptBlockLogging,
	RegKeySecurityLogPolicy,
	RegKeySecurityLog,
	RegKeySchannelProtocols,
	RegKeyLanmanServer,
	RegKeyWURebootRequired,
	RegKeyRemovableStorage,
	RegKeyMDMStorage,
	RegKeyBitLockerPolicy,
	RegKeyDeviceInstallRestrict,
	RegKeyUSBStorService,
	RegKeyExplorerPolicies,
	RegKeyWindowsSystemPolicy,
	RegKeyMDMSmartScreen,
	RegKeyEdgePolicy,
	RegKeyChromePolicy,
	RegKeyLAPSPolicyMDM,
	RegKeyLAPSPolicyGPO,
	RegKeyLegacyLAPSPolicy,
	RegKeyTerminalServicesPolicy,
	RegKeyExplorerMachinePolicy,
	RegKeyInstallerPolicy,
	RegKeyWinRMPolicy,
	RegKeyLanmanWorkstation,
	RegKeyWDigest,
	RegKeySecureBootState,
	RegKeyMeshAgent2,
}

// RegistryAllowed reports whether a HKEY_LOCAL_MACHINE key is one of the
// allowlisted keys or lies beneath one.
func RegistryAllowed(key string) bool {
	k := strings.ToLower(strings.Trim(key, `\`))
	if k == "" || strings.Contains(k, "..") || strings.Contains(k, "/") {
		return false
	}
	for _, allowed := range registryAllowlist {
		a := strings.ToLower(allowed)
		if k == a || strings.HasPrefix(k, a+`\`) {
			return true
		}
	}
	return false
}

// Linux files and directories the agent reads.
const (
	PathOSRelease         = "/etc/os-release"
	PathOSReleaseFallback = "/usr/lib/os-release"
	PathSshdConfig        = "/etc/ssh/sshd_config"
	PathSshdBinary        = "/usr/sbin/sshd"
	PathUfwConf           = "/etc/ufw/ufw.conf"
	PathUfwDefaults       = "/etc/default/ufw"
	PathDnfAutomaticConf  = "/etc/dnf/automatic.conf"
	PathProductSerial     = "/sys/class/dmi/id/product_serial"
	PathKernelRelease     = "/proc/sys/kernel/osrelease"
	PathRebootRequired    = "/var/run/reboot-required"
	PathUnattendedUpgrade = "/usr/bin/unattended-upgrade"
	PathSystemdRuntime    = "/run/systemd/system"

	// Read by LNX-AUDIT-001: who may use sudo without a password, and whether
	// rsyslog forwards to another host. Only counts leave the machine.
	PathSudoers     = "/etc/sudoers"
	PathSudoersDir  = "/etc/sudoers.d"
	PathRsyslogConf = "/etc/rsyslog.conf"
	PathRsyslogDir  = "/etc/rsyslog.d"

	// MeshCentral MeshAgent non-secret INI config (MeshID/MeshName). The
	// agent's SQLite database (meshagent.db) stays outside the allowlist.
	PathMeshAgentMsh = "/usr/local/mesh_services/meshagent/meshagent.msh"
)

// fileAllowlist: an entry ending in "/" allows everything beneath that
// directory; any other entry allows exactly that path.
var fileAllowlist = []string{
	PathOSRelease,
	PathOSReleaseFallback,
	"/etc/ssh/",
	PathSshdBinary,
	"/etc/ufw/",
	PathUfwDefaults,
	"/etc/dnf/",
	"/sys/class/dmi/id/",
	PathKernelRelease,
	PathRebootRequired,
	PathUnattendedUpgrade,
	PathSystemdRuntime,
	PathSudoers,
	PathSudoersDir + "/",
	PathRsyslogConf,
	PathRsyslogDir + "/",
	PathMeshAgentMsh,
}

// FileAllowed reports whether an absolute Linux path is inside the allowlist.
// The path is cleaned first, so "/etc/ssh/../shadow" is refused.
func FileAllowed(p string) bool {
	if !strings.HasPrefix(p, "/") || strings.ContainsRune(p, 0) {
		return false
	}
	clean := path.Clean(p)
	for _, allowed := range fileAllowlist {
		if strings.HasSuffix(allowed, "/") {
			if strings.HasPrefix(clean, allowed) {
				return true
			}
			continue
		}
		if clean == allowed {
			return true
		}
	}
	return false
}

// GlobAllowed reports whether a glob pattern can only match allowlisted paths:
// the directory part must be allowlisted and must itself contain no wildcard.
func GlobAllowed(pattern string) bool {
	dir, file := path.Split(pattern)
	if file == "" || strings.ContainsAny(dir, "*?[") {
		return false
	}
	return FileAllowed(path.Join(dir, "x"))
}
