package checks

import (
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
)

// All fixtures here are invented. No value comes from a real machine.

const (
	remoteDesktopWithNLA    = `{"allowConnections":1,"listeners":[{"name":"RDP-Tcp","networkLevelAuthentication":1}]}`
	remoteDesktopWithoutNLA = `{"allowConnections":1,"listeners":[{"name":"RDP-Tcp","networkLevelAuthentication":0}]}`
	remoteDesktopOff        = `{"allowConnections":0,"listeners":[{"name":"RDP-Tcp","networkLevelAuthentication":0}]}`
)

func TestLocalAdminPasswordRotation(t *testing.T) {
	builtin := probe.GroupMember{Name: `WKSTN-01\Administrator`, SID: "S-1-5-21-1111111111-2222222222-3333333333-500", Type: probe.MemberUser}
	dailyUser := probe.GroupMember{Name: `CONTOSO\jdoe`, SID: "S-1-5-21-4444444444-5555555555-6666666666-1104", Type: probe.MemberUser}

	cases := []struct {
		name       string
		members    []probe.GroupMember
		setup      func(h *probetest.Host)
		want       Status
		contains   []string
		wantSource string
	}{
		{"no policy at all", nil, func(*probetest.Host) {}, StatusWarning,
			[]string{"1 member, all expected", "no LAPS policy"}, "none"},
		{"intune policy backs up to Entra ID", nil, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyLAPSPolicyMDM, "BackupDirectory", 1)
		}, StatusPass, []string{"Windows LAPS on (backup to Microsoft Entra ID, Intune policy)"}, "Intune policy"},
		{"group policy backs up to Active Directory", nil, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyLAPSPolicyGPO, "BackupDirectory", 2)
		}, StatusPass, []string{"Windows LAPS on (backup to Active Directory, Group Policy)"}, "Group Policy"},
		{"policy present with backup turned off", nil, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyLAPSPolicyGPO, "BackupDirectory", 0)
		}, StatusWarning, []string{"password backup is turned off (Group Policy)"}, "Group Policy"},
		{"intune policy wins over group policy", nil, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyLAPSPolicyMDM, "BackupDirectory", 0)
			h.SetDWORD(probe.RegKeyLAPSPolicyGPO, "BackupDirectory", 2)
		}, StatusWarning, []string{"password backup is turned off (Intune policy)"}, "Intune policy"},
		{"legacy LAPS enabled", nil, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyLegacyLAPSPolicy, "AdmPwdEnabled", 1)
		}, StatusPass, []string{"legacy Microsoft LAPS policy enabled"}, "legacy Microsoft LAPS policy"},
		{"legacy LAPS present but disabled", nil, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyLegacyLAPSPolicy, "AdmPwdEnabled", 0)
		}, StatusWarning, []string{"no LAPS policy"}, "none"},
		{"a policy key that cannot be read leaves it open", nil, func(h *probetest.Host) {
			h.RegErrors[strings.ToLower(probe.RegKeyLAPSPolicyGPO)] = probe.ErrPermission
		}, StatusUnknown, []string{"LAPS policy not determined"}, ""},
		{"an unreadable key does not hide a policy that was read", nil, func(h *probetest.Host) {
			h.RegErrors[strings.ToLower(probe.RegKeyLAPSPolicyGPO)] = probe.ErrPermission
			h.SetDWORD(probe.RegKeyLAPSPolicyMDM, "BackupDirectory", 1)
		}, StatusPass, []string{"Intune policy"}, "Intune policy"},
		{"LAPS does not excuse an unexpected administrator", []probe.GroupMember{builtin, dailyUser}, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyLAPSPolicyMDM, "BackupDirectory", 1)
		}, StatusFail, []string{`CONTOSO\jdoe`, "Windows LAPS on"}, "Intune policy"},
		{"an unexpected administrator outranks a missing policy", []probe.GroupMember{builtin, dailyUser}, func(*probetest.Host) {},
			StatusFail, []string{"no LAPS policy"}, "none"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := probetest.Windows()
			h.Admins = tc.members
			if h.Admins == nil {
				h.Admins = []probe.GroupMember{builtin}
			}
			tc.setup(h)
			r := run(t, h, "WIN-ADMIN-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			source := ""
			if laps, ok := r.Raw["laps"].(map[string]any); ok {
				source, _ = laps["source"].(string)
			}
			if source != tc.wantSource {
				t.Errorf("raw laps source = %q, want %q", source, tc.wantSource)
			}
		})
	}
}

