package checks

import (
	"context"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
)

// handoffCheckIDs is the agreed check set, by platform and device kind. A check added or dropped must be a deliberate change here.
var handoffCheckIDs = map[string][]string{
	"windows/workstation": {"WIN-DISK-001", "WIN-ADMIN-001", "WIN-EDR-001", "WIN-PATCH-001", "WIN-FIREWALL-001", "WIN-LOCK-001", "WIN-USB-001", "WIN-DNS-001"},
	"windows/server":      {"SVR-PATCH-001", "SVR-HARDEN-001", "SVR-LOGGING-001", "SVR-BACKUP-001", "SVR-STIG-001"},
	"linux/server":        {"LNX-SSH-001", "LNX-PATCH-001", "LNX-FW-001", "LNX-AUDIT-001", "LNX-SERVICES-001"},
	"linux/workstation":   nil,
	"macos/workstation":   {"MAC-BASE-001"},
	"macos/server":        nil,
}

// portalFactKinds are the factKind values the portal accepts; a fact with any
// other kind is silently dropped by the check-in handler.
var portalFactKinds = map[string]bool{
	"os-patch": true, "disk-encryption": true, "av-edr": true, "firewall": true, "local-admins": true,
	"ssh-hardening": true, "firmware": true, "support-status": true, "management-exposure": true,
	"config-backup": true, "hypervisor-patching": true, "wireless-encryption": true, "custom": true,
}

func TestCheckSetMatchesTheAgreedIDs(t *testing.T) {
	total := 0
	for key, want := range handoffCheckIDs {
		hostOS, kind, _ := strings.Cut(key, "/")
		var got []string
		for _, c := range For(hostOS, kind) {
			got = append(got, c.ID)
		}
		if strings.Join(got, ",") != strings.Join(want, ",") {
			t.Errorf("For(%s, %s) = %v, want %v", hostOS, kind, got, want)
		}
		total += len(want)
	}
	if len(All()) != total {
		t.Errorf("All() has %d checks, want %d", len(All()), total)
	}
}

func TestCheckMetadataIsComplete(t *testing.T) {
	reID := regexp.MustCompile(`^(WIN|SVR|LNX|MAC)-[A-Z]+-\d{3}$`)
	seen := map[string]bool{}
	for _, c := range All() {
		if !reID.MatchString(c.ID) {
			t.Errorf("%s: unexpected check ID shape", c.ID)
		}
		if seen[c.ID] {
			t.Errorf("%s: duplicate check ID", c.ID)
		}
		seen[c.ID] = true
		if !portalFactKinds[c.FactKind] {
			t.Errorf("%s: factKind %q is not one the portal accepts", c.ID, c.FactKind)
		}
		if c.Severity != "High" && c.Severity != "Medium" && c.Severity != "Low" {
			t.Errorf("%s: severity %q", c.ID, c.Severity)
		}
		switch c.Privilege {
		case PrivilegeNone, PrivilegePartial, PrivilegeRequired:
		default:
			t.Errorf("%s: privilege %q", c.ID, c.Privilege)
		}
		for name, value := range map[string]string{
			"Setting": c.Setting, "Measures": c.Measures, "NotAssessed": c.NotAssessed, "RecommendedValue": c.RecommendedValue,
		} {
			if strings.TrimSpace(value) == "" {
				t.Errorf("%s: %s is empty", c.ID, name)
			}
		}
		if len(c.RecommendedValue) > 500 {
			t.Errorf("%s: RecommendedValue is over the portal's 500-character limit", c.ID)
		}
		if c.Run == nil {
			t.Errorf("%s: no Run function", c.ID)
		}
	}
}

