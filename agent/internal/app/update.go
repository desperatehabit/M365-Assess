package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/portal"
	"github.com/desperatehabit/M365-Assess/agent/internal/release"
	"github.com/desperatehabit/M365-Assess/agent/internal/state"
	"github.com/desperatehabit/M365-Assess/agent/internal/version"
)

// maxManifestBytes caps a release manifest read from a file.
const maxManifestBytes = 1 << 20

// Update statuses beyond the standings in internal/release.
const (
	updateNoRelease = "no-release"
	updateRejected  = "rejected"
)

// UpdateReport is what `update --check` prints.
type UpdateReport struct {
	AgentVersion string `json:"agentVersion"`
	Platform     string `json:"platform"`
	Channel      string `json:"channel"`
	// Source is "portal" or the manifest file the release was read from.
	Source string `json:"source"`
	// Status is one of the release standings, "no-release" or "rejected".
	Status string `json:"status"`
	// Verified is true only when the release's signature was checked against
	// a key compiled into this agent. Nothing else in the report is to be
	// trusted when it is false.
	Verified bool              `json:"verified"`
	Release  *release.Verified `json:"release,omitempty"`
	// File and FileVerified are set when --file was given.
	File         string `json:"file,omitempty"`
	FileVerified bool   `json:"fileVerified,omitempty"`
	Reason       string `json:"reason,omitempty"`
}

var standingText = map[string]string{
	release.UpToDate:        "up to date",
	release.UpdateAvailable: "update available",
	release.UpdateRequired:  "update required: this agent is older than the minimum supported version",
	release.Ahead:           "this agent is newer than the release on this channel",
}

func (a *App) printUpdateReport(format string, r UpdateReport) error {
	if format == "json" {
		enc := json.NewEncoder(a.Stdout)
		enc.SetIndent("", "  ")
		enc.SetEscapeHTML(false)
		return enc.Encode(r)
	}
	w := a.Stdout
	fmt.Fprintf(w, "m365-assess-agent %s (%s), channel %s, manifest from %s\n", r.AgentVersion, r.Platform, r.Channel, r.Source)
	switch r.Status {
	case updateNoRelease:
		fmt.Fprintf(w, "No release is published on channel %s.\n", r.Channel)
		return nil
	case updateRejected:
		fmt.Fprintf(w, "Release rejected: %s\n", r.Reason)
		if r.Release != nil {
			// The manifest verified; it is the file that does not match.
			fmt.Fprintf(w, "Release %s is signed by a trusted key, but %s is not that release.\n", r.Release.Version, r.File)
		}
		return nil
	}
	fmt.Fprintf(w, "Release %s: signature verified\n", r.Release.Version)
	fmt.Fprintf(w, "Status: %s\n", standingText[r.Status])
	fmt.Fprintf(w, "Download: %s\nSHA-256:  %s\n", r.Release.URL, r.Release.SHA256)
	if r.Release.MinSupportedVersion != "" {
		fmt.Fprintf(w, "Minimum supported version: %s\n", r.Release.MinSupportedVersion)
	}
	if r.File != "" {
		fmt.Fprintf(w, "File %s matches the release.\n", r.File)
	}
	return nil
}

// readManifestFile reads a saved release manifest.
func readManifestFile(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("reading the release manifest: %w", err)
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxManifestBytes+1))
	if err != nil {
		return nil, fmt.Errorf("reading the release manifest: %w", err)
	}
	if len(data) > maxManifestBytes {
		return nil, fmt.Errorf("the release manifest %s is larger than %d bytes", path, maxManifestBytes)
	}
	return data, nil
}

