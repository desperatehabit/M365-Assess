package checks

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
)

// All fixtures here are invented. No value comes from a real machine.

const (
	psAccessDenied     = `{"error":"Access denied ","code":"AccessDenied"}`
	psInvalidNamespace = `{"error":"Invalid namespace ","code":"InvalidNamespace"}`
)

// run executes one check by ID against a fake host.
func run(t *testing.T, h *probetest.Host, id string, opt Options) Result {
	t.Helper()
	for _, c := range All() {
		if c.ID == id {
			return RunAll(context.Background(), h, []Check{c}, opt)[0]
		}
	}
	t.Fatalf("no check %q", id)
	return Result{}
}

func wantStatus(t *testing.T, r Result, want Status, contains ...string) {
	t.Helper()
	if r.Status != want {
		t.Errorf("%s status = %q, want %q (summary: %s)", r.CheckID, r.Status, want, r.Summary)
	}
	for _, text := range contains {
		if !strings.Contains(r.Summary+" | "+r.CurrentValue, text) {
			t.Errorf("%s summary/current value does not mention %q: %q | %q", r.CheckID, text, r.Summary, r.CurrentValue)
		}
	}
}

func TestBitLocker(t *testing.T) {
	cases := []struct {
		name, output   string
		want           Status
		needsElevation bool
		contains       []string
	}{
		{"os volume protected", `{"items":[{"DriveLetter":"C:","VolumeType":0,"ProtectionStatus":1,"ConversionStatus":1,"EncryptionMethod":7}]}`, StatusPass, false, []string{"C: protected", "XTS-AES 256"}},
		{"os volume decrypted", `{"items":[{"DriveLetter":"C:","VolumeType":0,"ProtectionStatus":0,"ConversionStatus":0,"EncryptionMethod":0}]}`, StatusFail, false, []string{"C: not encrypted"}},
		{"protection suspended", `{"items":[{"DriveLetter":"C:","VolumeType":0,"ProtectionStatus":0,"ConversionStatus":1,"EncryptionMethod":6}]}`, StatusWarning, false, []string{"suspended"}},
		{"encryption in progress", `{"items":[{"DriveLetter":"C:","VolumeType":0,"ProtectionStatus":0,"ConversionStatus":2,"EncryptionMethod":7}]}`, StatusWarning, false, []string{"in progress"}},
		{"data volume unencrypted", `{"items":[{"DriveLetter":"C:","VolumeType":0,"ProtectionStatus":1,"ConversionStatus":1,"EncryptionMethod":7},{"DriveLetter":"D:","VolumeType":1,"ProtectionStatus":0,"ConversionStatus":0,"EncryptionMethod":0}]}`, StatusWarning, false, []string{"D: not encrypted"}},
		{"locked data volume counts as encrypted", `{"items":[{"DriveLetter":"C:","VolumeType":0,"ProtectionStatus":1,"ConversionStatus":1,"EncryptionMethod":7},{"DriveLetter":"E:","VolumeType":1,"ProtectionStatus":2,"ConversionStatus":1,"EncryptionMethod":7}]}`, StatusPass, false, []string{"E: locked"}},
		{"portable volume ignored", `{"items":[{"DriveLetter":"C:","VolumeType":0,"ProtectionStatus":1,"ConversionStatus":1,"EncryptionMethod":7},{"DriveLetter":"F:","VolumeType":2,"ProtectionStatus":0,"ConversionStatus":0,"EncryptionMethod":0}]}`, StatusPass, false, nil},
		{"older build without VolumeType", `{"items":[{"DriveLetter":"C:","VolumeType":null,"ProtectionStatus":1,"ConversionStatus":1,"EncryptionMethod":4}]}`, StatusPass, false, nil},
		{"no volumes", `{"items":[]}`, StatusUnknown, false, nil},
		{"not elevated", psAccessDenied, StatusUnknown, true, []string{"elevated"}},
		{"bitlocker not installed", psInvalidNamespace, StatusFail, false, []string{"not available"}},
		{"garbage output", `not json`, StatusUnknown, false, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := probetest.Windows().SetCommand(probe.CmdWinBitLocker, tc.output)
			r := run(t, h, "WIN-DISK-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if r.NeedsElevation != tc.needsElevation {
				t.Errorf("NeedsElevation = %v, want %v", r.NeedsElevation, tc.needsElevation)
			}
			if r.FactKind != "disk-encryption" {
				t.Errorf("FactKind = %q", r.FactKind)
			}
		})
	}
	t.Run("powershell missing", func(t *testing.T) {
		r := run(t, probetest.Windows(), "WIN-DISK-001", Options{})
		wantStatus(t, r, StatusUnknown)
	})
}