func TestServerSigningAndRemoteDesktop(t *testing.T) {
	cases := []struct {
		name           string
		mutate         func(h *probetest.Host)
		want           Status
		needsElevation bool
		contains       []string
	}{
		{"signing required, remote desktop with NLA", func(*probetest.Host) {}, StatusPass, false,
			[]string{"SMB signing required", "Remote Desktop on, Network Level Authentication required"}},
		{"signing not required", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinSMBServer, `{"enableSMB1":false,"requireSigning":false}`)
		}, StatusWarning, false, []string{"SMB signing not required"}},
		{"signing missing from the configuration, registry says required", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinSMBServer, `{"enableSMB1":false}`)
			h.SetDWORD(probe.RegKeyLanmanServer, "RequireSecuritySignature", 1)
		}, StatusPass, false, []string{"SMB signing required"}},
		{"signing missing from the configuration, registry says not required", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinSMBServer, `{"enableSMB1":false}`)
			h.SetDWORD(probe.RegKeyLanmanServer, "RequireSecuritySignature", 0)
		}, StatusWarning, false, []string{"SMB signing not required"}},
		{"signing state unknown", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinSMBServer, `{"enableSMB1":false}`)
		}, StatusUnknown, false, []string{"SMB signing state not determined"}},
		{"smb1 enabled outranks signing not required", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinSMBServer, `{"enableSMB1":true,"requireSigning":false}`)
		}, StatusFail, false, []string{"SMBv1 enabled", "SMB signing not required"}},

		{"remote desktop off", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop, remoteDesktopOff)
		}, StatusPass, false, []string{"Remote Desktop off"}},
		{"remote desktop without NLA", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop, remoteDesktopWithoutNLA)
		}, StatusFail, false, []string{"Remote Desktop on without Network Level Authentication"}},
		{"one of two listeners without NLA", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop,
				`{"allowConnections":1,"listeners":[{"name":"RDP-Tcp","networkLevelAuthentication":1},{"name":"Second-Tcp","networkLevelAuthentication":0}]}`)
		}, StatusFail, false, []string{"without Network Level Authentication"}},
		{"a listener that does not report NLA", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop,
				`{"allowConnections":1,"listeners":[{"name":"RDP-Tcp","networkLevelAuthentication":1},{"name":"Second-Tcp","networkLevelAuthentication":null}]}`)
		}, StatusUnknown, false, []string{"Network Level Authentication state not determined"}},
		{"remote desktop on with no listener reported", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop, `{"allowConnections":1,"listeners":[]}`)
		}, StatusUnknown, false, []string{"Network Level Authentication state not determined"}},
		{"provider denied, policy turns remote desktop off", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop, psAccessDenied)
			h.SetDWORD(probe.RegKeyTerminalServicesPolicy, "fDenyTSConnections", 1)
		}, StatusPass, false, []string{"Remote Desktop turned off by policy"}},
		{"provider denied, policy requires NLA", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop, psAccessDenied)
			h.SetDWORD(probe.RegKeyTerminalServicesPolicy, "UserAuthentication", 1)
		}, StatusPass, false, []string{"Network Level Authentication required by policy"}},
		{"provider denied, policy allows remote desktop without NLA", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop, psAccessDenied)
			h.SetDWORD(probe.RegKeyTerminalServicesPolicy, "fDenyTSConnections", 0)
			h.SetDWORD(probe.RegKeyTerminalServicesPolicy, "UserAuthentication", 0)
		}, StatusFail, false, []string{"Remote Desktop on by policy without Network Level Authentication"}},
		{"provider denied, policy says nothing about NLA being required", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop, psAccessDenied)
			h.SetDWORD(probe.RegKeyTerminalServicesPolicy, "UserAuthentication", 0)
		}, StatusUnknown, true, []string{"Remote Desktop state not determined"}},
		{"provider denied, no policy", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop, psAccessDenied)
		}, StatusUnknown, true, []string{"Remote Desktop state not determined"}},
		{"provider missing, no policy", func(h *probetest.Host) {
			delete(h.Commands, probe.CmdWinRemoteDesktop)
		}, StatusUnknown, false, []string{"Remote Desktop state not determined"}},
		{"provider reports nothing about connections", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinRemoteDesktop, `{"allowConnections":null,"listeners":[]}`)
		}, StatusUnknown, false, []string{"Remote Desktop state not determined"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := hardenedServer()
			tc.mutate(h)
			r := run(t, h, "SVR-HARDEN-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if r.NeedsElevation != tc.needsElevation {
				t.Errorf("NeedsElevation = %v, want %v", r.NeedsElevation, tc.needsElevation)
			}
			for _, key := range []string{"smb1", "smbSigning", "tls10", "tls11", "firewall", "remoteDesktop"} {
				if _, ok := r.Raw[key].(string); !ok {
					t.Errorf("raw[%q] is missing", key)
				}
			}
		})
	}
}
