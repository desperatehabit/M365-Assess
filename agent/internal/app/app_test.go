package app

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/portal"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
	"github.com/desperatehabit/M365-Assess/agent/internal/state"
	"github.com/desperatehabit/M365-Assess/agent/internal/version"
)

// All values here are invented; none identifies a real device or tenant.

const (
	testToken  = "agtok_example-enrolment-token"
	testSecret = "agsec_example-device-secret"
)

// harness is an App wired to a fake host, with captured output.
type harness struct {
	*App
	stdout, stderr *bytes.Buffer
	dataDir        string
	emptyConfig    string
	clientsBuilt   int
}

func workstation() *probetest.Host {
	h := probetest.Windows().
		SetCommand(probe.CmdWinIdentity, `{"caption":"Microsoft Windows 11 Pro","version":"10.0.26100","build":"26100","productType":1,"serial":"SN-12345678"}`).
		SetCommand(probe.CmdWinBitLocker, `{"items":[{"DriveLetter":"C:","VolumeType":0,"ProtectionStatus":1,"ConversionStatus":1,"EncryptionMethod":7}]}`).
		SetCommand(probe.CmdWinDefender, `{"items":[{"AMServiceEnabled":true,"AntivirusEnabled":true,"RealTimeProtectionEnabled":true,"IsTamperProtected":true,"AntivirusSignatureAge":0,"AMRunningMode":"Normal"}]}`).
		SetCommand(probe.CmdWinAVProducts, `{"items":[{"displayName":"Windows Defender","productState":397568}]}`).
		SetCommand(probe.CmdWinHotfixes, `{"items":[{"id":"KB5000002","description":"Security Update","installedOn":"2026-12-01"}]}`).
		SetCommand(probe.CmdWinFirewall, `{"items":[{"name":"Domain","enabled":1,"inbound":4},{"name":"Private","enabled":1,"inbound":4},{"name":"Public","enabled":0,"inbound":4}]}`).
		SetCommand(probe.CmdWinDeviceControl, `{"items":[{"DeviceControlState":"Disabled","DeviceControlDefaultEnforcement":""}]}`)
	h.SetDWORD(probe.RegKeyPoliciesSystem, "InactivityTimeoutSecs", 900)
	h.SetDWORD(probe.RegKeyRemovableDisks, "Deny_Write", 1)
	h.SetDWORD(probe.RegKeyExplorerPolicies, "NoDriveTypeAutoRun", 255)
	h.Admins = []probe.GroupMember{{Name: `WKSTN-01\Administrator`, SID: "S-1-5-21-1111111111-2222222222-3333333333-500", Type: probe.MemberUser}}
	h.IsElevated = true
	return h
}

