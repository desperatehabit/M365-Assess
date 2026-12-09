package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/portal"
	"github.com/desperatehabit/M365-Assess/agent/internal/state"
	"github.com/desperatehabit/M365-Assess/agent/internal/version"
)

// enrolToken finds the enrolment token: the --token flag, a file, or the
// environment, in that order. Exactly one source is expected.
func (a *App) enrolToken(flagValue, file string) (string, error) {
	sources := 0
	token := ""
	if flagValue != "" {
		sources++
		token = flagValue
	}
	if file != "" {
		sources++
		data, err := os.ReadFile(file)
		if err != nil {
			return "", fmt.Errorf("reading the token file: %w", err)
		}
		token = string(data)
	}
	if env := a.Getenv(EnrolTokenEnv); env != "" && sources == 0 {
		sources++
		token = env
	}
	if sources > 1 {
		return "", errors.New("give the enrolment token once: --token or --token-file, not both")
	}
	token = strings.TrimSpace(token)
	if token == "" {
		return "", fmt.Errorf("no enrolment token: use --token-file, the %s environment variable, or --token", EnrolTokenEnv)
	}
	return token, nil
}

func (a *App) cmdEnrol(ctx context.Context, args []string) int {
	fs := a.newFlagSet("enrol", "Exchange an enrolment token for this device's credential.")
	var common commonFlags
	common.register(fs)
	portalURL := fs.String("portal-url", "", "portal base URL, for example https://portal.example.com")
	tokenFlag := fs.String("token", "", "enrolment token (visible to other users in the process list; prefer --token-file)")
	tokenFile := fs.String("token-file", "", "file holding the enrolment token")
	force := fs.Bool("force", false, "enrol again, replacing the existing enrolment")
	if code, ok := parse(fs, args); !ok {
		return code
	}
	if err := common.validate(); err != nil {
		return a.fail(ExitUsage, "%v", err)
	}
	cfg, err := loadConfig(common.configPath)
	if err != nil {
		return a.fail(ExitError, "%v", err)
	}
	if *portalURL == "" {
		*portalURL = cfg.PortalURL
	}

	if common.dryRun {
		device := a.device(ctx, common.kind)
		request := portal.NewEnrolRequest("(redacted)", device, version.Agent)
		out := struct {
			DryRun  bool                `json:"dryRun"`
			Portal  string              `json:"portalUrl,omitempty"`
			Request portal.EnrolRequest `json:"enrol"`
		}{DryRun: true, Portal: *portalURL, Request: request}
		enc := json.NewEncoder(a.Stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(out); err != nil {
			return a.fail(ExitError, "%v", err)
		}
		return ExitOK
	}

	if *portalURL == "" {
		return a.fail(ExitUsage, "no portal URL: use --portal-url or set portalUrl in the configuration file")
	}
	if existing, err := state.Load(common.dataDir); err == nil && !*force {
		return a.fail(ExitError, "already enrolled as agent %s with %s. Use --force to enrol again.", existing.AgentID, existing.PortalURL)
	}
	token, err := a.enrolToken(*tokenFlag, *tokenFile)
	if err != nil {
		return a.fail(ExitUsage, "%v", err)
	}
	client, err := a.NewClient(*portalURL, portal.Options{CACertFile: cfg.CACertFile, UserAgentVersion: version.Agent})
	if err != nil {
		return a.fail(ExitError, "%v", err)
	}

	device := a.device(ctx, common.kind)
	response, err := client.Enrol(ctx, portal.NewEnrolRequest(token, device, version.Agent))
	if err != nil {
		if portal.IsUnauthorized(err) {
			return a.fail(ExitUnauthorized, "the portal rejected the enrolment token: it is invalid, expired or already used up.")
		}
		return a.fail(ExitError, "enrolment failed: %v", err)
	}

	st := &state.State{
		PortalURL:              client.BaseURL(),
		AgentID:                response.AgentID,
		DeviceID:               response.DeviceID,
		TenantID:               response.TenantID,
		AgentSecret:            response.AgentSecret,
		Role:                   response.Role,
		CheckInIntervalSeconds: int(clampInterval(response.CheckInIntervalSeconds).Seconds()),
		CheckSetVersion:        response.CheckSetVersion,
		EnrolledAt:             a.Host.Now().UTC(),
	}
	if err := state.Save(common.dataDir, st); err != nil {
		return a.fail(ExitError, "enrolled, but the credential could not be saved, so this enrolment is lost: %v", err)
	}

	fmt.Fprintf(a.Stdout, "Enrolled %s as agent %s (device %s).\n", device.Hostname, st.AgentID, st.DeviceID)
	fmt.Fprintf(a.Stdout, "Credential saved to %s. Check-in interval: %d seconds.\n", state.Path(common.dataDir), st.CheckInIntervalSeconds)
	if response.CheckSetVersion != "" && response.CheckSetVersion != version.CheckSet {
		fmt.Fprintf(a.Stderr, "Warning: %s.\n", describeMismatch(response.CheckSetVersion))
	}
	return ExitOK
}