// admins is a workstation with the given local administrators and a Windows
// LAPS policy, so that the membership alone decides the result.
func admins(members ...probe.GroupMember) *probetest.Host {
	h := probetest.Windows()
	h.Admins = members
	h.SetDWORD(probe.RegKeyLAPSPolicyGPO, "BackupDirectory", 2)
	return h
}

func TestLocalAdmins(t *testing.T) {
	builtin := probe.GroupMember{Name: `WKSTN-01\Administrator`, SID: "S-1-5-21-1111111111-2222222222-3333333333-500", Type: probe.MemberUser}
	domainAdmins := probe.GroupMember{Name: `CONTOSO\Domain Admins`, SID: "S-1-5-21-4444444444-5555555555-6666666666-512", Type: probe.MemberGroup}
	entraRole := probe.GroupMember{SID: "S-1-12-1-1000000001-1000000002-1000000003-1000000004", Type: probe.MemberUnknown}
	dailyUser := probe.GroupMember{Name: `CONTOSO\jdoe`, SID: "S-1-5-21-4444444444-5555555555-6666666666-1104", Type: probe.MemberUser}
	entraUser := probe.GroupMember{Name: `AzureAD\JaneDoe`, SID: "S-1-12-1-2000000001-2000000002-2000000003-2000000004", Type: probe.MemberUser}
	helpdesk := probe.GroupMember{Name: `CONTOSO\Workstation Admins`, SID: "S-1-5-21-4444444444-5555555555-6666666666-2201", Type: probe.MemberGroup}
	domainUsers := probe.GroupMember{Name: `CONTOSO\Domain Users`, SID: "S-1-5-21-4444444444-5555555555-6666666666-513", Type: probe.MemberGroup}
	orphan := probe.GroupMember{SID: "S-1-5-21-4444444444-5555555555-6666666666-9999", Type: probe.MemberDeleted}
	mspAdmin := probe.GroupMember{Name: `WKSTN-01\mspadmin`, SID: "S-1-5-21-1111111111-2222222222-3333333333-1001", Type: probe.MemberUser}

	cases := []struct {
		name     string
		members  []probe.GroupMember
		allowed  []string
		want     Status
		contains []string
	}{
		{"only expected principals", []probe.GroupMember{builtin, domainAdmins, entraRole, entraRole}, nil, StatusPass, []string{"4 members, all expected"}},
		{"daily user is admin", []probe.GroupMember{builtin, dailyUser}, nil, StatusFail, []string{"1 unexpected user account", `CONTOSO\jdoe`}},
		{"entra user is admin", []probe.GroupMember{builtin, entraRole, entraUser}, nil, StatusFail, []string{`AzureAD\JaneDoe`}},
		{"unreviewed group", []probe.GroupMember{builtin, helpdesk}, nil, StatusWarning, []string{"1 group to review"}},
		{"everyone in the domain", []probe.GroupMember{builtin, domainUsers}, nil, StatusFail, []string{"broad group"}},
		{"orphaned SID", []probe.GroupMember{builtin, orphan}, nil, StatusWarning, []string{"1 unresolved SID"}},
		{"approved by full name", []probe.GroupMember{builtin, mspAdmin}, []string{`wkstn-01\MSPAdmin`}, StatusPass, nil},
		{"approved by bare name", []probe.GroupMember{builtin, mspAdmin}, []string{"mspadmin"}, StatusPass, nil},
		{"approved by SID", []probe.GroupMember{builtin, helpdesk}, []string{"s-1-5-21-4444444444-5555555555-6666666666-2201"}, StatusPass, nil},
		{"approval does not cover others", []probe.GroupMember{builtin, mspAdmin, dailyUser}, []string{"mspadmin"}, StatusFail, []string{`CONTOSO\jdoe`}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := run(t, admins(tc.members...), "WIN-ADMIN-001", Options{AllowedLocalAdmins: tc.allowed})
			wantStatus(t, r, tc.want, tc.contains...)
			encoded, err := json.Marshal(r.Raw["members"])
			if err != nil {
				t.Fatal(err)
			}
			var listed []map[string]string
			if err := json.Unmarshal(encoded, &listed); err != nil {
				t.Fatal(err)
			}
			if len(listed) != len(tc.members) {
				t.Errorf("raw lists %d members, want %d", len(listed), len(tc.members))
			}
			for _, m := range listed {
				if m["class"] == "" || m["sid"] == "" {
					t.Errorf("raw member is missing its class or SID: %v", m)
				}
			}
		})
	}

	t.Run("broad well-known groups fail", func(t *testing.T) {
		for _, sid := range []string{"S-1-1-0", "S-1-5-11", "S-1-5-32-545", "S-1-5-4"} {
			r := run(t, admins(builtin, probe.GroupMember{Name: "x", SID: sid, Type: probe.MemberWellKnown}), "WIN-ADMIN-001", Options{})
			wantStatus(t, r, StatusFail, "broad group")
		}
	})
	t.Run("probe failure", func(t *testing.T) {
		h := probetest.Windows()
		h.AdminsError = errors.New("boom")
		wantStatus(t, run(t, h, "WIN-ADMIN-001", Options{}), StatusUnknown)
	})
}

