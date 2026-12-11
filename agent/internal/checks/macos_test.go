package checks

import (
	"context"
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
)

func TestMacOSParsers(t *testing.T) {
	t.Run("FileVault", func(t *testing.T) {
		cases := []struct {
			out    string
			status Status
			ok     bool
		}{
			{"FileVault is On.\n", StatusPass, true},
			{"FileVault is Off.\n", StatusFail, true},
			{"FileVault is On.\nEncryption in progress: Percent completed = 42.00\n", StatusWarning, true},
			{"FileVault is On.\nDecryption in progress: Percent completed = 10.00\n", StatusFail, true},
			{"unexpected output", StatusUnknown, false},
		}
		for _, tc := range cases {
			got, _, ok := parseFileVaultStatus(tc.out)
			if got != tc.status || ok != tc.ok {
				t.Errorf("parseFileVaultStatus(%q) = (%q, %v), want (%q, %v)", tc.out, got, ok, tc.status, tc.ok)
			}
		}
	})

	t.Run("Application Firewall", func(t *testing.T) {
		cases := []struct {
			out    string
			status Status
			ok     bool
		}{
			{"Firewall is enabled. (State = 1)\n", StatusPass, true},
			{"Firewall is enabled. (State = 2)\n", StatusPass, true},
			{"Firewall is disabled. (State = 0)\n", StatusFail, true},
			{"Firewall is enabled.\n", StatusPass, true},
			{"Firewall is disabled.\n", StatusFail, true},
			{"Firewall is enabled. (State = 9)\n", StatusUnknown, false},
			{"unexpected", StatusUnknown, false},
		}
		for _, tc := range cases {
			got, _, ok := parseFirewallState(tc.out)
			if got != tc.status || ok != tc.ok {
				t.Errorf("parseFirewallState(%q) = (%q, %v), want (%q, %v)", tc.out, got, ok, tc.status, tc.ok)
			}
		}
	})

	t.Run("Gatekeeper", func(t *testing.T) {
		cases := []struct {
			out    string
			status Status
			ok     bool
		}{
			{"assessments enabled\n", StatusPass, true},
			{"assessments disabled\n", StatusFail, true},
			{"unknown", StatusUnknown, false},
		}
		for _, tc := range cases {
			got, _, ok := parseGatekeeperStatus(tc.out)
			if got != tc.status || ok != tc.ok {
				t.Errorf("parseGatekeeperStatus(%q) = (%q, %v), want (%q, %v)", tc.out, got, ok, tc.status, tc.ok)
			}
		}
	})

	t.Run("MDM enrolment", func(t *testing.T) {
		cases := []struct {
			out    string
			status Status
			want   string
			ok     bool
		}{
			{"Enrolled via DEP: Yes\nMDM enrollment: Yes (User Approved)\n", StatusPass, "enrolled (user approved)", true},
			{"MDM enrollment: Yes\n", StatusPass, "enrolled", true},
			{"Enrolled via DEP: No\nMDM enrollment: No\n", StatusFail, "not enrolled", true},
			{"MDM enrollment: Maybe\n", StatusUnknown, "", false},
			{"No matching header\n", StatusUnknown, "", false},
		}
		for _, tc := range cases {
			got, val, ok := parseMDMEnrolment(tc.out)
			if got != tc.status || val != tc.want || ok != tc.ok {
				t.Errorf("parseMDMEnrolment(%q) = (%q, %q, %v), want (%q, %q, %v)", tc.out, got, val, ok, tc.status, tc.want, tc.ok)
			}
		}
	})
}

func TestMacBaselineCheck(t *testing.T) {
	t.Run("passes when all four controls are enabled", func(t *testing.T) {
		h := probetest.MacOS().
			SetCommand(probe.CmdMacFileVault, "FileVault is On.\n").
			SetCommand(probe.CmdMacFirewall, "Firewall is enabled. (State = 1)\n").
			SetCommand(probe.CmdMacGatekeeper, "assessments enabled\n").
			SetCommand(probe.CmdMacMDMEnrolment, "MDM enrollment: Yes (User Approved)\n")

		out := checkMacBaseline(context.Background(), h, Options{})
		if out.Status != StatusPass {
			t.Fatalf("status = %q, want pass (summary: %s)", out.Status, out.Summary)
		}
		if out.Raw["fileVault"] != "on" || out.Raw["mdmEnrolment"] != "enrolled (user approved)" {
			t.Errorf("unexpected raw evidence: %v", out.Raw)
		}
	})

	t.Run("fails when FileVault or Gatekeeper is off even if tool exits non-zero", func(t *testing.T) {
		h := probetest.MacOS().
			SetCommand(probe.CmdMacFileVault, "FileVault is Off.\n").
			SetCommand(probe.CmdMacFirewall, "Firewall is enabled. (State = 1)\n").
			SetCommand(probe.CmdMacMDMEnrolment, "MDM enrollment: Yes\n")
		h.Commands[probe.CmdMacGatekeeper] = probetest.CommandResult{Stdout: "assessments disabled\n", ExitCode: 1}

		out := checkMacBaseline(context.Background(), h, Options{})
		if out.Status != StatusFail {
			t.Fatalf("status = %q, want fail (summary: %s)", out.Status, out.Summary)
		}
		if !strings.Contains(out.Summary, "FileVault off") || !strings.Contains(out.Summary, "Gatekeeper disabled") {
			t.Errorf("summary = %q", out.Summary)
		}
	})

	t.Run("reports warning while FileVault encryption is in progress", func(t *testing.T) {
		h := probetest.MacOS().
			SetCommand(probe.CmdMacFileVault, "FileVault is On.\nEncryption in progress: Percent completed = 50.00\n").
			SetCommand(probe.CmdMacFirewall, "Firewall is enabled. (State = 2)\n").
			SetCommand(probe.CmdMacGatekeeper, "assessments enabled\n").
			SetCommand(probe.CmdMacMDMEnrolment, "MDM enrollment: Yes\n")

		out := checkMacBaseline(context.Background(), h, Options{})
		if out.Status != StatusWarning {
			t.Fatalf("status = %q, want warning (summary: %s)", out.Status, out.Summary)
		}
	})

	t.Run("records error when a tool prints unexpected output", func(t *testing.T) {
		h := probetest.MacOS().
			SetCommand(probe.CmdMacFileVault, "FileVault is On.\n").
			SetCommand(probe.CmdMacFirewall, "garbled").
			SetCommand(probe.CmdMacGatekeeper, "assessments enabled\n").
			SetCommand(probe.CmdMacMDMEnrolment, "MDM enrollment: Yes\n")

		out := checkMacBaseline(context.Background(), h, Options{})
		if out.Status != StatusUnknown {
			t.Fatalf("status = %q, want unknown (summary: %s)", out.Status, out.Summary)
		}
		if _, ok := out.Raw["error"]; !ok {
			t.Errorf("expected error key in raw: %v", out.Raw)
		}
	})
}

func TestIdentifyMacOS(t *testing.T) {
	h := probetest.MacOS().
		SetCommand(probe.CmdMacOSVersion, "ProductName:\t\tmacOS\nProductVersion:\t\t15.2\nBuildVersion:\t\t24C101\n").
		SetCommand(probe.CmdMacSerial, "  \"IOPlatformSerialNumber\" = \"C02EXAMPLE12\"\n")

	got := Identify(context.Background(), h)
	want := Identity{OSName: "macOS", OSVersion: "15.2", Serial: "C02EXAMPLE12", Kind: KindWorkstation}
	if got != want {
		t.Errorf("Identify(macOS) = %+v, want %+v", got, want)
	}
}
