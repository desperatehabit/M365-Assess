package app

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"text/tabwriter"

	"log/slog"

	"github.com/desperatehabit/M365-Assess/agent/internal/checks"
	"github.com/desperatehabit/M365-Assess/agent/internal/portal"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// Report is what `run --dry-run` and `run --once` print.
type Report struct {
	DryRun          bool            `json:"dryRun"`
	AgentVersion    string          `json:"agentVersion"`
	CheckSetVersion string          `json:"checkSetVersion"`
	Elevated        bool            `json:"elevated"`
	Enrolled        bool            `json:"enrolled"`
	Device          portal.Device   `json:"device"`
	Results         []checks.Result `json:"results"`
	// Checkin is the exact body of POST /v1/agent/checkin.
	Checkin portal.CheckinRequest `json:"checkin"`
	// Response is the portal's answer; absent in a dry run.
	Response *portal.CheckinResponse `json:"response,omitempty"`
	// Evidence is what happened to each check's posture extract. It is
	// present only when evidence upload is on.
	Evidence []EvidenceOutcome `json:"evidence,omitempty"`
	// EvidenceRequests are the exact bodies of POST /v1/agent/evidence a dry
	// run would send.
	EvidenceRequests []portal.EvidenceRequest `json:"evidenceRequests,omitempty"`
}

func (a *App) printReport(format string, r Report) error {
	if format == "json" {
		enc := json.NewEncoder(a.Stdout)
		enc.SetIndent("", "  ")
		return enc.Encode(r)
	}
	w := a.Stdout
	mode := "checked in"
	if r.DryRun {
		mode = "dry run, nothing sent"
	}
	fmt.Fprintf(w, "m365-assess-agent %s, check set %s (%s)\n", r.AgentVersion, r.CheckSetVersion, mode)
	fmt.Fprintf(w, "Device: %s, %s %s, %s %s\n", r.Device.Hostname, r.Device.Platform, r.Device.Kind, r.Device.OSName, r.Device.OSVersion)
	privilege := "not elevated (checks that need elevation report unknown)"
	if r.Elevated {
		privilege = "elevated"
	}
	fmt.Fprintf(w, "Privilege: %s\n\n", privilege)

	tw := tabwriter.NewWriter(w, 0, 4, 2, ' ', 0)
	fmt.Fprintln(tw, "CHECK\tSTATUS\tCURRENT VALUE")
	for _, res := range r.Results {
		fmt.Fprintf(tw, "%s\t%s\t%s\n", res.CheckID, res.Status, res.CurrentValue)
	}
	if err := tw.Flush(); err != nil {
		return err
	}
	if len(r.Results) == 0 {
		fmt.Fprintf(w, "No checks apply to a %s %s.\n", r.Device.Platform, r.Device.Kind)
	}
	if r.Response != nil {
		fmt.Fprintf(w, "\nPortal accepted %d of %d facts.\n", r.Response.AcceptedFacts, len(r.Checkin.Facts))
	}
	if len(r.Evidence) > 0 {
		counts := map[string]int{}
		for _, e := range r.Evidence {
			counts[e.Action]++
		}
		var parts []string
		for _, action := range []string{evidenceWouldUpload, evidenceUploaded, evidenceCurrent, evidenceSkipped, evidenceFailed} {
			if n := counts[action]; n > 0 {
				parts = append(parts, fmt.Sprintf("%d %s", n, strings.ReplaceAll(action, "-", " ")))
			}
		}
		fmt.Fprintf(w, "\nEvidence extracts: %s.\n", strings.Join(parts, ", "))
		for _, e := range r.Evidence {
			if e.Action == evidenceFailed {
				fmt.Fprintf(w, "  %s: %s\n", e.CheckID, e.Reason)
			}
		}
	}
	return nil
}

// checkInfo is one row of `checks` output.
type checkInfo struct {
	ID               string `json:"checkId"`
	OS               string `json:"os"`
	Kind             string `json:"kind"`
	Severity         string `json:"severity"`
	FactKind         string `json:"factKind"`
	Privilege        string `json:"privilege"`
	Setting          string `json:"setting"`
	Measures         string `json:"measures"`
	NotAssessed      string `json:"notAssessed"`
	RecommendedValue string `json:"recommendedValue"`
}

func (a *App) printCheckSet(format string) int {
	all := checks.All()
	infos := make([]checkInfo, 0, len(all))
	for _, c := range all {
		infos = append(infos, checkInfo{
			ID: c.ID, OS: c.OS, Kind: c.Kind, Severity: c.Severity, FactKind: c.FactKind, Privilege: c.Privilege,
			Setting: c.Setting, Measures: c.Measures, NotAssessed: c.NotAssessed, RecommendedValue: c.RecommendedValue,
		})
	}
	switch format {
	case "json":
		type commandInfo struct {
			ID      probe.CommandID `json:"id"`
			OS      string          `json:"os"`
			Exe     string          `json:"executable"`
			Args    []string        `json:"arguments"`
			Purpose string          `json:"purpose"`
		}
		var cmds []commandInfo
		for _, c := range probe.Commands() {
			cmds = append(cmds, commandInfo{ID: c.ID, OS: c.OS, Exe: c.Exe, Args: c.Args, Purpose: c.Purpose})
		}
		enc := json.NewEncoder(a.Stdout)
		enc.SetIndent("", "  ")
		enc.SetEscapeHTML(false)
		if err := enc.Encode(map[string]any{"checks": infos, "commands": cmds}); err != nil {
			return a.fail(ExitError, "%v", err)
		}
	case "text":
		for _, c := range infos {
			fmt.Fprintf(a.Stdout, "%s  [%s %s, %s, %s]\n", c.ID, c.OS, c.Kind, strings.ToLower(c.Severity), c.Privilege)
			fmt.Fprintf(a.Stdout, "  %s\n  Measures:     %s\n  Not assessed: %s\n  Recommended:  %s\n\n", c.Setting, c.Measures, c.NotAssessed, c.RecommendedValue)
		}
	default:
		return a.fail(ExitUsage, "--output must be text or json, not %q", format)
	}
	return ExitOK
}

// maxLogBytes is the size at which the log file is rotated once.
const maxLogBytes = 5 << 20

// openLog points the logger at a file, if one was asked for. The previous
// file is kept as <name>.1 once it passes maxLogBytes.
func (a *App) openLog(path string) (closeFn func(), err error) {
	if path == "" {
		return func() {}, nil
	}
	if info, statErr := os.Stat(path); statErr == nil && info.Size() > maxLogBytes {
		_ = os.Rename(path, path+".1")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, fmt.Errorf("creating the log directory: %w", err)
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, fmt.Errorf("opening the log file: %w", err)
	}
	a.log = slog.New(slog.NewTextHandler(io.Writer(f), nil))
	a.logToFile = true
	return func() { f.Close() }, nil
}
