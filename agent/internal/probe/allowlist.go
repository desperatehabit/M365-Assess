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
