package checks

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
)

// All fixtures here are invented. No value comes from a real machine.

const (
	deviceControlOff  = `{"items":[{"DeviceControlState":"Disabled","DeviceControlDefaultEnforcement":""}]}`
	deviceControlOn   = `{"items":[{"DeviceControlState":"Enabled","DeviceControlDefaultEnforcement":"DefaultAllow"}]}`
	deviceControlDeny = `{"items":[{"DeviceControlState":"Enabled","DeviceControlDefaultEnforcement":"DefaultDeny"}]}`
	// An older Defender platform: Select-Object yields the properties as null.
	deviceControlAbsent = `{"items":[{"DeviceControlState":null,"DeviceControlDefaultEnforcement":null}]}`
)

// unmanagedWorkstation is a Windows host with no removable storage policy and
// the Explorer defaults a clean install has.
func unmanagedWorkstation() *probetest.Host {
	h := probetest.Windows().SetCommand(probe.CmdWinDeviceControl, deviceControlOff)
	h.SetDWORD(probe.RegKeyUSBStorService, "Start", 3)
	return h
}

func TestRemovableStorage(t *testing.T) {
	autoPlayOff := func(h *probetest.Host) { h.SetDWORD(probe.RegKeyExplorerPolicies, "NoDriveTypeAutoRun", 255) }
	cases := []struct {
		name     string
		mutate   func(h *probetest.Host)
		want     Status
		contains []string
	}{
		{"nothing configured", func(*probetest.Host) {}, StatusFail,
			[]string{"No removable storage restriction in machine policy", "AutoPlay not turned off"}},
		{"autoplay off alone is not a restriction", autoPlayOff, StatusFail, []string{"AutoPlay off for removable drives"}},
		{"deny all with autoplay off", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyRemovableStorage, "Deny_All", 1)
			autoPlayOff(h)
		}, StatusPass, []string{"all removable storage access denied by policy", "AutoPlay off"}},
		{"removable disk write denied, autoplay left on", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyRemovableDisks, "Deny_Write", 1)
		}, StatusWarning, []string{"write access to removable disks denied by policy", "AutoPlay not turned off"}},
		{"deny read alone does not block writes", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyRemovableDisks, "Deny_Read", 1)
		}, StatusFail, nil},
		{"a policy value of 0 is not a restriction", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyRemovableStorage, "Deny_All", 0)
			h.SetDWORD(probe.RegKeyBitLockerPolicy, "RDVDenyWriteAccess", 0)
			autoPlayOff(h)
		}, StatusFail, nil},
		{"intune storage policy", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyMDMStorage, "RemovableDiskDenyWriteAccess", 1)
			autoPlayOff(h)
		}, StatusPass, []string{"denied by Intune policy"}},
		{"bitlocker to go required", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyBitLockerPolicy, "RDVDenyWriteAccess", 1)
			autoPlayOff(h)
		}, StatusPass, []string{"limited to BitLocker-protected removable drives"}},
		{"removable device installation blocked", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyDeviceInstallRestrict, "DenyRemovableDevices", 1)
			autoPlayOff(h)
		}, StatusPass, []string{"installation of removable devices prevented"}},
		{"usb storage driver disabled", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyUSBStorService, "Start", 4)
			autoPlayOff(h)
		}, StatusPass, []string{"USB mass storage driver disabled"}},
		{"autoplay off for removable drives only", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyRemovableStorage, "Deny_All", 1)
			h.SetDWORD(probe.RegKeyExplorerPolicies, "NoDriveTypeAutoRun", 0x04)
		}, StatusPass, nil},
		{"the windows default autorun mask leaves removable drives on", func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyRemovableStorage, "Deny_All", 1)
			h.SetDWORD(probe.RegKeyExplorerPolicies, "NoDriveTypeAutoRun", 0x91)
		}, StatusWarning, nil},
		{"device control with default deny", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinDeviceControl, deviceControlDeny)
			autoPlayOff(h)
		}, StatusPass, []string{"Device Control enabled with default deny"}},
		{"device control with rules the agent does not read", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinDeviceControl, deviceControlOn)
		}, StatusReview, []string{"its rules decide what removable storage is blocked"}},
		{"device control properties absent", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinDeviceControl, deviceControlAbsent)
		}, StatusFail, nil},
		{"no defender provider", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinDeviceControl, psInvalidNamespace)
		}, StatusFail, nil},
		{"device control unreadable and no other restriction", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinDeviceControl, psAccessDenied)
		}, StatusUnknown, []string{"not every policy source could be read"}},
		{"device control unreadable but policy restricts", func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinDeviceControl, psAccessDenied)
			h.SetDWORD(probe.RegKeyRemovableStorage, "Deny_All", 1)
			autoPlayOff(h)
		}, StatusPass, nil},
		{"one policy key unreadable and no restriction elsewhere", func(h *probetest.Host) {
			h.RegErrors[strings.ToLower(probe.RegKeyBitLockerPolicy)] = fmt.Errorf("%w: denied", probe.ErrPermission)
		}, StatusUnknown, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := unmanagedWorkstation()
			tc.mutate(h)
			wantStatus(t, run(t, h, "WIN-USB-001", Options{}), tc.want, tc.contains...)
		})
	}

	t.Run("every registry read refused", func(t *testing.T) {
		h := unmanagedWorkstation()
		for _, key := range []string{
			probe.RegKeyRemovableStorage, probe.RegKeyRemovableDisks, probe.RegKeyMDMStorage, probe.RegKeyBitLockerPolicy,
			probe.RegKeyDeviceInstallRestrict, probe.RegKeyUSBStorService, probe.RegKeyExplorerPolicies,
		} {
			h.RegErrors[strings.ToLower(key)] = fmt.Errorf("%w: denied", probe.ErrPermission)
		}
		r := run(t, h, "WIN-USB-001", Options{})
		wantStatus(t, r, StatusUnknown)
		if !r.NeedsElevation {
			t.Error("NeedsElevation = false, want true when every read was refused")
		}
	})

	t.Run("evidence records what was read", func(t *testing.T) {
		h := unmanagedWorkstation()
		h.SetDWORD(probe.RegKeyRemovableDisks, "Deny_Write", 1)
		h.SetDWORD(probe.RegKeyExplorerPolicies, "NoDriveTypeAutoRun", 255)
		r := run(t, h, "WIN-USB-001", Options{})
		if r.Raw["removableDisksDenyWrite"] != uint32(1) || r.Raw["usbStorageDriverStart"] != uint32(3) || r.Raw["autoPlayOffForRemovableDrives"] != true {
			t.Errorf("raw = %v", r.Raw)
		}
		if _, set := r.Raw["allRemovableStorageDenyAll"]; set {
			t.Error("an absent policy value was recorded as evidence")
		}
	})
}