func TestAntiMalware(t *testing.T) {
	const (
		defenderOn      = `{"items":[{"AMServiceEnabled":true,"AntivirusEnabled":true,"RealTimeProtectionEnabled":true,"IsTamperProtected":true,"AntivirusSignatureAge":0,"AMRunningMode":"Normal"}]}`
		defenderStale   = `{"items":[{"AMServiceEnabled":true,"AntivirusEnabled":true,"RealTimeProtectionEnabled":true,"IsTamperProtected":true,"AntivirusSignatureAge":12,"AMRunningMode":"Normal"}]}`
		defenderNoTP    = `{"items":[{"AMServiceEnabled":true,"AntivirusEnabled":true,"RealTimeProtectionEnabled":true,"IsTamperProtected":false,"AntivirusSignatureAge":1,"AMRunningMode":"Normal"}]}`
		defenderRTOff   = `{"items":[{"AMServiceEnabled":true,"AntivirusEnabled":true,"RealTimeProtectionEnabled":false,"IsTamperProtected":false,"AntivirusSignatureAge":1,"AMRunningMode":"Normal"}]}`
		defenderPassive = `{"items":[{"AMServiceEnabled":true,"AntivirusEnabled":false,"RealTimeProtectionEnabled":false,"IsTamperProtected":false,"AntivirusSignatureAge":3,"AMRunningMode":"Passive Mode"}]}`
		// productState 397568 = on, current; 397584 = on, out of date; 393472 = off.
		onlyDefender     = `{"items":[{"displayName":"Windows Defender","productState":397568}]}`
		thirdPartyOn     = `{"items":[{"displayName":"Windows Defender","productState":393472},{"displayName":"Example Endpoint Protection","productState":397568}]}`
		thirdPartyStale  = `{"items":[{"displayName":"Example Endpoint Protection","productState":397584}]}`
		thirdPartyOff    = `{"items":[{"displayName":"Example Endpoint Protection","productState":393472}]}`
		noProducts       = `{"items":[]}`
		providerNotFound = `{"error":"Invalid namespace ","code":"InvalidNamespace"}`
	)
	cases := []struct {
		name, defender, products string
		want                     Status
		contains                 []string
	}{
		{"defender healthy", defenderOn, onlyDefender, StatusPass, []string{"real-time protection on", "tamper protection on"}},
		{"defender stale definitions", defenderStale, onlyDefender, StatusWarning, []string{"12 days old"}},
		{"defender tamper protection off", defenderNoTP, onlyDefender, StatusWarning, []string{"tamper protection off"}},
		{"defender real-time off, nothing else", defenderRTOff, onlyDefender, StatusFail, []string{"real-time protection off"}},
		{"defender passive, third party active", defenderPassive, thirdPartyOn, StatusPass, []string{"Example Endpoint Protection"}},
		{"third party out of date", defenderPassive, thirdPartyStale, StatusWarning, []string{"out of date"}},
		{"third party registered but off", defenderPassive, thirdPartyOff, StatusFail, nil},
		{"no defender class, third party active", providerNotFound, thirdPartyOn, StatusPass, nil},
		{"no defender class, no products", providerNotFound, noProducts, StatusFail, nil},
		{"neither source readable", providerNotFound, providerNotFound, StatusUnknown, nil},
		{"both access denied", psAccessDenied, psAccessDenied, StatusUnknown, []string{"elevated"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := probetest.Windows().SetCommand(probe.CmdWinDefender, tc.defender).SetCommand(probe.CmdWinAVProducts, tc.products)
			wantStatus(t, run(t, h, "WIN-EDR-001", Options{}), tc.want, tc.contains...)
		})
	}
}

