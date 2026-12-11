package checks

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
)

// All fixtures here are invented. No value comes from a real machine.

func TestParseDNSFilterClients(t *testing.T) {
	cases := []struct {
		name         string
		services     []serviceState
		wantRunning  []string
		wantStopped  []string
		wantNoResult bool
	}{
		{name: "nothing installed", wantNoResult: true},
		{name: "one client running",
			services:    []serviceState{{"DNSFilter Agent", "Running"}},
			wantRunning: []string{"DNSFilter"}},
		{name: "one client stopped",
			services:    []serviceState{{"CloudflareWARP", "Stopped"}},
			wantStopped: []string{"Cloudflare WARP"}},
		{name: "a product with one service running is running",
			services:    []serviceState{{"Umbrella_RC", "Stopped"}, {"csc_umbrellaagent", "Running"}},
			wantRunning: []string{"Cisco Umbrella"}},
		{name: "names and states are matched without regard to case",
			services:    []serviceState{{" dnsfilter agent ", "running"}, {"ACUMBRELLAAGENT", "StartPending"}},
			wantRunning: []string{"DNSFilter"}, wantStopped: []string{"Cisco Umbrella"}},
		{name: "an unrelated service is ignored",
			services: []serviceState{{"Spooler", "Running"}}, wantNoResult: true},
		{name: "several products come back sorted",
			services:    []serviceState{{"CloudflareWARP", "Running"}, {"Umbrella_RC", "Running"}, {"DNSFilter Agent", "Stopped"}},
			wantRunning: []string{"Cisco Umbrella", "Cloudflare WARP"}, wantStopped: []string{"DNSFilter"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			running, stopped := parseDNSFilterClients(tc.services)
			if tc.wantNoResult {
				if len(running) != 0 || len(stopped) != 0 {
					t.Fatalf("running %v stopped %v, want neither", running, stopped)
				}
				return
			}
			if !reflect.DeepEqual(running, tc.wantRunning) {
				t.Errorf("running = %v, want %v", running, tc.wantRunning)
			}
			if !reflect.DeepEqual(stopped, tc.wantStopped) {
				t.Errorf("stopped = %v, want %v", stopped, tc.wantStopped)
			}
		})
	}
}

// Every service name the probe asks for must map to a product, and the
// reverse, or a client would be asked about and then ignored.
func TestDNSFilterServiceNamesMatchTheProbe(t *testing.T) {
	cmd, ok := probe.Lookup(probe.CmdWinDNSFilterClients)
	if !ok {
		t.Fatal("the DNS filter client command is not in the allowlist")
	}
	script := strings.ToLower(cmd.Args[len(cmd.Args)-1])
	for service := range dnsFilterProducts {
		if !strings.Contains(script, "'"+service+"'") {
			t.Errorf("the probe does not ask for the service %q", service)
		}
	}
	if got, want := strings.Count(script, "','")+1, len(dnsFilterProducts); got != want {
		t.Errorf("the probe asks for %d services, the check knows %d", got, want)
	}
}

const (
	npBlock      = `{"networkProtection":1,"runningMode":"Normal","realTimeProtection":true}`
	npAudit      = `{"networkProtection":2,"runningMode":"Normal","realTimeProtection":true}`
	npOff        = `{"networkProtection":0,"runningMode":"Normal","realTimeProtection":true}`
	npPassive    = `{"networkProtection":1,"runningMode":"Passive Mode","realTimeProtection":false}`
	npRealTimeOf = `{"networkProtection":1,"runningMode":"Normal","realTimeProtection":false}`
	npNotStated  = `{"networkProtection":null,"runningMode":"Normal","realTimeProtection":true}`

	dnsClientsNone    = `{"items":[]}`
	dnsClientRunning  = `{"items":[{"name":"DNSFilter Agent","status":"Running"}]}`
	dnsClientsStopped = `{"items":[{"name":"Umbrella_RC","status":"Stopped"}]}`
)

