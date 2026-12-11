package app

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/checks"
	"github.com/desperatehabit/M365-Assess/agent/internal/portal"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/state"
)

// All values here are invented; none identifies a real device or tenant.

const firewallAllOn = `{"items":[{"name":"Domain","enabled":1,"inbound":4},{"name":"Private","enabled":1,"inbound":4},{"name":"Public","enabled":1,"inbound":4}]}`

// evidenceConfig writes a configuration file that turns evidence upload on.
func evidenceConfig(t *testing.T, extra string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(path, []byte(`{"uploadEvidence":true`+extra+`}`), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func actions(outcomes []EvidenceOutcome) map[string]int {
	counts := map[string]int{}
	for _, o := range outcomes {
		counts[o.Action]++
	}
	return counts
}

func runReport(t *testing.T, h *harness, args ...string) Report {
	t.Helper()
	if code := h.run(append(args, "--output", "json")...); code != ExitOK {
		t.Fatalf("%v: exit %d: %s", args, code, h.stderr.String())
	}
	var report Report
	if err := json.Unmarshal(h.stdout.Bytes(), &report); err != nil {
		t.Fatalf("output is not JSON: %v\n%s", err, h.stdout.String())
	}
	return report
}

func TestOnceWithTheFlagUploadsEveryExtract(t *testing.T) {
	p := newPortalStub(t)
	h := newHarness(t, workstation())
	h.enrol(t, p)

	report := runReport(t, h, "run", "--once", "--upload-evidence")
	if len(p.checkins) != 1 || len(p.evidence) != 8 || actions(report.Evidence)[evidenceUploaded] != 8 {
		t.Fatalf("check-ins %d, uploads %d, outcomes %v", len(p.checkins), len(p.evidence), actions(report.Evidence))
	}
	first := p.evidence[0]
	if first.AgentID != "agent-1" || first.Filename != "win-disk-001-posture.json" || first.CheckIDs[0] != "WIN-DISK-001" {
		t.Errorf("first upload = %+v", first)
	}
	if out := report.Evidence[0]; out.CheckID != "WIN-DISK-001" || out.ArtifactID != "ev_1" || out.SHA256 != first.ExpectedSha256 {
		t.Errorf("first outcome = %+v", out)
	}
	for _, req := range p.evidence {
		if strings.Contains(req.ContentText, testSecret) || strings.Contains(req.Description, testSecret) {
			t.Errorf("%s: the device secret appears in an evidence upload", req.Filename)
		}
	}
	if out := h.stdout.String() + h.stderr.String(); strings.Contains(out, testSecret) {
		t.Error("the run printed the device secret")
	}

	st, err := state.Load(h.dataDir)
	if err != nil {
		t.Fatal(err)
	}
	rec := st.Evidence["WIN-FIREWALL-001"]
	if len(st.Evidence) != 8 || rec.Status != "fail" || rec.ArtifactID == "" || !rec.UploadedAt.Equal(time.Date(2026, 12, 9, 18, 0, 0, 0, time.UTC)) {
		t.Errorf("recorded %d uploads; firewall record %+v", len(st.Evidence), rec)
	}
	if st.AgentSecret != testSecret {
		t.Error("recording the uploads lost the device secret")
	}

	// Asked for by name again, nothing has changed and everything is still
	// uploaded: the operator wants evidence now.
	runReport(t, h, "run", "--once", "--upload-evidence")
	if len(p.evidence) != 16 {
		t.Errorf("a second explicit run made %d uploads in total, want 16", len(p.evidence))
	}
	if code := h.run("run", "--once", "--upload-evidence"); code != ExitOK || !strings.Contains(h.stdout.String(), "Evidence extracts: 8 uploaded.") {
		t.Errorf("text output: exit %d\n%s", code, h.stdout.String())
	}
}

func TestConfiguredUploadSendsOnlyWhatChangedOrAged(t *testing.T) {
	p := newPortalStub(t)
	host := workstation()
	h := newHarness(t, host)
	h.enrol(t, p)
	cfg := evidenceConfig(t, "")

	report := runReport(t, h, "run", "--once", "--config", cfg)
	if len(p.evidence) != 8 || actions(report.Evidence)[evidenceUploaded] != 8 {
		t.Fatalf("first cycle: %d uploads, outcomes %v", len(p.evidence), actions(report.Evidence))
	}

	// An hour later nothing has changed, so nothing is uploaded.
	host.Time = host.Time.Add(time.Hour)
	report = runReport(t, h, "run", "--once", "--config", cfg)
	if len(p.evidence) != 8 || actions(report.Evidence)[evidenceCurrent] != 8 {
		t.Fatalf("unchanged cycle: %d uploads, outcomes %v", len(p.evidence), actions(report.Evidence))
	}
	if out := report.Evidence[0]; out.ArtifactID != "ev_1" || !strings.Contains(out.Reason, "2026-12-09") {
		t.Errorf("a current extract should point at its upload: %+v", out)
	}

	// The firewall is fixed: that check's status changes, and only it uploads.
	host.SetCommand(probe.CmdWinFirewall, firewallAllOn)
	report = runReport(t, h, "run", "--once", "--config", cfg)
	if len(p.evidence) != 9 || p.evidence[8].CheckIDs[0] != "WIN-FIREWALL-001" || actions(report.Evidence)[evidenceCurrent] != 7 {
		t.Fatalf("after a status change: %d uploads, outcomes %v", len(p.evidence), actions(report.Evidence))
	}
	if !strings.Contains(p.evidence[8].ContentText, `"status": "pass"`) {
		t.Errorf("the new extract does not record the new status:\n%s", p.evidence[8].ContentText)
	}

	// One day short of the refresh age: still nothing.
	host.Time = time.Date(2027, 1, 8, 17, 0, 0, 0, time.UTC)
	runReport(t, h, "run", "--once", "--config", cfg)
	if len(p.evidence) != 9 {
		t.Fatalf("before the refresh age: %d uploads, want 9", len(p.evidence))
	}
	// Thirty days after the first upload, the seven unchanged extracts are
	// refreshed. The firewall extract is newer and waits its own thirty days.
	host.Time = time.Date(2027, 1, 8, 18, 0, 0, 0, time.UTC)
	report = runReport(t, h, "run", "--once", "--config", cfg)
	if len(p.evidence) != 16 || actions(report.Evidence)[evidenceUploaded] != 7 || actions(report.Evidence)[evidenceCurrent] != 1 {
		t.Fatalf("at the refresh age: %d uploads, outcomes %v", len(p.evidence), actions(report.Evidence))
	}

	t.Run("the refresh age is configurable", func(t *testing.T) {
		host.Time = time.Date(2027, 1, 12, 18, 0, 0, 0, time.UTC)
		before := len(p.evidence)
		runReport(t, h, "run", "--once", "--config", evidenceConfig(t, `,"evidenceRefreshDays":3`))
		if got := len(p.evidence) - before; got != 8 {
			t.Errorf("with a 3-day refresh, %d uploads, want 8", got)
		}
	})
}

func TestEvidenceIsOffUnlessAskedFor(t *testing.T) {
	p := newPortalStub(t)
	h := newHarness(t, workstation())
	h.enrol(t, p)
	report := runReport(t, h, "run", "--once")
	if p.evidenceAttempts != 0 || report.Evidence != nil {
		t.Errorf("uploads attempted %d, outcomes %v", p.evidenceAttempts, report.Evidence)
	}
	if strings.Contains(h.stdout.String(), `"evidence"`) {
		t.Error("the report mentions evidence when evidence upload is off")
	}
}

func TestAnUnreadCheckIsNotEvidence(t *testing.T) {
	p := newPortalStub(t)
	host := workstation()
	host.SetCommand(probe.CmdWinBitLocker, `{"error":"Access denied ","code":"AccessDenied"}`)
	h := newHarness(t, host)
	h.enrol(t, p)

	report := runReport(t, h, "run", "--once", "--upload-evidence")
	if len(p.evidence) != 7 || actions(report.Evidence)[evidenceSkipped] != 1 {
		t.Fatalf("%d uploads, outcomes %v", len(p.evidence), actions(report.Evidence))
	}
	if out := report.Evidence[0]; out.CheckID != "WIN-DISK-001" || out.Action != evidenceSkipped || out.Reason == "" {
		t.Errorf("outcome = %+v", out)
	}
	for _, req := range p.evidence {
		if req.CheckIDs[0] == "WIN-DISK-001" {
			t.Error("an extract was uploaded for a check that could not be read")
		}
	}
}

func TestEvidenceFailureDoesNotFailTheCheckIn(t *testing.T) {
	p := newPortalStub(t)
	p.evidenceStatus = 503
	h := newHarness(t, workstation())
	h.enrol(t, p)

	// A single run asked to upload reports the failure in its exit code, but
	// the check-in has happened and the report is still printed.
	code := h.run("run", "--once", "--upload-evidence", "--output", "json")
	if code != ExitError || !strings.Contains(h.stderr.String(), "checked in, but evidence upload failed") ||
		!strings.Contains(h.stderr.String(), "evidence.unavailable") {
		t.Fatalf("exit %d: %s", code, h.stderr.String())
	}
	var report Report
	if err := json.Unmarshal(h.stdout.Bytes(), &report); err != nil {
		t.Fatalf("no report was printed: %v", err)
	}
	if len(p.checkins) != 1 || report.Response == nil {
		t.Errorf("check-ins %d, response %v", len(p.checkins), report.Response)
	}
	// One refusal is enough: the rest wait for the next cycle.
	if p.evidenceAttempts != 1 || actions(report.Evidence)[evidenceFailed] != 8 {
		t.Errorf("attempts %d, outcomes %v", p.evidenceAttempts, actions(report.Evidence))
	}
	st, err := state.Load(h.dataDir)
	if err != nil || len(st.Evidence) != 0 {
		t.Errorf("a failed upload was recorded: %+v, %v", st, err)
	}

	// As a service the cycle succeeded: the loop does not back off or exit.
	cfg := evidenceConfig(t, "")
	if code := h.run("run", "--config", cfg); code != ExitOK {
		t.Fatalf("loop exit %d: %s", code, h.stderr.String())
	}
	if len(p.checkins) != 2 || !strings.Contains(h.stderr.String(), "evidence upload failed; it will be tried again next cycle") {
		t.Errorf("check-ins %d, log:\n%s", len(p.checkins), h.stderr.String())
	}

	// Once the portal accepts evidence, the next cycle uploads everything.
	p.evidenceStatus = 0
	if code := h.run("run", "--config", cfg); code != ExitOK || len(p.evidence) != 8 {
		t.Errorf("after recovery: exit %d, %d uploads", code, len(p.evidence))
	}
}

func TestDryRunPreviewsEvidenceAndSendsNothing(t *testing.T) {
	h := newHarness(t, workstation())
	report := runReport(t, h, "run", "--dry-run", "--upload-evidence")
	if h.clientsBuilt != 0 {
		t.Error("a dry run built a portal client")
	}
	if _, err := os.Stat(h.dataDir); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("a dry run created the data directory (%v)", err)
	}
	if len(report.EvidenceRequests) != 8 || actions(report.Evidence)[evidenceWouldUpload] != 8 {
		t.Fatalf("%d request bodies, outcomes %v", len(report.EvidenceRequests), actions(report.Evidence))
	}
	body := report.EvidenceRequests[0]
	if body.AgentID != "(not enrolled)" || body.ExpectedSha256 != report.Evidence[0].SHA256 || body.ContentText == "" {
		t.Errorf("first body = %+v", body)
	}
	var extract portal.PostureExtract
	if err := json.Unmarshal([]byte(body.ContentText), &extract); err != nil || extract.CheckID != "WIN-DISK-001" || !extract.Agent.Elevated {
		t.Errorf("extract = %+v, %v", extract, err)
	}

	if code := h.run("run", "--dry-run", "--upload-evidence"); code != ExitOK || !strings.Contains(h.stdout.String(), "Evidence extracts: 8 would upload.") {
		t.Errorf("text output: exit %d\n%s", code, h.stdout.String())
	}
	if code := h.run("run", "--dry-run", "--config", evidenceConfig(t, ""), "--output", "json"); code != ExitOK || !strings.Contains(h.stdout.String(), `"evidenceRequests"`) {
		t.Errorf("the configuration key did not turn the preview on: exit %d", code)
	}
}

func TestEvidenceRefreshDaysIsBounded(t *testing.T) {
	h := newHarness(t, workstation())
	for _, bad := range []string{`,"evidenceRefreshDays":-1`, `,"evidenceRefreshDays":366`} {
		if code := h.run("run", "--dry-run", "--config", evidenceConfig(t, bad)); code != ExitError || !strings.Contains(h.stderr.String(), "evidenceRefreshDays must be between 1 and 365") {
			t.Errorf("%s: exit %d: %s", bad, code, h.stderr.String())
		}
	}
	for _, good := range []string{`,"evidenceRefreshDays":1`, `,"evidenceRefreshDays":365`, `,"evidenceRefreshDays":0`} {
		if code := h.run("run", "--dry-run", "--config", evidenceConfig(t, good)); code != ExitOK {
			t.Errorf("%s: exit %d: %s", good, code, h.stderr.String())
		}
	}
	if got := evidenceRefresh(Config{}); got != 30*24*time.Hour {
		t.Errorf("default refresh = %v", got)
	}
}

func TestEvidenceDue(t *testing.T) {
	uploaded := time.Date(2026, 12, 9, 18, 0, 0, 0, time.UTC)
	rec := state.EvidenceRecord{Status: "pass", UploadedAt: uploaded}
	month := 30 * 24 * time.Hour
	cases := []struct {
		name   string
		known  bool
		status checks.Status
		now    time.Time
		want   bool
	}{
		{"never uploaded", false, checks.StatusPass, uploaded, true},
		{"unchanged a minute later", true, checks.StatusPass, uploaded.Add(time.Minute), false},
		{"status changed a minute later", true, checks.StatusFail, uploaded.Add(time.Minute), true},
		{"unchanged just before the refresh age", true, checks.StatusPass, uploaded.Add(month - time.Second), false},
		{"unchanged at the refresh age", true, checks.StatusPass, uploaded.Add(month), true},
		{"a clock set back does not trigger an upload", true, checks.StatusPass, uploaded.Add(-48 * time.Hour), false},
	}
	for _, tc := range cases {
		if got := evidenceDue(rec, tc.known, tc.status, tc.now, month); got != tc.want {
			t.Errorf("%s: due = %v, want %v", tc.name, got, tc.want)
		}
	}
}