// backupHost is a fake Windows Server whose clock is 2026-12-09 18:00 UTC.
func backupHost(summary string) *probetest.Host {
	h := probetest.Windows().
		SetCommand(probe.CmdWinServerBackup, summary).
		SetCommand(probe.CmdWinShadowCopies, `{"items":[]}`)
	h.IsElevated = true
	return h
}

func backupSummary(lastSuccess, lastBackup string, lastResult int64, versions int) string {
	return fmt.Sprintf(`{"installed":true,"versions":%d,"lastSuccess":%q,"lastBackup":%q,"lastResult":%d,"nextBackup":"2026-12-10T02:00:00Z"}`,
		versions, lastSuccess, lastBackup, lastResult)
}

func TestServerBackup(t *testing.T) {
	cases := []struct {
		name     string
		summary  string
		want     Status
		contains []string
	}{
		{"feature not installed", `{"installed":false}`, StatusReview,
			[]string{"Windows Server Backup is not installed", "another product"}},
		{"installed, never run", backupSummary("", "", 0, 0), StatusReview, []string{"has never run"}},
		{"ran, never succeeded", backupSummary("", "2026-12-09T02:00:00Z", -2147024891, 0), StatusFail, []string{"no successful backup"}},
		{"succeeded last night", backupSummary("2026-12-09T02:10:00Z", "2026-12-09T02:10:00Z", 0, 14), StatusReview,
			[]string{"last succeeded 2026-12-09 (0 days ago)", "restore test still need operator evidence"}},
		{"succeeded two days ago", backupSummary("2026-12-07T02:10:00Z", "2026-12-07T02:10:00Z", 0, 14), StatusReview, []string{"2 days ago"}},
		{"three days stale", backupSummary("2026-12-06T02:10:00Z", "2026-12-06T02:10:00Z", 0, 14), StatusWarning,
			[]string{"3 days ago", "daily backups are expected"}},
		{"seven days is still a warning", backupSummary("2026-12-02T02:10:00Z", "2026-12-02T02:10:00Z", 0, 14), StatusWarning, []string{"7 days ago"}},
		{"eight days stale", backupSummary("2026-12-01T02:10:00Z", "2026-12-01T02:10:00Z", 0, 14), StatusFail,
			[]string{"8 days ago", "older than the 7-day limit"}},
		{"recent success, then a failed run", backupSummary("2026-12-08T02:10:00Z", "2026-12-09T02:00:00Z", -2147024891, 14), StatusWarning,
			[]string{"most recent run on 2026-12-09 did not succeed"}},
		{"a clock ahead of the server does not go negative", backupSummary("2026-12-10T02:10:00Z", "2026-12-10T02:10:00Z", 0, 1), StatusReview, []string{"0 days ago"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := run(t, backupHost(tc.summary), "SVR-BACKUP-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if r.Status == StatusPass {
				t.Error("SVR-BACKUP-001 must never pass on its own")
			}
		})
	}

	t.Run("shadow copies are evidence only", func(t *testing.T) {
		h := backupHost(`{"installed":false}`).SetCommand(probe.CmdWinShadowCopies,
			`{"items":[{"created":"2026-12-01T03:00:00Z"},{"created":"2026-12-08T03:00:00Z"},{"created":""}]}`)
		r := run(t, h, "SVR-BACKUP-001", Options{})
		wantStatus(t, r, StatusReview, "newest volume shadow copy 2026-12-08")
		if r.Raw["shadowCopies"] != 3 || r.Raw["newestShadowCopy"] != "2026-12-08T03:00:00Z" {
			t.Errorf("raw = %v", r.Raw)
		}
		if strings.Contains(r.CurrentValue, "shadow") {
			t.Errorf("the graded value mentions shadow copies: %q", r.CurrentValue)
		}
	})
	t.Run("unreadable shadow copies do not change the result", func(t *testing.T) {
		h := backupHost(`{"installed":false}`).SetCommand(probe.CmdWinShadowCopies, `{"error":"A general error occurred","code":"Failed"}`)
		r := run(t, h, "SVR-BACKUP-001", Options{})
		wantStatus(t, r, StatusReview)
		if r.Raw["shadowCopiesRead"] != false {
			t.Errorf("raw = %v", r.Raw)
		}
	})
	t.Run("summary refused without elevation", func(t *testing.T) {
		h := backupHost(`{"error":"The requested operation requires elevation.","code":""}`)
		h.IsElevated = false
		r := run(t, h, "SVR-BACKUP-001", Options{})
		wantStatus(t, r, StatusUnknown)
		if !r.NeedsElevation {
			t.Error("NeedsElevation = false")
		}
	})
	t.Run("summary fails while elevated", func(t *testing.T) {
		r := run(t, backupHost(`{"error":"The backup service is unavailable.","code":""}`), "SVR-BACKUP-001", Options{})
		wantStatus(t, r, StatusUnknown, "could not be read")
		if r.NeedsElevation {
			t.Error("NeedsElevation = true for an elevated agent")
		}
	})
}