func newHarness(t *testing.T, host probe.Host) *harness {
	t.Helper()
	h := &harness{stdout: &bytes.Buffer{}, stderr: &bytes.Buffer{}, dataDir: filepath.Join(t.TempDir(), "agent")}
	h.emptyConfig = filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(h.emptyConfig, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	h.App = &App{
		Host:     host,
		Stdout:   h.stdout,
		Stderr:   h.stderr,
		Getenv:   func(string) string { return "" },
		Hostname: func() (string, error) { return "WKSTN-01", nil },
		Network:  func() (string, string) { return "192.0.2.10", "00:11:22:33:44:55" },
		NewClient: func(baseURL string, opts portal.Options) (*portal.Client, error) {
			h.clientsBuilt++
			opts.Timeout = 5 * time.Second
			return portal.New(baseURL, opts)
		},
		Sleep:     func(context.Context, time.Duration) bool { return false },
		AsService: func(string, func(context.Context) error) (bool, error) { return false, nil },
		// A plain build carries no release signing key.
		ReleaseKeys: func() ([]ed25519.PublicKey, error) { return nil, nil },
	}
	return h
}

// run invokes a command with the harness's data directory and, unless the
// test names its own, an empty configuration file, so nothing under the test
// machine's real agent directories is read or written.
func (h *harness) run(args ...string) int {
	h.stdout.Reset()
	h.stderr.Reset()
	full := append([]string{}, args...)
	if len(args) > 0 && (args[0] == "run" || args[0] == "enrol" || args[0] == "update") {
		full = append(full, "--data-dir", h.dataDir)
		named := false
		for _, a := range args {
			named = named || a == "--config"
		}
		if !named {
			full = append(full, "--config", h.emptyConfig)
		}
	}
	return h.Main(context.Background(), full)
}

// portalStub is a fake portal that enrols and accepts check-ins.
type portalStub struct {
	*httptest.Server
	mu          sync.Mutex
	enrols      []portal.EnrolRequest
	checkins    []portal.CheckinRequest
	tokens      []string
	rejectToken bool
	revoked     bool
	unavailable bool
	interval    int

	// evidence holds the accepted evidence uploads; evidenceAttempts counts
	// every upload request. A non-zero evidenceStatus refuses uploads the way
	// a portal with no Evidence Locker does.
	evidence         []portal.EvidenceRequest
	evidenceAttempts int
	evidenceStatus   int
	// releases is the body of GET /v1/agent-releases. While it is empty the
	// stub answers 401, as a portal that serves operators only does.
	releases string
}

func newPortalStub(t *testing.T) *portalStub {
	t.Helper()
	p := &portalStub{interval: 3600}
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		defer p.mu.Unlock()
		body, _ := io.ReadAll(r.Body)
		if p.unavailable {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case portal.EnrolPath:
			var req portal.EnrolRequest
			json.Unmarshal(body, &req)
			p.enrols = append(p.enrols, req)
			if p.rejectToken || req.EnrolmentToken != testToken {
				w.WriteHeader(http.StatusUnauthorized)
				io.WriteString(w, `{"code":"agent.invalid_enrolment_token","message":"invalid, expired, or exhausted enrolment token"}`)
				return
			}
			w.WriteHeader(http.StatusCreated)
			json.NewEncoder(w).Encode(portal.EnrolResponse{
				AgentID: "agent-1", DeviceID: "device-1", TenantID: "tenant-1", AgentSecret: testSecret,
				Role: "endpoint", CheckInIntervalSeconds: p.interval, CheckSetVersion: "1.0.0",
			})
		case portal.CheckinPath:
			p.tokens = append(p.tokens, r.Header.Get(portal.TokenHeader))
			if p.revoked || r.Header.Get(portal.TokenHeader) != testSecret {
				w.WriteHeader(http.StatusUnauthorized)
				io.WriteString(w, `{"code":"agent.unauthenticated","message":"invalid or revoked agent credential"}`)
				return
			}
			var req portal.CheckinRequest
			json.Unmarshal(body, &req)
			p.checkins = append(p.checkins, req)
			json.NewEncoder(w).Encode(portal.CheckinResponse{
				AgentID: "agent-1", DeviceID: "device-1", TenantID: "tenant-1", Role: "endpoint",
				CheckInIntervalSeconds: p.interval, AcceptedFacts: len(req.Facts), AcceptedFindings: len(req.Findings),
				ServerTime: "2026-12-09T18:00:01.000Z",
			})
		case portal.EvidencePath:
			p.evidenceAttempts++
			if p.revoked || r.Header.Get(portal.TokenHeader) != testSecret {
				w.WriteHeader(http.StatusUnauthorized)
				io.WriteString(w, `{"code":"agent.unauthenticated","message":"invalid or revoked agent credential"}`)
				return
			}
			if p.evidenceStatus != 0 {
				w.WriteHeader(p.evidenceStatus)
				io.WriteString(w, `{"code":"evidence.unavailable","message":"Evidence Locker is not configured on this server"}`)
				return
			}
			var req portal.EvidenceRequest
			json.Unmarshal(body, &req)
			sum := sha256.Sum256([]byte(req.ContentText))
			if digest := hex.EncodeToString(sum[:]); digest != req.ExpectedSha256 || req.ContentText == "" {
				w.WriteHeader(http.StatusBadRequest)
				io.WriteString(w, `{"code":"request.invalid","message":"uploaded artifact SHA-256 does not match expectedSha256"}`)
				return
			}
			p.evidence = append(p.evidence, req)
			w.WriteHeader(http.StatusCreated)
			json.NewEncoder(w).Encode(portal.EvidenceResponse{
				UploadID: fmt.Sprintf("agev_%d", len(p.evidence)), ArtifactID: fmt.Sprintf("ev_%d", len(p.evidence)),
				TenantID: "tenant-1", DeviceID: "device-1", Filename: req.Filename, Sha256: req.ExpectedSha256,
				SizeBytes: len(req.ContentText), CheckIDs: req.CheckIDs, UploadedAt: "2026-12-09T18:00:02.000Z",
			})
		case portal.ReleasesPath:
			if r.Method != http.MethodGet || p.releases == "" || r.Header.Get(portal.TokenHeader) != testSecret {
				w.WriteHeader(http.StatusUnauthorized)
				io.WriteString(w, `{"code":"auth.unauthenticated","message":"sign-in required"}`)
				return
			}
			io.WriteString(w, p.releases)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(p.Close)
	return p
}

func (h *harness) enrol(t *testing.T, p *portalStub) {
	t.Helper()
	if code := h.run("enrol", "--portal-url", p.URL, "--token", testToken); code != ExitOK {
		t.Fatalf("enrol exit %d: %s", code, h.stderr.String())
	}
}

func TestDryRunCollectsAndContactsNothing(t *testing.T) {
	h := newHarness(t, workstation())
	if code := h.run("run", "--dry-run", "--output", "json"); code != ExitOK {
		t.Fatalf("exit %d: %s", code, h.stderr.String())
	}
	if h.clientsBuilt != 0 {
		t.Error("a dry run built a portal client")
	}
	if _, err := os.Stat(h.dataDir); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("a dry run created the data directory (%v)", err)
	}

	var report Report
	if err := json.Unmarshal(h.stdout.Bytes(), &report); err != nil {
		t.Fatalf("output is not JSON: %v\n%s", err, h.stdout.String())
	}
	if !report.DryRun || report.Enrolled || !report.Elevated || report.Response != nil {
		t.Errorf("report header = %+v", report)
	}
	wantDevice := portal.Device{
		Hostname: "WKSTN-01", Kind: "workstation", Platform: "windows", OSName: "Windows 11 Pro",
		OSVersion: "10.0.26100", Serial: "SN-12345678", MACAddress: "00:11:22:33:44:55", IPAddress: "192.0.2.10",
	}
	if report.Device != wantDevice {
		t.Errorf("device = %+v, want %+v", report.Device, wantDevice)
	}
	wantStatuses := map[string]string{
		"WIN-DISK-001": "pass", "WIN-ADMIN-001": "warning", "WIN-EDR-001": "pass",
		"WIN-PATCH-001": "pass", "WIN-FIREWALL-001": "fail", "WIN-LOCK-001": "pass",
		"WIN-USB-001": "pass", "WIN-DNS-001": "warning",
	}
	if len(report.Results) != len(wantStatuses) || len(report.Checkin.Facts) != len(wantStatuses) {
		t.Fatalf("results %d, facts %d, want %d", len(report.Results), len(report.Checkin.Facts), len(wantStatuses))
	}
	for _, fact := range report.Checkin.Facts {
		if wantStatuses[fact.CheckID] != fact.Status {
			t.Errorf("%s status = %q, want %q", fact.CheckID, fact.Status, wantStatuses[fact.CheckID])
		}
	}
	if report.Checkin.AgentID != "(not enrolled)" || len(report.Checkin.Findings) != 0 {
		t.Errorf("checkin = %+v", report.Checkin)
	}
}

func TestDryRunTextOutput(t *testing.T) {
	h := newHarness(t, workstation())
	if code := h.run("run", "--dry-run"); code != ExitOK {
		t.Fatalf("exit %d: %s", code, h.stderr.String())
	}
	out := h.stdout.String()
	for _, want := range []string{"dry run, nothing sent", "WKSTN-01", "WIN-FIREWALL-001", "fail", "Public off", "Privilege: elevated"} {
		if !strings.Contains(out, want) {
			t.Errorf("text output does not contain %q:\n%s", want, out)
		}
	}
}

func TestKindOverrideSelectsTheServerCheckSet(t *testing.T) {
	h := newHarness(t, workstation())
	if code := h.run("run", "--dry-run", "--output", "json", "--kind", "server"); code != ExitOK {
		t.Fatalf("exit %d: %s", code, h.stderr.String())
	}
	var report Report
	json.Unmarshal(h.stdout.Bytes(), &report)
	if report.Device.Kind != "server" || len(report.Results) != 5 || !strings.HasPrefix(report.Results[0].CheckID, "SVR-") {
		t.Errorf("kind %q, results %d", report.Device.Kind, len(report.Results))
	}
}

func TestLinuxDryRun(t *testing.T) {
	host := probetest.Linux().
		SetFile(probe.PathOSRelease, "PRETTY_NAME=\"Ubuntu 24.04.1 LTS\"\nVERSION_ID=\"24.04\"\n").
		SetFile(probe.PathSshdConfig, "PermitRootLogin no\nPasswordAuthentication no\n")
	h := newHarness(t, host)
	h.Hostname = func() (string, error) { return "srv-01", nil }
	if code := h.run("run", "--dry-run", "--output", "json"); code != ExitOK {
		t.Fatalf("exit %d: %s", code, h.stderr.String())
	}
	var report Report
	json.Unmarshal(h.stdout.Bytes(), &report)
	if report.Device.Platform != "linux" || report.Device.Kind != "server" || report.Device.OSName != "Ubuntu 24.04.1 LTS" {
		t.Errorf("device = %+v", report.Device)
	}
	var ids []string
	for _, r := range report.Results {
		ids = append(ids, r.CheckID)
	}
	if strings.Join(ids, ",") != "LNX-SSH-001,LNX-PATCH-001,LNX-FW-001,LNX-AUDIT-001,LNX-SERVICES-001" {
		t.Errorf("checks run = %v", ids)
	}
	if report.Results[0].Status != "pass" {
		t.Errorf("LNX-SSH-001 = %q", report.Results[0].Status)
	}
}

func TestEnrolThenCheckIn(t *testing.T) {
	p := newPortalStub(t)
	h := newHarness(t, workstation())
	h.enrol(t, p)

	if got := p.enrols[0]; got.Hostname != "WKSTN-01" || got.Platform != "windows" || got.Kind != "workstation" ||
		got.Serial != "SN-12345678" || got.MACAddress != "00:11:22:33:44:55" || got.AgentVersion != version.Agent {
		t.Errorf("enrol request = %+v", got)
	}
	if out := h.stdout.String() + h.stderr.String(); strings.Contains(out, testSecret) || strings.Contains(out, testToken) {
		t.Errorf("enrol printed a credential:\n%s", out)
	}
	st, err := state.Load(h.dataDir)
	if err != nil {
		t.Fatal(err)
	}
	if st.AgentID != "agent-1" || st.AgentSecret != testSecret || st.PortalURL != p.URL || st.CheckInIntervalSeconds != 3600 {
		t.Errorf("state = %+v", st)
	}

	if code := h.run("run", "--once", "--output", "json"); code != ExitOK {
		t.Fatalf("run exit %d: %s", code, h.stderr.String())
	}
	if len(p.checkins) != 1 || p.tokens[0] != testSecret {
		t.Fatalf("check-ins %d, tokens %v", len(p.checkins), p.tokens)
	}
	got := p.checkins[0]
	if got.AgentID != "agent-1" || got.AgentVersion != version.Agent || got.Hostname != "WKSTN-01" || got.IPAddress != "192.0.2.10" || len(got.Facts) != 8 {
		t.Errorf("check-in = %+v", got)
	}
	var report Report
	if err := json.Unmarshal(h.stdout.Bytes(), &report); err != nil {
		t.Fatalf("output is not JSON: %v", err)
	}
	if report.DryRun || report.Response == nil || report.Response.AcceptedFacts != 8 {
		t.Errorf("report = %+v", report)
	}
	if out := h.stdout.String() + h.stderr.String(); strings.Contains(out, testSecret) {
		t.Error("run printed the device secret")
	}
}

func TestEnrolTokenSources(t *testing.T) {
	p := newPortalStub(t)

	t.Run("from a file", func(t *testing.T) {
		h := newHarness(t, workstation())
		file := filepath.Join(t.TempDir(), "token.txt")
		os.WriteFile(file, []byte(testToken+"\r\n"), 0o600)
		if code := h.run("enrol", "--portal-url", p.URL, "--token-file", file); code != ExitOK {
			t.Fatalf("exit %d: %s", code, h.stderr.String())
		}
	})
	t.Run("from the environment", func(t *testing.T) {
		h := newHarness(t, workstation())
		h.Getenv = func(name string) string {
			if name == EnrolTokenEnv {
				return testToken
			}
			return ""
		}
		if code := h.run("enrol", "--portal-url", p.URL); code != ExitOK {
			t.Fatalf("exit %d: %s", code, h.stderr.String())
		}
	})
	t.Run("none given", func(t *testing.T) {
		h := newHarness(t, workstation())
		if code := h.run("enrol", "--portal-url", p.URL); code != ExitUsage {
			t.Errorf("exit %d, want %d", code, ExitUsage)
		}
		if h.clientsBuilt != 0 {
			t.Error("contacted the portal without a token")
		}
	})
	t.Run("given twice", func(t *testing.T) {
		h := newHarness(t, workstation())
		file := filepath.Join(t.TempDir(), "token.txt")
		os.WriteFile(file, []byte(testToken), 0o600)
		if code := h.run("enrol", "--portal-url", p.URL, "--token", testToken, "--token-file", file); code != ExitUsage {
			t.Errorf("exit %d, want %d", code, ExitUsage)
		}
	})
}

func TestEnrolFailures(t *testing.T) {
	t.Run("rejected token", func(t *testing.T) {
		p := newPortalStub(t)
		p.rejectToken = true
		h := newHarness(t, workstation())
		if code := h.run("enrol", "--portal-url", p.URL, "--token", testToken); code != ExitUnauthorized {
			t.Errorf("exit %d, want %d", code, ExitUnauthorized)
		}
		if _, err := state.Load(h.dataDir); !errors.Is(err, state.ErrNotEnrolled) {
			t.Errorf("state after a rejected enrolment: %v", err)
		}
	})
	t.Run("plain HTTP to a remote host is refused before anything is sent", func(t *testing.T) {
		h := newHarness(t, workstation())
		if code := h.run("enrol", "--portal-url", "http://portal.example.com", "--token", testToken); code != ExitError {
			t.Errorf("exit %d, want %d", code, ExitError)
		}
		if !strings.Contains(h.stderr.String(), "https") {
			t.Errorf("stderr = %q", h.stderr.String())
		}
	})
	t.Run("no portal URL", func(t *testing.T) {
		h := newHarness(t, workstation())
		if code := h.run("enrol", "--token", testToken); code != ExitUsage {
			t.Errorf("exit %d, want %d", code, ExitUsage)
		}
	})
	t.Run("already enrolled needs --force", func(t *testing.T) {
		p := newPortalStub(t)
		h := newHarness(t, workstation())
		h.enrol(t, p)
		if code := h.run("enrol", "--portal-url", p.URL, "--token", testToken); code != ExitError {
			t.Errorf("exit %d, want %d", code, ExitError)
		}
		if len(p.enrols) != 1 {
			t.Errorf("the portal saw %d enrolments, want 1", len(p.enrols))
		}
		if code := h.run("enrol", "--portal-url", p.URL, "--token", testToken, "--force"); code != ExitOK {
			t.Errorf("--force exit %d: %s", code, h.stderr.String())
		}
	})
	t.Run("dry run sends nothing and redacts the token", func(t *testing.T) {
		h := newHarness(t, workstation())
		if code := h.run("enrol", "--dry-run", "--token", testToken); code != ExitOK {
			t.Fatalf("exit %d: %s", code, h.stderr.String())
		}
		if h.clientsBuilt != 0 || strings.Contains(h.stdout.String(), testToken) {
			t.Errorf("clients built %d; output:\n%s", h.clientsBuilt, h.stdout.String())
		}
		if !strings.Contains(h.stdout.String(), `"enrolmentToken": "(redacted)"`) {
			t.Errorf("output:\n%s", h.stdout.String())
		}
	})
}

func TestRunWithoutEnrolment(t *testing.T) {
	h := newHarness(t, workstation())
	if code := h.run("run", "--once"); code != ExitNotEnrolled {
		t.Errorf("exit %d, want %d", code, ExitNotEnrolled)
	}
	if h.clientsBuilt != 0 {
		t.Error("contacted the portal without being enrolled")
	}
}

func TestRevokedCredential(t *testing.T) {
	p := newPortalStub(t)
	h := newHarness(t, workstation())
	h.enrol(t, p)
	p.revoked = true
	if code := h.run("run", "--once"); code != ExitUnauthorized {
		t.Errorf("exit %d, want %d: %s", code, ExitUnauthorized, h.stderr.String())
	}
	if !strings.Contains(h.stderr.String(), "revoked") {
		t.Errorf("stderr = %q", h.stderr.String())
	}
}

func TestLoopRetriesAndHonoursThePortalInterval(t *testing.T) {
	p := newPortalStub(t)
	p.interval = 900
	h := newHarness(t, workstation())
	h.enrol(t, p)

	var waits []time.Duration
	h.Sleep = func(_ context.Context, d time.Duration) bool {
		waits = append(waits, d)
		switch len(waits) {
		case 1:
			p.mu.Lock()
			p.revoked = true // the next cycle is rejected
			p.mu.Unlock()
		case 2:
			p.mu.Lock()
			p.revoked = false
			p.unavailable = true // every later cycle fails
			p.mu.Unlock()
		}
		return len(waits) < 5
	}
	if code := h.run("run"); code != ExitOK {
		t.Fatalf("exit %d: %s", code, h.stderr.String())
	}
	if len(waits) != 5 {
		t.Fatalf("slept %d times, want 5", len(waits))
	}
	interval := 900 * time.Second
	if waits[0] < interval || waits[0] > interval+interval/10 {
		t.Errorf("after a good check-in waited %v, want the portal's 900s plus at most 10%% jitter", waits[0])
	}
	if waits[1] != interval {
		t.Errorf("after a rejected credential waited %v, want the full interval", waits[1])
	}
	if waits[2] != 2*time.Minute || waits[3] != 4*time.Minute || waits[4] != 8*time.Minute {
		t.Errorf("backoff after failures = %v, %v, %v; want 2m, 4m, 8m", waits[2], waits[3], waits[4])
	}
	if st, _ := state.Load(h.dataDir); st == nil || st.CheckInIntervalSeconds != 900 {
		t.Errorf("the portal's interval was not saved: %+v", st)
	}
}

func TestIntervalBoundsAndBackoff(t *testing.T) {
	for seconds, want := range map[int]time.Duration{
		0: time.Hour, -5: time.Hour, 1: 5 * time.Minute, 299: 5 * time.Minute, 300: 5 * time.Minute,
		3600: time.Hour, 86400: 24 * time.Hour, 999999: 24 * time.Hour,
	} {
		if got := clampInterval(seconds); got != want {
			t.Errorf("clampInterval(%d) = %v, want %v", seconds, got, want)
		}
	}
	hour := time.Hour
	for failures, want := range map[int]time.Duration{1: time.Minute, 2: 2 * time.Minute, 3: 4 * time.Minute, 6: 32 * time.Minute, 7: hour, 50: hour} {
		if got := retryDelay(failures, hour, false); got != want {
			t.Errorf("retryDelay(%d) = %v, want %v", failures, got, want)
		}
	}
	if got := retryDelay(1, hour, true); got != hour {
		t.Errorf("retryDelay for a rejected credential = %v, want the full interval", got)
	}
	for i := 0; i < 200; i++ {
		if got := withJitter(hour); got < hour || got > hour+6*time.Minute {
			t.Fatalf("withJitter(1h) = %v", got)
		}
	}
}

func TestConfigFile(t *testing.T) {
	p := newPortalStub(t)
	write := func(t *testing.T, content string) string {
		t.Helper()
		path := filepath.Join(t.TempDir(), "config.json")
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}

	t.Run("portal URL and findings come from the config", func(t *testing.T) {
		h := newHarness(t, workstation())
		cfg := write(t, `{"portalUrl":"`+p.URL+`","reportFindings":true}`)
		if code := h.run("enrol", "--config", cfg, "--token", testToken); code != ExitOK {
			t.Fatalf("enrol exit %d: %s", code, h.stderr.String())
		}
		if code := h.run("run", "--once", "--config", cfg); code != ExitOK {
			t.Fatalf("run exit %d: %s", code, h.stderr.String())
		}
		last := p.checkins[len(p.checkins)-1]
		if len(last.Findings) != 7 || last.Findings[0].Status != "Pass" {
			t.Errorf("findings = %+v", last.Findings)
		}
	})
	t.Run("approved local administrators reach the check", func(t *testing.T) {
		host := workstation()
		host.Admins = append(host.Admins, probe.GroupMember{Name: `WKSTN-01\mspadmin`, SID: "S-1-5-21-1111111111-2222222222-3333333333-1001", Type: probe.MemberUser})
		h := newHarness(t, host)
		if code := h.run("run", "--dry-run", "--output", "json"); code != ExitOK {
			t.Fatal(h.stderr.String())
		}
		if !strings.Contains(h.stdout.String(), "1 unexpected user account") {
			t.Errorf("without the allowlist the extra admin should be flagged:\n%s", h.stdout.String())
		}
		cfg := write(t, `{"allowedLocalAdmins":["mspadmin"]}`)
		if code := h.run("run", "--dry-run", "--output", "json", "--config", cfg); code != ExitOK {
			t.Fatal(h.stderr.String())
		}
		if strings.Contains(h.stdout.String(), "unexpected user account") {
			t.Errorf("the approved admin was still flagged:\n%s", h.stdout.String())
		}
	})
	t.Run("a misspelt key is an error", func(t *testing.T) {
		h := newHarness(t, workstation())
		cfg := write(t, `{"portalUri":"https://portal.example.com"}`)
		if code := h.run("run", "--dry-run", "--config", cfg); code != ExitError {
			t.Errorf("exit %d, want %d", code, ExitError)
		}
	})
	t.Run("a config file named explicitly must exist", func(t *testing.T) {
		h := newHarness(t, workstation())
		if code := h.run("run", "--dry-run", "--config", filepath.Join(t.TempDir(), "absent.json")); code != ExitError {
			t.Errorf("exit %d, want %d", code, ExitError)
		}
	})
}

func TestUsageErrors(t *testing.T) {
	h := newHarness(t, workstation())
	for _, args := range [][]string{
		{}, {"frobnicate"}, {"run", "--output", "yaml"}, {"run", "--kind", "toaster"}, {"run", "extra"}, {"run", "--no-such-flag"},
		{"checks", "--output", "yaml"},
	} {
		if code := h.run(args...); code != ExitUsage {
			t.Errorf("%v: exit %d, want %d", args, code, ExitUsage)
		}
	}
	if code := h.run("version"); code != ExitOK || !strings.Contains(h.stdout.String(), version.Agent) {
		t.Errorf("version: exit %d output %q", code, h.stdout.String())
	}
	if code := h.run("run", "-h"); code != ExitOK {
		t.Errorf("run -h: exit %d", code)
	}
}

func TestChecksCommandDocumentsTheBoundary(t *testing.T) {
	h := newHarness(t, workstation())
	if code := h.run("checks", "--output", "json"); code != ExitOK {
		t.Fatalf("exit %d: %s", code, h.stderr.String())
	}
	var doc struct {
		Checks   []map[string]string `json:"checks"`
		Commands []struct {
			ID        string   `json:"id"`
			Exe       string   `json:"executable"`
			Arguments []string `json:"arguments"`
		} `json:"commands"`
	}
	if err := json.Unmarshal(h.stdout.Bytes(), &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Checks) != 19 {
		t.Errorf("listed %d checks, want 19", len(doc.Checks))
	}
	if len(doc.Commands) != len(probe.Commands()) {
		t.Errorf("listed %d commands, the allowlist has %d", len(doc.Commands), len(probe.Commands()))
	}
	if code := h.run("checks"); code != ExitOK || !strings.Contains(h.stdout.String(), "Not assessed:") {
		t.Errorf("text listing: exit %d", code)
	}
}

func TestLogFile(t *testing.T) {
	p := newPortalStub(t)
	h := newHarness(t, workstation())
	h.enrol(t, p)
	logPath := filepath.Join(t.TempDir(), "logs", "agent.log")
	if code := h.run("run", "--once", "--log-file", logPath); code != ExitOK {
		t.Fatalf("exit %d: %s", code, h.stderr.String())
	}
	data, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), "checked in") {
		t.Errorf("log = %q", data)
	}
	if strings.Contains(string(data), testSecret) {
		t.Error("the log contains the device secret")
	}
}

// A service has no standard error, so the reason the agent refused to start
// has to reach the log file.
func TestStartupFailureReachesTheLogFile(t *testing.T) {
	h := newHarness(t, workstation())
	logPath := filepath.Join(t.TempDir(), "agent.log")
	if code := h.run("run", "--log-file", logPath); code != ExitNotEnrolled {
		t.Fatalf("exit %d, want %d", code, ExitNotEnrolled)
	}
	data, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), "not enrolled") || !strings.Contains(string(data), "level=ERROR") {
		t.Errorf("log = %q", data)
	}
}
