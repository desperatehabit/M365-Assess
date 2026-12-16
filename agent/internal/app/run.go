package app

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/checks"
	"github.com/desperatehabit/M365-Assess/agent/internal/portal"
	"github.com/desperatehabit/M365-Assess/agent/internal/state"
	"github.com/desperatehabit/M365-Assess/agent/internal/version"
)

// Check-in interval bounds. The portal chooses the interval; the agent keeps
// it inside these limits whatever the portal sends.
const (
	defaultIntervalSeconds = 3600
	minIntervalSeconds     = 300
	maxIntervalSeconds     = 86400
	firstRetry             = time.Minute
)

// clampInterval returns a check-in interval inside the agent's bounds.
func clampInterval(seconds int) time.Duration {
	switch {
	case seconds <= 0:
		seconds = defaultIntervalSeconds
	case seconds < minIntervalSeconds:
		seconds = minIntervalSeconds
	case seconds > maxIntervalSeconds:
		seconds = maxIntervalSeconds
	}
	return time.Duration(seconds) * time.Second
}

// retryDelay is how long to wait after a failed check-in: one minute, doubling
// with each consecutive failure, and never longer than the normal interval. A
// rejected credential waits the full interval, since retrying sooner cannot
// help.
func retryDelay(failures int, interval time.Duration, unauthorized bool) time.Duration {
	if unauthorized || failures <= 0 {
		return interval
	}
	delay := firstRetry
	for i := 1; i < failures && delay < interval; i++ {
		delay *= 2
	}
	if delay > interval {
		delay = interval
	}
	return delay
}

// withJitter spreads check-ins by up to ten percent so a fleet that started
// together does not keep arriving together.
func withJitter(d time.Duration) time.Duration {
	return d + time.Duration(rand.Int64N(int64(d)/10+1))
}

// collection is one pass over the check set.
type collection struct {
	device  portal.Device
	results []checks.Result
}

func (a *App) collect(ctx context.Context, kindOverride string, cfg Config) collection {
	device := a.device(ctx, kindOverride)
	if cfg.RemoteControl != nil {
		rc := &portal.RemoteControlLink{}
		if device.RemoteControl != nil {
			*rc = *device.RemoteControl
		}
		if cfg.RemoteControl.MeshNodeID != "" {
			rc.MeshNodeID = cfg.RemoteControl.MeshNodeID
		}
		if cfg.RemoteControl.MeshGroupID != "" {
			rc.MeshGroupID = cfg.RemoteControl.MeshGroupID
		}
		if cfg.RemoteControl.RustDeskID != "" {
			rc.RustDeskID = cfg.RemoteControl.RustDeskID
		}
		if rc.MeshNodeID != "" || rc.MeshGroupID != "" || rc.RustDeskID != "" {
			device.RemoteControl = rc
		}
	}
	list := checks.For(a.Host.OS(), device.Kind)
	results := checks.RunAll(ctx, a.Host, list, checks.Options{AllowedLocalAdmins: cfg.AllowedLocalAdmins})
	return collection{device: device, results: results}
}

func (a *App) cmdRun(ctx context.Context, args []string) int {
	fs := a.newFlagSet("run", "Collect posture and check in to the portal.")
	var common commonFlags
	common.register(fs)
	once := fs.Bool("once", false, "run a single cycle and exit")
	uploadEvidence := fs.Bool("upload-evidence", false, "also upload a posture extract per check to the portal's Evidence Locker; with --once, upload every extract now")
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

	evidence := *uploadEvidence || cfg.UploadEvidence
	if common.dryRun {
		return a.dryRun(ctx, common, cfg, evidence)
	}

	closeLog, err := a.openLog(common.logFile)
	if err != nil {
		return a.fail(ExitError, "%v", err)
	}
	defer closeLog()

	st, err := state.Load(common.dataDir)
	if errors.Is(err, state.ErrNotEnrolled) {
		return a.fail(ExitNotEnrolled, "not enrolled: no state in %s. Run \"m365-assess-agent enrol\" first, or use --dry-run to collect without a portal.", common.dataDir)
	}
	if err != nil {
		return a.fail(ExitError, "%v", err)
	}
	client, err := a.NewClient(st.PortalURL, portal.Options{CACertFile: cfg.CACertFile, UserAgentVersion: version.Agent})
	if err != nil {
		return a.fail(ExitError, "%v", err)
	}
	r := &runner{
		app: a, common: common, cfg: cfg, state: st, client: client,
		evidence: evidence,
		// Asked for by name on a single run, every extract is uploaded now.
		// As a service, only what has changed or aged is.
		forceEvidence: *once && *uploadEvidence,
	}

	if *once {
		report, err := r.cycle(ctx)
		if err != nil {
			a.log.Error("check-in failed", "error", err.Error())
			if portal.IsUnauthorized(err) {
				return a.fail(ExitUnauthorized, "the portal rejected this agent's credential; it may have been revoked. Enrol again with a new token.")
			}
			return a.fail(ExitError, "check-in failed: %v", err)
		}
		if err := a.printReport(common.output, report); err != nil {
			return a.fail(ExitError, "%v", err)
		}
		if reason := evidenceFailure(report.Evidence); reason != "" {
			return a.fail(ExitError, "checked in, but evidence upload failed: %s", reason)
		}
		return ExitOK
	}

	handled, err := a.AsService(ServiceName, r.loop)
	if !handled {
		err = r.loop(ctx)
	}
	if err != nil {
		return a.fail(ExitError, "%v", err)
	}
	return ExitOK
}