func TestWindowsPatch(t *testing.T) {
	// The fake clock is 2026-12-09.
	const (
		recent  = `{"items":[{"id":"KB5000001","description":"Update","installedOn":"2026-10-14"},{"id":"KB5000002","description":"Security Update","installedOn":"2026-12-01"},{"id":"KB5000003","description":"Update","installedOn":""}]}`
		day49   = `{"items":[{"id":"KB5000004","description":"Security Update","installedOn":"2026-10-21"}]}`
		day50   = `{"items":[{"id":"KB5000005","description":"Security Update","installedOn":"2026-10-20"}]}`
		day65   = `{"items":[{"id":"KB5000006","description":"Security Update","installedOn":"2026-10-05"}]}`
		day66   = `{"items":[{"id":"KB5000007","description":"Security Update","installedOn":"2026-10-04"}]}`
		undated = `{"items":[{"id":"KB5000008","description":"Update","installedOn":""}]}`
	)
	cases := []struct {
		name, check, output string
		rebootPending       bool
		want                Status
		contains            []string
	}{
		{"workstation current", "WIN-PATCH-001", recent, false, StatusPass, []string{"KB5000002", "8 days ago"}},
		{"workstation restart pending", "WIN-PATCH-001", recent, true, StatusWarning, []string{"restart pending"}},
		{"workstation at the limit", "WIN-PATCH-001", day49, false, StatusPass, []string{"49 days ago"}},
		{"workstation past the limit", "WIN-PATCH-001", day50, false, StatusFail, []string{"49-day limit"}},
		{"stale outranks restart pending", "WIN-PATCH-001", day50, true, StatusFail, nil},
		{"server allows a longer window", "SVR-PATCH-001", day50, false, StatusPass, nil},
		{"server at the limit", "SVR-PATCH-001", day65, false, StatusPass, []string{"65 days ago"}},
		{"server past the limit", "SVR-PATCH-001", day66, false, StatusFail, []string{"65-day limit"}},
		{"no dated updates", "WIN-PATCH-001", undated, false, StatusUnknown, nil},
		{"no updates at all", "WIN-PATCH-001", `{"items":[]}`, false, StatusUnknown, nil},
		{"provider error", "WIN-PATCH-001", psAccessDenied, false, StatusUnknown, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := probetest.Windows().SetCommand(probe.CmdWinHotfixes, tc.output)
			h.Keys[strings.ToLower(probe.RegKeyWURebootRequired)] = tc.rebootPending
			r := run(t, h, tc.check, Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if r.FactKind != "os-patch" {
				t.Errorf("FactKind = %q", r.FactKind)
			}
		})
	}
}

const (
	firewallAllOn     = `{"items":[{"name":"Domain","enabled":1,"inbound":4},{"name":"Private","enabled":1,"inbound":4},{"name":"Public","enabled":1,"inbound":4}]}`
	firewallAllOff    = `{"items":[{"name":"Domain","enabled":0,"inbound":4},{"name":"Private","enabled":0,"inbound":4},{"name":"Public","enabled":0,"inbound":4}]}`
	firewallPublicOff = `{"items":[{"name":"Domain","enabled":1,"inbound":4},{"name":"Private","enabled":1,"inbound":4},{"name":"Public","enabled":0,"inbound":4}]}`
	firewallAllowIn   = `{"items":[{"name":"Domain","enabled":1,"inbound":2},{"name":"Private","enabled":1,"inbound":4},{"name":"Public","enabled":1,"inbound":4}]}`
	firewallTwoOnly   = `{"items":[{"name":"Domain","enabled":1,"inbound":4},{"name":"Private","enabled":1,"inbound":4}]}`
)