func TestRunAllSurvivesAPanickingCheck(t *testing.T) {
	list := []Check{
		{ID: "WIN-PANIC-001", FactKind: "custom", Run: func(context.Context, probe.Host, Options) Outcome { panic("boom") }},
		{ID: "WIN-FINE-001", FactKind: "custom", RecommendedValue: "ok", Run: func(context.Context, probe.Host, Options) Outcome {
			return Outcome{Status: StatusPass, Summary: "fine"}
		}},
	}
	results := RunAll(context.Background(), probetest.Windows(), list, Options{})
	if len(results) != 2 {
		t.Fatalf("got %d results, want 2", len(results))
	}
	if results[0].Status != StatusUnknown || results[0].Raw["error"] != "boom" {
		t.Errorf("panicking check: status %q raw %v", results[0].Status, results[0].Raw)
	}
	if results[1].Status != StatusPass || results[1].CurrentValue != "fine" {
		t.Errorf("following check: status %q current %q", results[1].Status, results[1].CurrentValue)
	}
	for _, r := range results {
		if r.Raw == nil {
			t.Errorf("%s: Raw is nil; the portal expects an object", r.CheckID)
		}
		if !r.ObservedAt.Equal(time.Date(2026, 12, 9, 18, 0, 0, 0, time.UTC)) {
			t.Errorf("%s: ObservedAt = %v, want the host clock", r.CheckID, r.ObservedAt)
		}
	}
}

func TestEveryCheckReportsUnknownOnABlankHost(t *testing.T) {
	// A host that answers nothing is the worst case for every probe. No check
	// may claim a pass from the absence of data, except the two whose finding
	// is that the thing to harden does not exist.
	passWhenAbsent := map[string]bool{"LNX-SSH-001": true}
	for _, c := range All() {
		var h *probetest.Host
		switch c.OS {
		case probe.OSWindows:
			h = probetest.Windows()
		case probe.OSMacOS:
			h = probetest.MacOS()
		default:
			h = probetest.Linux()
		}
		r := RunAll(context.Background(), h, []Check{c}, Options{})[0]
		if r.Status == StatusPass && !passWhenAbsent[c.ID] {
			t.Errorf("%s passed on a host that answered nothing (summary: %s)", c.ID, r.Summary)
		}
		if r.Summary == "" || r.CurrentValue == "" {
			t.Errorf("%s: empty summary or current value on a blank host", c.ID)
		}
	}
}

