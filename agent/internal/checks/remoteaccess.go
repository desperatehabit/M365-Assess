package checks

import (
	"context"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// ---- WIN-ADMIN-001: local administrator password rotation ----

// Values of the Windows LAPS BackupDirectory policy.
const (
	lapsBackupDisabled = 0
	lapsBackupEntra    = 1
	lapsBackupAD       = 2
)

// lapsState reports whether a policy is in force that rotates the local
// administrator password. Windows LAPS takes its policy from the first source
// that has one, in this order: Intune, then Group Policy. The legacy Microsoft
// LAPS policy is honoured only when neither is present. Only policy is read:
// the LAPS state key, which describes the managed account, is not.
func lapsState(h probe.Host, raw map[string]any) (Status, string) {
	sources := []struct{ key, name string }{
		{probe.RegKeyLAPSPolicyMDM, "Intune policy"},
		{probe.RegKeyLAPSPolicyGPO, "Group Policy"},
	}
	unread := false
	for _, source := range sources {
		directory, found, err := regDWORD(h, source.key, "BackupDirectory")
		if err != nil {
			unread = true
			continue
		}
		if !found {
			continue
		}
		raw["laps"] = map[string]any{"source": source.name, "backupDirectory": directory}
		switch directory {
		case lapsBackupEntra:
			return StatusPass, "Windows LAPS on (backup to Microsoft Entra ID, " + source.name + ")"
		case lapsBackupAD:
			return StatusPass, "Windows LAPS on (backup to Active Directory, " + source.name + ")"
		default:
			return StatusWarning, "Windows LAPS policy present but password backup is turned off (" + source.name + ")"
		}
	}

	enabled, found, err := regDWORD(h, probe.RegKeyLegacyLAPSPolicy, "AdmPwdEnabled")
	switch {
	case err != nil:
		unread = true
	case found && enabled == 1:
		raw["laps"] = map[string]any{"source": "legacy Microsoft LAPS policy"}
		return StatusPass, "legacy Microsoft LAPS policy enabled"
	}
	if unread {
		return StatusUnknown, "LAPS policy not determined"
	}
	raw["laps"] = map[string]any{"source": "none"}
	return StatusWarning, "no LAPS policy, so the local administrator password is not rotated"
}

// ---- SVR-HARDEN-001: Remote Desktop ----

type remoteDesktopListener struct {
	Name string `json:"name"`
	// NLA is 1 when the listener requires Network Level Authentication.
	NLA *int `json:"networkLevelAuthentication"`
}

type remoteDesktopSettings struct {
	// AllowConnections is 0 when Remote Desktop refuses connections.
	AllowConnections *int                    `json:"allowConnections"`
	Listeners        []remoteDesktopListener `json:"listeners"`
}

type remoteDesktop struct {
	status Status
	label  string
	// needsElevation is set when the Remote Desktop settings were refused
	// for lack of privilege.
	needsElevation bool
}

// remoteDesktopState reports whether Remote Desktop accepts connections and,
// if it does, whether every listener requires Network Level Authentication.
// The effective settings come from the Remote Desktop WMI provider. Where
// that cannot be read, machine policy answers if it sets them. The listener's
// own registry key is not read: it also holds a legacy stored password.
func remoteDesktopState(ctx context.Context, h probe.Host, raw map[string]any) remoteDesktop {
	doc, perr, err := runPS[remoteDesktopSettings](ctx, h, probe.CmdWinRemoteDesktop)
	if perr == nil && err == nil && doc.AllowConnections != nil {
		if *doc.AllowConnections == 0 {
			raw["remoteDesktopEnabled"] = false
			return remoteDesktop{status: StatusPass, label: "Remote Desktop off"}
		}
		raw["remoteDesktopEnabled"] = true
		known, without := 0, 0
		for _, listener := range doc.Listeners {
			if listener.NLA == nil {
				continue
			}
			known++
			if *listener.NLA == 0 {
				without++
			}
		}
		switch {
		case without > 0:
			raw["networkLevelAuthentication"] = false
			return remoteDesktop{status: StatusFail, label: "Remote Desktop on without Network Level Authentication"}
		case known > 0 && known == len(doc.Listeners):
			raw["networkLevelAuthentication"] = true
			return remoteDesktop{status: StatusPass, label: "Remote Desktop on, Network Level Authentication required"}
		default:
			return remoteDesktop{status: StatusUnknown, label: "Remote Desktop on; Network Level Authentication state not determined"}
		}
	}

	deny, denyFound, denyErr := regDWORD(h, probe.RegKeyTerminalServicesPolicy, "fDenyTSConnections")
	nla, nlaFound, nlaErr := regDWORD(h, probe.RegKeyTerminalServicesPolicy, "UserAuthentication")
	denySet := denyErr == nil && denyFound
	nlaSet := nlaErr == nil && nlaFound
	switch {
	case denySet && deny == 1:
		raw["remoteDesktopEnabled"] = false
		return remoteDesktop{status: StatusPass, label: "Remote Desktop turned off by policy"}
	case nlaSet && nla == 1:
		raw["networkLevelAuthentication"] = true
		return remoteDesktop{status: StatusPass, label: "Network Level Authentication required by policy"}
	case nlaSet && denySet:
		// Policy turns Remote Desktop on and turns the requirement off.
		raw["remoteDesktopEnabled"] = true
		raw["networkLevelAuthentication"] = false
		return remoteDesktop{status: StatusFail, label: "Remote Desktop on by policy without Network Level Authentication"}
	}
	return remoteDesktop{
		status:         StatusUnknown,
		label:          "Remote Desktop state not determined",
		needsElevation: perr.accessDenied(),
	}
}