func TestWindowsFirewall(t *testing.T) {
	cases := []struct {
		name, output string
		want         Status
		contains     []string
	}{
		{"all profiles on", firewallAllOn, StatusPass, []string{"Domain on; Private on; Public on"}},
		{"all profiles off", firewallAllOff, StatusFail, []string{"Domain off; Private off; Public off"}},
		{"one profile off", firewallPublicOff, StatusFail, []string{"Public off"}},
		{"default inbound allow", firewallAllowIn, StatusWarning, []string{"default inbound Allow"}},
		{"profile missing from output", firewallTwoOnly, StatusUnknown, []string{"Public not reported"}},
		{"cmdlet failed", `{"error":"The term is not recognized","code":""}`, StatusUnknown, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := probetest.Windows().SetCommand(probe.CmdWinFirewall, tc.output)
			wantStatus(t, run(t, h, "WIN-FIREWALL-001", Options{}), tc.want, tc.contains...)
		})
	}
}

func TestInactivityLock(t *testing.T) {
	cases := []struct {
		name     string
		setup    func(h *probetest.Host)
		want     Status
		contains []string
	}{
		{"nothing configured", func(*probetest.Host) {}, StatusFail, []string{"No machine-level inactivity lock"}},
		{"group policy 900 seconds", func(h *probetest.Host) { h.SetDWORD(probe.RegKeyPoliciesSystem, "InactivityTimeoutSecs", 900) }, StatusPass, []string{"900 seconds", "Group Policy"}},
		{"group policy too long", func(h *probetest.Host) { h.SetDWORD(probe.RegKeyPoliciesSystem, "InactivityTimeoutSecs", 1800) }, StatusFail, []string{"1800 seconds"}},
		{"group policy zero means no limit", func(h *probetest.Host) { h.SetDWORD(probe.RegKeyPoliciesSystem, "InactivityTimeoutSecs", 0) }, StatusFail, nil},
		{"intune 10 minutes", func(h *probetest.Host) { h.SetDWORD(probe.RegKeyMDMDeviceLock, "MaxInactivityTimeDeviceLock", 10) }, StatusPass, []string{"600 seconds", "Intune"}},
		{"intune too long", func(h *probetest.Host) { h.SetDWORD(probe.RegKeyMDMDeviceLock, "MaxInactivityTimeDeviceLock", 30) }, StatusFail, nil},
		{"shorter of the two wins", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyPoliciesSystem, "InactivityTimeoutSecs", 3600)
			h.SetDWORD(probe.RegKeyMDMDeviceLock, "MaxInactivityTimeDeviceLock", 5)
		}, StatusPass, []string{"300 seconds"}},
		{"registry unreadable", func(h *probetest.Host) {
			h.RegErrors[strings.ToLower(probe.RegKeyPoliciesSystem)] = probe.ErrPermission
			h.RegErrors[strings.ToLower(probe.RegKeyMDMDeviceLock)] = probe.ErrPermission
		}, StatusUnknown, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := probetest.Windows()
			tc.setup(h)
			wantStatus(t, run(t, h, "WIN-LOCK-001", Options{}), tc.want, tc.contains...)
		})
	}
}

func hardenedServer() *probetest.Host {
	h := probetest.Windows().
		SetCommand(probe.CmdWinSMBServer, `{"enableSMB1":false,"requireSigning":true}`).
		SetCommand(probe.CmdWinFirewall, firewallAllOn).
		SetCommand(probe.CmdWinRemoteDesktop, remoteDesktopWithNLA)
	h.SetDWORD(probe.RegKeySchannelProtocols+`\TLS 1.0\Server`, "Enabled", 0)
	h.SetDWORD(probe.RegKeySchannelProtocols+`\TLS 1.1\Server`, "Enabled", 0)
	return h
}