// cmdUpdate verifies the release manifest and reports where this agent stands
// against it. It is a check only: the agent has no code that downloads a
// release, replaces its binary or starts another program.
func (a *App) cmdUpdate(ctx context.Context, args []string) int {
	fs := a.newFlagSet("update", "Verify the signed release manifest and report whether an update is available. Nothing is downloaded, installed or run.")
	check := fs.Bool("check", false, "verify the release manifest and report (required: there is no other mode)")
	channel := fs.String("channel", release.ChannelAll, "release channel: all or pilot")
	manifestPath := fs.String("manifest", "", "read the manifest from this file (a saved GET /v1/agent-releases response) instead of the portal")
	filePath := fs.String("file", "", "also check that this file is the release's binary, by SHA-256")
	output := fs.String("output", "text", "text or json")
	configPath := fs.String("config", "", "operator configuration file (default "+state.DefaultConfigPath()+", optional)")
	dataDir := fs.String("data-dir", state.DefaultDir(), "directory holding the agent's enrolment state")
	if code, ok := parse(fs, args); !ok {
		return code
	}
	if !*check {
		return a.fail(ExitUsage, "update only checks: run \"m365-assess-agent update --check\". The agent does not download or install updates.")
	}
	if *output != "text" && *output != "json" {
		return a.fail(ExitUsage, "--output must be text or json, not %q", *output)
	}
	if *channel != release.ChannelAll && *channel != release.ChannelPilot {
		return a.fail(ExitUsage, "--channel must be all or pilot, not %q", *channel)
	}

	report := UpdateReport{AgentVersion: version.Agent, Platform: a.Host.OS(), Channel: *channel}
	var manifest []byte
	if *manifestPath != "" {
		data, err := readManifestFile(*manifestPath)
		if err != nil {
			return a.fail(ExitError, "%v", err)
		}
		manifest, report.Source = data, *manifestPath
	} else {
		cfg, err := loadConfig(*configPath)
		if err != nil {
			return a.fail(ExitError, "%v", err)
		}
		st, err := state.Load(*dataDir)
		if errors.Is(err, state.ErrNotEnrolled) {
			return a.fail(ExitNotEnrolled, "not enrolled: no state in %s. Enrol first, or check a saved manifest with --manifest.", *dataDir)
		}
		if err != nil {
			return a.fail(ExitError, "%v", err)
		}
		client, err := a.NewClient(st.PortalURL, portal.Options{CACertFile: cfg.CACertFile, UserAgentVersion: version.Agent})
		if err != nil {
			return a.fail(ExitError, "%v", err)
		}
		data, err := client.Releases(ctx, st.AgentSecret)
		if err != nil {
			if portal.IsUnauthorized(err) {
				return a.fail(ExitUnauthorized, "the portal did not accept this agent's credential for the release manifest (%v). "+
					"Either the agent was revoked, or this portal serves the manifest to signed-in operators only; "+
					"in that case save the manifest and check it with --manifest.", err)
			}
			return a.fail(ExitError, "fetching the release manifest: %v", err)
		}
		manifest, report.Source = data, "portal"
	}

	reject := func(reason string) int {
		reason = strings.TrimPrefix(reason, "release: ")
		report.Status, report.Reason = updateRejected, reason
		if err := a.printUpdateReport(*output, report); err != nil {
			return a.fail(ExitError, "%v", err)
		}
		return a.fail(ExitUnverified, "release rejected: %s", reason)
	}

	channels, err := release.Parse(manifest)
	if err != nil {
		return reject(err.Error())
	}
	published, ok := release.Find(channels, *channel)
	if !ok {
		report.Status = updateNoRelease
		if err := a.printUpdateReport(*output, report); err != nil {
			return a.fail(ExitError, "%v", err)
		}
		return ExitOK
	}
	keys, err := a.ReleaseKeys()
	if err != nil {
		return a.fail(ExitError, "%v", err)
	}
	verified, err := release.Verify(published, a.Host.OS(), keys)
	if err != nil {
		return reject(err.Error())
	}
	standing, err := release.Standing(version.Agent, verified)
	if err != nil {
		return a.fail(ExitError, "%v", err)
	}
	report.Verified, report.Release, report.Status = true, &verified, standing

	if *filePath != "" {
		report.File = *filePath
		if err := release.VerifyFile(*filePath, verified); err != nil {
			if errors.Is(err, release.ErrDigestMismatch) {
				return reject(err.Error())
			}
			return a.fail(ExitError, "%v", err)
		}
		report.FileVerified = true
	}
	if err := a.printUpdateReport(*output, report); err != nil {
		return a.fail(ExitError, "%v", err)
	}
	return ExitOK
}