// smartScreenEnforced sets the policy that makes the SmartScreen half pass.
func smartScreenEnforced(h *probetest.Host) {
	h.SetDWORD(probe.RegKeyWindowsSystemPolicy, "EnableSmartScreen", 1)
	h.SetDWORD(probe.RegKeyEdgePolicy, "SmartScreenEnabled", 1)
}

func TestWebProtection(t *testing.T) {
	cases := []struct {
		name               string
		protection, client string
		policy             func(h *probetest.Host)
		want               Status
		needsElevation     bool
		contains           []string
	}{
		{"network protection blocking, smartscreen enforced", npBlock, dnsClientsNone, smartScreenEnforced, StatusPass, false,
			[]string{"Microsoft Defender Network Protection on (block mode)", "SmartScreen enforced by policy for Windows and Microsoft Edge"}},
		{"a dns filtering client instead of network protection", npOff, dnsClientRunning, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyMDMSmartScreen, "EnableSmartScreenInShell", 1)
			h.SetDWORD(probe.RegKeyChromePolicy, "SafeBrowsingProtectionLevel", 1)
		}, StatusPass, false, []string{"DNS filtering client running: DNSFilter", "SmartScreen enforced by policy for Windows and Google Chrome"}},
		{"both browsers enforced", npBlock, dnsClientRunning, func(h *probetest.Host) {
			smartScreenEnforced(h)
			h.SetDWORD(probe.RegKeyChromePolicy, "SafeBrowsingProtectionLevel", 2)
		}, StatusPass, false, []string{"block mode); DNS filtering client running: DNSFilter", "Microsoft Edge and Google Chrome"}},
		{"no defender on the machine, client running", psInvalidNamespace, dnsClientRunning, smartScreenEnforced, StatusPass, false,
			[]string{"DNS filtering client running: DNSFilter"}},
		{"network protection unreadable, client running", psAccessDenied, dnsClientRunning, smartScreenEnforced, StatusPass, false, nil},

		{"network protection in audit mode", npAudit, dnsClientsNone, smartScreenEnforced, StatusWarning, false,
			[]string{"audit mode: it logs but does not block"}},
		{"smartscreen left to the user", npBlock, dnsClientsNone, func(*probetest.Host) {}, StatusWarning, false,
			[]string{"SmartScreen not enforced by policy for Windows or a browser"}},
		{"smartscreen enforced for windows only", npBlock, dnsClientsNone, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyWindowsSystemPolicy, "EnableSmartScreen", 1)
		}, StatusWarning, false, []string{"SmartScreen not enforced by policy for a browser"}},
		{"smartscreen enforced for a browser only", npBlock, dnsClientsNone, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyEdgePolicy, "SmartScreenEnabled", 1)
		}, StatusWarning, false, []string{"SmartScreen not enforced by policy for Windows (on by default"}},

		{"nothing filters dns", npOff, dnsClientsNone, smartScreenEnforced, StatusFail, false,
			[]string{"No DNS filtering found: Microsoft Defender Network Protection off", "no DNSFilter, Cisco Umbrella or Cloudflare WARP client running"}},
		{"client installed but stopped", npOff, dnsClientsStopped, smartScreenEnforced, StatusFail, false,
			[]string{"(Cisco Umbrella installed but stopped)"}},
		{"network protection set but defender is passive", npPassive, dnsClientsNone, smartScreenEnforced, StatusFail, false,
			[]string{"Defender Antivirus is not the active antivirus"}},
		{"network protection set but real-time protection is off", npRealTimeOf, dnsClientsNone, smartScreenEnforced, StatusFail, false,
			[]string{"Defender Antivirus is not the active antivirus"}},
		{"no defender on the machine and no client", psInvalidNamespace, dnsClientsNone, smartScreenEnforced, StatusFail, false,
			[]string{"No DNS filtering found"}},
		{"smartscreen turned off for windows by group policy", npBlock, dnsClientsNone, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyWindowsSystemPolicy, "EnableSmartScreen", 0)
			h.SetDWORD(probe.RegKeyEdgePolicy, "SmartScreenEnabled", 1)
		}, StatusFail, false, []string{"turned off by policy for Windows"}},
		{"intune turning smartscreen off outranks group policy turning it on", npBlock, dnsClientsNone, func(h *probetest.Host) {
			smartScreenEnforced(h)
			h.SetDWORD(probe.RegKeyMDMSmartScreen, "EnableSmartScreenInShell", 0)
		}, StatusFail, false, []string{"turned off by policy for Windows"}},
		{"smartscreen turned off for edge", npBlock, dnsClientsNone, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyWindowsSystemPolicy, "EnableSmartScreen", 1)
			h.SetDWORD(probe.RegKeyEdgePolicy, "SmartScreenEnabled", 0)
		}, StatusFail, false, []string{"turned off by policy for Microsoft Edge"}},
		{"safe browsing turned off for chrome", npBlock, dnsClientsNone, func(h *probetest.Host) {
			smartScreenEnforced(h)
			h.SetDWORD(probe.RegKeyChromePolicy, "SafeBrowsingProtectionLevel", 0)
		}, StatusFail, false, []string{"turned off by policy for Google Chrome"}},

		{"network protection unreadable and no client", psAccessDenied, dnsClientsNone, smartScreenEnforced, StatusUnknown, true,
			[]string{"DNS filtering state not determined"}},
		{"network protection mode not reported", npNotStated, dnsClientsNone, smartScreenEnforced, StatusUnknown, false,
			[]string{"DNS filtering state not determined"}},
		{"client list unreadable", npOff, "", smartScreenEnforced, StatusUnknown, false,
			[]string{"DNS filtering state not determined"}},
		{"audit mode with the client list unreadable is not called a warning", npAudit, "", smartScreenEnforced, StatusUnknown, false,
			[]string{"DNS filtering state not determined"}},
		{"smartscreen policy unreadable", npBlock, dnsClientsNone, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyWindowsSystemPolicy, "EnableSmartScreen", 1)
			h.RegErrors[strings.ToLower(probe.RegKeyEdgePolicy)] = probe.ErrPermission
		}, StatusUnknown, true, []string{"SmartScreen policy not determined"}},
		{"a failure outranks what could not be read", psAccessDenied, dnsClientsNone, func(h *probetest.Host) {
			h.SetDWORD(probe.RegKeyWindowsSystemPolicy, "EnableSmartScreen", 0)
		}, StatusFail, false, []string{"DNS filtering state not determined", "turned off by policy for Windows"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := probetest.Windows().SetCommand(probe.CmdWinNetworkProtection, tc.protection)
			if tc.client != "" {
				h.SetCommand(probe.CmdWinDNSFilterClients, tc.client)
			}
			tc.policy(h)
			r := run(t, h, "WIN-DNS-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if r.NeedsElevation != tc.needsElevation {
				t.Errorf("NeedsElevation = %v, want %v", r.NeedsElevation, tc.needsElevation)
			}
			if r.FactKind != "custom" {
				t.Errorf("FactKind = %q", r.FactKind)
			}
		})
	}

	t.Run("evidence", func(t *testing.T) {
		h := probetest.Windows().
			SetCommand(probe.CmdWinNetworkProtection, npBlock).
			SetCommand(probe.CmdWinDNSFilterClients, `{"items":[{"name":"DNSFilter Agent","status":"Running"},{"name":"CloudflareWARP","status":"Stopped"}]}`)
		smartScreenEnforced(h)
		r := run(t, h, "WIN-DNS-001", Options{})
		encoded, err := json.Marshal(r.Raw)
		if err != nil {
			t.Fatal(err)
		}
		want := `{"dnsFilterClientsRunning":["DNSFilter"],"dnsFilterClientsStopped":["Cloudflare WARP"],` +
			`"networkProtection":{"defenderAntivirusActive":true,"mode":1},` +
			`"smartScreenPolicy":{"googleChrome":"not set","microsoftEdge":"enforced","windows":"enforced"}}`
		if string(encoded) != want {
			t.Errorf("raw = %s\nwant  %s", encoded, want)
		}
	})
}