func TestServerHardening(t *testing.T) {
	cases := []struct {
		name     string
		mutate   func(h *probetest.Host)
		want     Status
		contains []string
	}{
		{"fully hardened", func(*probetest.Host) {}, StatusPass, []string{"SMBv1 disabled", "TLS 1.0 disabled", "TLS 1.1 disabled"}},
		{"smb1 enabled", func(h *probetest.Host) { h.SetCommand(probe.CmdWinSMBServer, `{"enableSMB1":true}`) }, StatusFail, []string{"SMBv1 enabled"}},
		{"tls 1.0 left at the OS default", func(h *probetest.Host) {
			delete(h.DWORDs, probetest.RegName(probe.RegKeySchannelProtocols+`\TLS 1.0\Server`, "Enabled"))
		}, StatusFail, []string{"TLS 1.0 not disabled (operating-system default)"}},
		{"tls 1.1 explicitly enabled", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeySchannelProtocols+`\TLS 1.1\Server`, "Enabled", 0xFFFFFFFF)
		}, StatusFail, []string{"TLS 1.1 enabled"}},
		{"firewall off", func(h *probetest.Host) { h.SetCommand(probe.CmdWinFirewall, firewallAllOff) }, StatusFail, []string{"Domain off"}},
		{"smb cmdlet denied, registry says disabled", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinSMBServer, psAccessDenied)
			h.SetDWORD(probe.RegKeyLanmanServer, "SMB1", 0)
			h.SetDWORD(probe.RegKeyLanmanServer, "RequireSecuritySignature", 1)
		}, StatusPass, []string{"SMBv1 disabled", "SMB signing required"}},
		{"smb cmdlet denied, registry says enabled", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinSMBServer, psAccessDenied)
			h.SetDWORD(probe.RegKeyLanmanServer, "SMB1", 1)
		}, StatusFail, []string{"SMBv1 enabled"}},
		{"smb state unknown", func(h *probetest.Host) { h.SetCommand(probe.CmdWinSMBServer, psAccessDenied) }, StatusUnknown, []string{"SMBv1 state not determined"}},
		{"a failure outranks an unknown", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinSMBServer, psAccessDenied)
			h.SetCommand(probe.CmdWinFirewall, firewallAllOff)
		}, StatusFail, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := hardenedServer()
			tc.mutate(h)
			r := run(t, h, "SVR-HARDEN-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if tc.name == "smb state unknown" && !r.NeedsElevation {
				t.Error("NeedsElevation = false, want true when SMB state was denied")
			}
		})
	}
}

func TestServerLogging(t *testing.T) {
	cases := []struct {
		name     string
		setup    func(h *probetest.Host)
		want     Status
		contains []string
	}{
		{"both on", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinEventLog, `{"status":"Running"}`)
			h.SetDWORD(probe.RegKeyScriptBlockLogging, "EnableScriptBlockLogging", 1)
		}, StatusPass, []string{"Event Log service running", "script block logging enabled"}},
		{"script block logging not configured", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinEventLog, `{"status":"Running"}`)
		}, StatusFail, []string{"script block logging not enabled"}},
		{"script block logging set to 0", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinEventLog, `{"status":"Running"}`)
			h.SetDWORD(probe.RegKeyScriptBlockLogging, "EnableScriptBlockLogging", 0)
		}, StatusFail, nil},
		{"event log stopped", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinEventLog, `{"status":"Stopped"}`)
			h.SetDWORD(probe.RegKeyScriptBlockLogging, "EnableScriptBlockLogging", 1)
		}, StatusFail, []string{"not running (Stopped)"}},
		{"event log state unreadable", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyScriptBlockLogging, "EnableScriptBlockLogging", 1)
		}, StatusUnknown, []string{"state not determined"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := probetest.Windows()
			tc.setup(h)
			wantStatus(t, run(t, h, "SVR-LOGGING-001", Options{}), tc.want, tc.contains...)
		})
	}

	t.Run("security log size is evidence, not a grade", func(t *testing.T) {
		h := probetest.Windows().SetCommand(probe.CmdWinEventLog, `{"status":"Running"}`)
		h.SetDWORD(probe.RegKeyScriptBlockLogging, "EnableScriptBlockLogging", 1)
		h.SetDWORD(probe.RegKeySecurityLog, "MaxSize", 20971520)
		r := run(t, h, "SVR-LOGGING-001", Options{})
		wantStatus(t, r, StatusPass)
		if got := r.Raw["securityLogMaxSizeKB"]; got != uint32(20480) {
			t.Errorf("securityLogMaxSizeKB = %v, want 20480", got)
		}
		h.SetDWORD(probe.RegKeySecurityLogPolicy, "MaxSize", 196608)
		r = run(t, h, "SVR-LOGGING-001", Options{})
		if got := r.Raw["securityLogMaxSizeKB"]; got != uint32(196608) || r.Raw["securityLogMaxSizeSource"] != "policy" {
			t.Errorf("policy size not preferred: %v from %v", got, r.Raw["securityLogMaxSizeSource"])
		}
	})
}