// ssOutput is `ss -H -l -n -t -u` on an invented server.
const ssHardened = `udp   UNCONN 0      0      127.0.0.53%lo:53         0.0.0.0:*
udp   UNCONN 0      0       127.0.0.1:323        0.0.0.0:*
udp   UNCONN 0      0           [::1]:323           [::]:*
tcp   LISTEN 0      4096   127.0.0.53%lo:53         0.0.0.0:*
tcp   LISTEN 0      128          0.0.0.0:22         0.0.0.0:*
tcp   LISTEN 0      511                *:443              *:*
tcp   LISTEN 0      128             [::]:22            [::]:*
tcp   LISTEN 0      244        127.0.0.1:5432       0.0.0.0:*
`

func TestListeningServices(t *testing.T) {
	cases := []struct {
		name     string
		output   string
		want     Status
		contains []string
	}{
		{"ssh and https only", ssHardened, StatusPass,
			[]string{"No legacy cleartext service listening", "2 ports open beyond loopback: tcp/22, tcp/443"}},
		{"nothing listening", "", StatusPass, []string{"no service listens beyond loopback"}},
		{"loopback only", "tcp   LISTEN 0 128 127.0.0.1:23 0.0.0.0:*\ntcp   LISTEN 0 128 [::1]:21 [::]:*\n", StatusPass,
			[]string{"no service listens beyond loopback"}},
		{"telnet exposed", ssHardened + "tcp   LISTEN 0      128          0.0.0.0:23         0.0.0.0:*\n", StatusFail,
			[]string{"Legacy cleartext service listening beyond loopback: Telnet (tcp/23)", "3 ports open"}},
		{"ftp on one address", "tcp LISTEN 0 32 192.0.2.10:21 0.0.0.0:*\n", StatusFail, []string{"FTP (tcp/21)"}},
		{"tftp is udp", "udp UNCONN 0 0 0.0.0.0:69 0.0.0.0:*\n", StatusFail, []string{"TFTP (udp/69)"}},
		{"tcp 69 is not tftp", "tcp LISTEN 0 128 0.0.0.0:69 0.0.0.0:*\n", StatusPass, nil},
		{"rlogin and rexec", "tcp LISTEN 0 128 *:513 *:*\ntcp LISTEN 0 128 *:512 *:*\n", StatusFail, []string{"rexec (tcp/512), rlogin (tcp/513)"}},
		{"rpcbind on both protocols", "tcp LISTEN 0 4096 0.0.0.0:111 0.0.0.0:*\nudp UNCONN 0 0 0.0.0.0:111 0.0.0.0:*\ntcp LISTEN 0 4096 [::]:111 [::]:*\n", StatusWarning,
			[]string{"Rarely needed service listening beyond loopback: rpcbind (tcp/111), rpcbind (udp/111)", "2 ports open"}},
		{"port 514 could be syslog", "tcp LISTEN 0 25 0.0.0.0:514 0.0.0.0:*\n", StatusWarning, []string{"rsh or syslog over TCP (tcp/514)"}},
		{"udp 514 is syslog", "udp UNCONN 0 0 0.0.0.0:514 0.0.0.0:*\n", StatusPass, nil},
		{"x11", "tcp LISTEN 0 128 0.0.0.0:6010 0.0.0.0:*\n", StatusWarning, []string{"X11 (tcp/6010)"}},
		{"a failure outranks a warning", "tcp LISTEN 0 128 *:23 *:*\ntcp LISTEN 0 128 *:111 *:*\n", StatusFail,
			[]string{"Telnet (tcp/23); also rpcbind (tcp/111)"}},
		{"link-local ipv6 counts as exposed", "tcp LISTEN 0 128 [fe80::1]%eth0:23 [::]:*\n", StatusFail, nil},
		{"a socket bound to a device", "udp UNCONN 0 0 0.0.0.0%eth0:68 0.0.0.0:*\n", StatusPass, []string{"udp/68"}},
		{"unparseable lines are ignored", "Netid State Recv-Q\ngarbage\ntcp LISTEN 0 128 nocolon 0.0.0.0:*\ntcp LISTEN 0 128 0.0.0.0:* 0.0.0.0:*\ntcp LISTEN 0 128 0.0.0.0:22 0.0.0.0:*\n", StatusPass,
			[]string{"1 port open beyond loopback: tcp/22"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := probetest.Linux().SetCommand(probe.CmdSsListening, tc.output)
			wantStatus(t, run(t, h, "LNX-SERVICES-001", Options{}), tc.want, tc.contains...)
		})
	}

	t.Run("the same sockets in another order give the same result", func(t *testing.T) {
		lines := strings.Split(strings.TrimSpace(ssHardened), "\n")
		for i, j := 0, len(lines)-1; i < j; i, j = i+1, j-1 {
			lines[i], lines[j] = lines[j], lines[i]
		}
		forward := run(t, probetest.Linux().SetCommand(probe.CmdSsListening, ssHardened), "LNX-SERVICES-001", Options{})
		reversed := run(t, probetest.Linux().SetCommand(probe.CmdSsListening, strings.Join(lines, "\n")), "LNX-SERVICES-001", Options{})
		if forward.Summary != reversed.Summary || fmt.Sprint(forward.Raw) != fmt.Sprint(reversed.Raw) {
			t.Errorf("order changed the result:\n%s\n%s", forward.Summary, reversed.Summary)
		}
	})
	t.Run("many ports are summarised", func(t *testing.T) {
		var b strings.Builder
		for port := 8000; port < 8020; port++ {
			fmt.Fprintf(&b, "tcp LISTEN 0 128 0.0.0.0:%d 0.0.0.0:*\n", port)
		}
		r := run(t, probetest.Linux().SetCommand(probe.CmdSsListening, b.String()), "LNX-SERVICES-001", Options{})
		wantStatus(t, r, StatusPass, "20 ports open beyond loopback", "tcp/8011 and 8 more")
		if strings.Contains(r.Summary, "tcp/8012") {
			t.Errorf("summary lists more than %d ports: %s", maxPortsInSummary, r.Summary)
		}
	})
	t.Run("evidence lists every listener with its scope", func(t *testing.T) {
		r := run(t, probetest.Linux().SetCommand(probe.CmdSsListening, ssHardened), "LNX-SERVICES-001", Options{})
		listeners, ok := r.Raw["listeners"].([]listener)
		if !ok || len(listeners) != 8 || r.Raw["loopbackOnlySockets"] != 5 {
			t.Fatalf("raw = %v", r.Raw)
		}
		if first := listeners[0]; first != (listener{Protocol: "tcp", Address: "0.0.0.0", Port: 22, Scope: scopeExposed}) {
			t.Errorf("first listener = %+v", first)
		}
		for _, l := range listeners {
			if (l.Port == 53 || l.Port == 323 || l.Port == 5432) && l.Scope != scopeLoopback {
				t.Errorf("%+v should be loopback", l)
			}
		}
	})
	t.Run("ss missing", func(t *testing.T) {
		wantStatus(t, run(t, probetest.Linux(), "LNX-SERVICES-001", Options{}), StatusUnknown, "required system tool is not present")
	})
	t.Run("ss fails", func(t *testing.T) {
		h := probetest.Linux()
		h.Commands[probe.CmdSsListening] = probetest.CommandResult{ExitCode: 255}
		wantStatus(t, run(t, h, "LNX-SERVICES-001", Options{}), StatusUnknown)
	})
	t.Run("ss cannot be started", func(t *testing.T) {
		h := probetest.Linux()
		h.Commands[probe.CmdSsListening] = probetest.CommandResult{Err: errors.New("exec format error")}
		wantStatus(t, run(t, h, "LNX-SERVICES-001", Options{}), StatusUnknown)
	})
}
