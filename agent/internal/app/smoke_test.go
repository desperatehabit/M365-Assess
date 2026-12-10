//go:build smoke

package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/checks"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// TestSmokeRealHost runs the real probes on the machine the test runs on, in
// dry-run mode: nothing is sent and nothing is written. It asserts structure,
// not posture, because the posture of a CI runner is not ours to choose. Its
// purpose is to catch a probe whose real output the parser does not expect,
// which the fixture-based tests cannot see.
//
// Run with: go test -tags smoke -run TestSmokeRealHost -v ./internal/app
func TestSmokeRealHost(t *testing.T) {
	host := probe.NewHost()
	kinds := []string{checks.KindServer}
	if host.OS() == probe.OSWindows {
		kinds = []string{checks.KindWorkstation, checks.KindServer}
	}
	emptyConfig := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(emptyConfig, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	valid := map[checks.Status]bool{
		checks.StatusPass: true, checks.StatusFail: true, checks.StatusWarning: true,
		checks.StatusReview: true, checks.StatusUnknown: true,
	}

	for _, kind := range kinds {
		t.Run(kind, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			a := New(&stdout, &stderr)
			dataDir := filepath.Join(t.TempDir(), "never-created")
			code := a.Main(context.Background(), []string{
				"run", "--dry-run", "--output", "json", "--kind", kind, "--data-dir", dataDir, "--config", emptyConfig,
			})
			if code != ExitOK {
				t.Fatalf("exit %d: %s", code, stderr.String())
			}
			if _, err := os.Stat(dataDir); err == nil {
				t.Error("the dry run created the data directory")
			}
			var report Report
			if err := json.Unmarshal(stdout.Bytes(), &report); err != nil {
				t.Fatalf("output is not JSON: %v\n%s", err, stdout.String())
			}

			want := checks.For(host.OS(), kind)
			if len(report.Results) != len(want) || len(report.Checkin.Facts) != len(want) {
				t.Fatalf("%d results and %d facts, want %d", len(report.Results), len(report.Checkin.Facts), len(want))
			}
			if report.Device.Hostname == "" || report.Device.Platform != host.OS() || report.Device.OSName == "" {
				t.Errorf("device = %+v", report.Device)
			}
			t.Logf("%s %s, %s %s, elevated=%v", report.Device.Platform, report.Device.Kind, report.Device.OSName, report.Device.OSVersion, report.Elevated)

			for i, r := range report.Results {
				t.Logf("%-17s %-8s %s", r.CheckID, r.Status, r.Summary)
				if r.CheckID != want[i].ID {
					t.Errorf("result %d is %s, want %s", i, r.CheckID, want[i].ID)
				}
				if !valid[r.Status] {
					t.Errorf("%s: status %q is not a wire status", r.CheckID, r.Status)
				}
				if strings.TrimSpace(r.Summary) == "" || strings.TrimSpace(r.CurrentValue) == "" {
					t.Errorf("%s: empty summary or current value", r.CheckID)
				}
				// A probe that ran but printed something the parser did not
				// expect is the failure this test exists to find.
				if text := fmt.Sprint(r.Raw["error"]); strings.Contains(text, "unexpected output") || strings.Contains(text, "printed nothing") {
					t.Errorf("%s: probe output was not understood: %s", r.CheckID, text)
				}
				if r.NeedsElevation && report.Elevated {
					t.Errorf("%s: reports that it needs elevation while the agent is elevated", r.CheckID)
				}
				if r.Raw["error"] != nil {
					t.Logf("    probe error: %v", r.Raw["error"])
				}
			}
		})
	}
}