// dryRun collects and prints. It builds no client, reads no credential and
// writes nothing.
func (a *App) dryRun(ctx context.Context, common commonFlags, cfg Config, evidence bool) int {
	agentID := "(not enrolled)"
	enrolled := false
	if st, err := state.Load(common.dataDir); err == nil {
		agentID, enrolled = st.AgentID, true
	}
	c := a.collect(ctx, common.kind, cfg)
	report := Report{
		DryRun:          true,
		AgentVersion:    version.Agent,
		CheckSetVersion: version.CheckSet,
		Elevated:        a.Host.Elevated(),
		Enrolled:        enrolled,
		Device:          c.device,
		Results:         c.results,
		Checkin:         portal.NewCheckinRequest(agentID, version.Agent, c.device, c.results, cfg.ReportFindings),
	}
	if evidence {
		report.Evidence, report.EvidenceRequests = a.evidencePreview(agentID, c)
	}
	if err := a.printReport(common.output, report); err != nil {
		return a.fail(ExitError, "%v", err)
	}
	return ExitOK
}

// runner holds the state of an enrolled agent across check-in cycles.
type runner struct {
	app    *App
	common commonFlags
	cfg    Config
	state  *state.State
	client *portal.Client
	// evidence turns on posture extract uploads after each check-in;
	// forceEvidence uploads every extract regardless of what is on record.
	evidence      bool
	forceEvidence bool
}

// cycle collects once and checks in once.
func (r *runner) cycle(ctx context.Context) (Report, error) {
	a := r.app
	c := a.collect(ctx, r.common.kind, r.cfg)
	request := portal.NewCheckinRequest(r.state.AgentID, version.Agent, c.device, c.results, r.cfg.ReportFindings)
	report := Report{
		AgentVersion:    version.Agent,
		CheckSetVersion: version.CheckSet,
		Elevated:        a.Host.Elevated(),
		Enrolled:        true,
		Device:          c.device,
		Results:         c.results,
		Checkin:         request,
	}
	response, err := r.client.Checkin(ctx, r.state.AgentSecret, request)
	if err != nil {
		return report, err
	}
	report.Response = &response
	a.log.Info("checked in",
		"facts", len(request.Facts), "acceptedFacts", response.AcceptedFacts,
		"acceptedFindings", response.AcceptedFindings, "role", response.Role)
	if response.AcceptedFacts < len(request.Facts) {
		a.log.Warn("the portal accepted fewer facts than were sent",
			"sent", len(request.Facts), "accepted", response.AcceptedFacts)
	}
	r.remember(response)
	if r.evidence {
		report.Evidence = r.uploadEvidence(ctx, c)
	}
	return report, nil
}

// remember stores what the portal said about this agent's schedule and role.
// A failure to save is logged, not fatal: the values are re-sent every cycle.
func (r *runner) remember(response portal.CheckinResponse) {
	interval := int(clampInterval(response.CheckInIntervalSeconds).Seconds())
	if interval == r.state.CheckInIntervalSeconds && (response.Role == "" || response.Role == r.state.Role) {
		return
	}
	r.state.CheckInIntervalSeconds = interval
	if response.Role != "" {
		r.state.Role = response.Role
	}
	if err := state.Save(r.common.dataDir, r.state); err != nil {
		r.app.log.Warn("could not save the updated schedule", "error", err.Error())
	}
}

// loop checks in until ctx is cancelled.
func (r *runner) loop(ctx context.Context) error {
	a := r.app
	a.log.Info("agent started", "version", version.Agent, "checkSet", version.CheckSet,
		"agentId", r.state.AgentID, "elevated", a.Host.Elevated())
	failures := 0
	for {
		interval := clampInterval(r.state.CheckInIntervalSeconds)
		wait := withJitter(interval)
		if _, err := r.cycle(ctx); err != nil {
			if ctx.Err() != nil {
				break
			}
			failures++
			unauthorized := portal.IsUnauthorized(err)
			wait = retryDelay(failures, interval, unauthorized)
			if unauthorized {
				a.log.Error("the portal rejected this agent's credential; it may have been revoked",
					"error", err.Error(), "retryIn", wait.String())
			} else {
				a.log.Warn("check-in failed", "error", err.Error(), "failures", failures, "retryIn", wait.String())
			}
		} else {
			failures = 0
		}
		if !a.Sleep(ctx, wait) {
			break
		}
	}
	a.log.Info("agent stopped")
	return nil
}

// describeMismatch says what to make of a check-set version the portal
// expects and the agent does not have. Which side is behind decides which
// side to update.
func describeMismatch(portalVersion string) string {
	if order, err := version.Compare(version.CheckSet, portalVersion); err == nil && order > 0 {
		return fmt.Sprintf("this agent carries check set %s, newer than the %s the portal expects; checks the portal does not know yet stay manual there until the portal is updated", version.CheckSet, portalVersion)
	}
	return fmt.Sprintf("the portal expects check set %s and this agent carries %s; update the agent", portalVersion, version.CheckSet)
}