func TestWorst(t *testing.T) {
	cases := []struct {
		in   []Status
		want Status
	}{
		{nil, StatusPass},
		{[]Status{StatusPass, StatusPass}, StatusPass},
		{[]Status{StatusPass, StatusReview}, StatusReview},
		{[]Status{StatusReview, StatusUnknown}, StatusUnknown},
		{[]Status{StatusUnknown, StatusWarning}, StatusWarning},
		{[]Status{StatusWarning, StatusFail, StatusUnknown}, StatusFail},
	}
	for _, tc := range cases {
		if got := worst(tc.in...); got != tc.want {
			t.Errorf("worst(%v) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestSshdConfigParser(t *testing.T) {
	h := probetest.Linux().
		SetFile(probe.PathSshdConfig, strings.Join([]string{
			"# a comment",
			"",
			"Include sshd_config.d/*.conf",
			"permitrootlogin=no",
			"PasswordAuthentication \"no\"",
			"PermitRootLogin yes",
			"X11Forwarding = yes",
			"Match Address 10.0.0.0/8",
			"    PermitRootLogin yes",
			"    KbdInteractiveAuthentication yes",
		}, "\n")).
		SetFile("/etc/ssh/sshd_config.d/10-first.conf", "PubkeyAuthentication yes\nMatch User backup\nPasswordAuthentication yes\n").
		SetFile("/etc/ssh/sshd_config.d/20-second.conf", "PubkeyAuthentication no\nKbdInteractiveAuthentication no\n")

	cfg, err := parseSshdConfig(h, probe.PathSshdConfig)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"permitrootlogin":              "no",  // "=" form; the later "yes" loses
		"passwordauthentication":       "no",  // quoted; the Match block in 10-first is conditional
		"pubkeyauthentication":         "yes", // 10-first is read before 20-second
		"kbdinteractiveauthentication": "no",  // set in 20-second, after 10-first's Match ended that file
		"x11forwarding":                "yes", // "Keyword = value"
	}
	for key, value := range want {
		if cfg.values[key] != value {
			t.Errorf("%s = %q, want %q", key, cfg.values[key], value)
		}
	}
	if len(cfg.skipped) != 0 {
		t.Errorf("skipped = %v, want none", cfg.skipped)
	}

	t.Run("self-including config terminates", func(t *testing.T) {
		loop := probetest.Linux().SetFile(probe.PathSshdConfig, "Include /etc/ssh/sshd_config\nPermitRootLogin no\n")
		cfg, err := parseSshdConfig(loop, probe.PathSshdConfig)
		if err != nil {
			t.Fatal(err)
		}
		if cfg.values["permitrootlogin"] != "no" || len(cfg.skipped) == 0 {
			t.Errorf("values %v skipped %v", cfg.values, cfg.skipped)
		}
	})

	t.Run("effective config output", func(t *testing.T) {
		values := parseSshdEffective("port 22\npermitrootlogin without-password\npasswordauthentication no\n")
		if values["permitrootlogin"] != "without-password" || values["passwordauthentication"] != "no" || values["port"] != "22" {
			t.Errorf("values = %v", values)
		}
	})
}

func TestIdentify(t *testing.T) {
	t.Run("windows workstation", func(t *testing.T) {
		h := probetest.Windows().SetCommand(probe.CmdWinIdentity,
			`{"caption":"Microsoft Windows 11 Pro","version":"10.0.26100","build":"26100","productType":1,"serial":"SN-12345678"}`)
		got := Identify(context.Background(), h)
		want := Identity{OSName: "Windows 11 Pro", OSVersion: "10.0.26100", Serial: "SN-12345678", Kind: KindWorkstation}
		if got != want {
			t.Errorf("got %+v, want %+v", got, want)
		}
	})
	t.Run("windows server and domain controller", func(t *testing.T) {
		for _, productType := range []string{"2", "3"} {
			h := probetest.Windows().SetCommand(probe.CmdWinIdentity,
				`{"caption":"Microsoft Windows Server 2022 Standard","version":"10.0.20348","build":"20348","productType":`+productType+`,"serial":"To be filled by O.E.M."}`)
			got := Identify(context.Background(), h)
			if got.Kind != KindServer || got.Serial != "" || got.OSName != "Windows Server 2022 Standard" {
				t.Errorf("productType %s: got %+v", productType, got)
			}
		}
	})
	t.Run("windows probe failure still yields an identity", func(t *testing.T) {
		got := Identify(context.Background(), probetest.Windows())
		if got.OSName != "Windows" || got.Kind != KindWorkstation {
			t.Errorf("got %+v", got)
		}
	})
	t.Run("linux", func(t *testing.T) {
		h := probetest.Linux().
			SetFile(probe.PathOSRelease, "NAME=\"Ubuntu\"\nVERSION_ID=\"24.04\"\nPRETTY_NAME=\"Ubuntu 24.04.1 LTS\"\n").
			SetFile(probe.PathProductSerial, "VMW-0000-1111\n")
		got := Identify(context.Background(), h)
		want := Identity{OSName: "Ubuntu 24.04.1 LTS", OSVersion: "24.04", Serial: "VMW-0000-1111", Kind: KindServer}
		if got != want {
			t.Errorf("got %+v, want %+v", got, want)
		}
	})
	t.Run("linux fallback os-release and unreadable serial", func(t *testing.T) {
		h := probetest.Linux().SetFile(probe.PathOSReleaseFallback, "NAME=Example Linux\nVERSION_ID=9\n")
		h.FileErrors[probe.PathProductSerial] = probe.ErrPermission
		got := Identify(context.Background(), h)
		if got.OSName != "Example Linux" || got.OSVersion != "9" || got.Serial != "" {
			t.Errorf("got %+v", got)
		}
	})
	t.Run("placeholder serials are dropped", func(t *testing.T) {
		for _, s := range []string{"", "0", "None", "Default string", "To Be Filled By O.E.M.", "00000000", "XXXXXXXX", " Not Specified "} {
			if got := cleanSerial(s); got != "" {
				t.Errorf("cleanSerial(%q) = %q, want empty", s, got)
			}
		}
		if got := cleanSerial("  PF3ABC12 "); got != "PF3ABC12" {
			t.Errorf("cleanSerial kept %q", got)
		}
	})
}
