// Package checks holds the agent's compiled-in check set.
//
// A check reads the machine only through probe.Host and returns an Outcome.
// The set is fixed at build time: the portal cannot add, change or select
// checks. Check IDs are the manual-controls.json IDs the portal upgrades from
// manual to automated when a fact arrives.
package checks

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// Status is a fact status in the portal wire protocol.
type Status string

const (
	StatusPass    Status = "pass"
	StatusFail    Status = "fail"
	StatusWarning Status = "warning"
	StatusReview  Status = "review"
	StatusUnknown Status = "unknown"
)

// rank orders statuses the way the portal's rollup does: a failure outranks a
// warning, which outranks anything that needs a person to look.
func (s Status) rank() int {
	switch s {
	case StatusFail:
		return 4
	case StatusWarning:
		return 3
	case StatusUnknown:
		return 2
	case StatusReview:
		return 1
	default:
		return 0
	}
}

// worst returns the highest-ranked status.
func worst(statuses ...Status) Status {
	out := StatusPass
	for _, s := range statuses {
		if s.rank() > out.rank() {
			out = s
		}
	}
	return out
}

// Device kinds, as the portal names them.
const (
	KindWorkstation = "workstation"
	KindServer      = "server"
)

// Privilege levels a check needs.
const (
	// PrivilegeNone: the check reads everything it needs as an ordinary user.
	PrivilegeNone = "unprivileged"
	// PrivilegePartial: the check runs unprivileged on common configurations
	// and reads more, or reads it authoritatively, when elevated.
	PrivilegePartial = "elevated-preferred"
	// PrivilegeRequired: the check reports unknown unless elevated.
	PrivilegeRequired = "elevated"
)

// Options carries operator configuration into checks.
type Options struct {
	// AllowedLocalAdmins are account names (DOMAIN\name or bare name) or SIDs
	// the operator expects in the local Administrators group.
	AllowedLocalAdmins []string
}

// Outcome is what a check concluded.
type Outcome struct {
	Status       Status
	Summary      string
	CurrentValue string
	Raw          map[string]any
	// NeedsElevation is set when the status is unknown only because the agent
	// lacked the privilege to read the setting.
	NeedsElevation bool
}

// Check is one entry in the check set.
type Check struct {
	ID       string
	FactKind string
	Setting  string
	Severity string
	OS       string
	Kind     string
	// Privilege is one of the Privilege constants.
	Privilege string
	// Measures and NotAssessed document, in the binary and in `checks`
	// output, exactly what a pass does and does not establish.
	Measures         string
	NotAssessed      string
	RecommendedValue string
	Run              func(ctx context.Context, h probe.Host, opt Options) Outcome
}

// Result is a completed check, ready to become a fact.
type Result struct {
	CheckID          string         `json:"checkId"`
	FactKind         string         `json:"factKind"`
	Setting          string         `json:"setting"`
	Severity         string         `json:"severity"`
	Status           Status         `json:"status"`
	Summary          string         `json:"summary"`
	CurrentValue     string         `json:"currentValue"`
	RecommendedValue string         `json:"recommendedValue"`
	ObservedAt       time.Time      `json:"observedAt"`
	NeedsElevation   bool           `json:"needsElevation"`
	DurationMs       int64          `json:"durationMs"`
	Raw              map[string]any `json:"raw"`
}

// All returns the whole check set in a stable order.
func All() []Check {
	out := make([]Check, 0, len(windowsChecks)+len(linuxChecks)+len(macChecks))
	out = append(out, windowsChecks...)
	out = append(out, linuxChecks...)
	out = append(out, macChecks...)
	return out
}

// For returns the checks that apply to an operating system and device kind.
func For(hostOS, kind string) []Check {
	var out []Check
	for _, c := range All() {
		if c.OS == hostOS && c.Kind == kind {
			out = append(out, c)
		}
	}
	return out
}

// Find returns the check with an ID.
func Find(id string) (Check, bool) {
	for _, c := range All() {
		if c.ID == id {
			return c, true
		}
	}
	return Check{}, false
}

// checkTimeout bounds one check, whatever its probes do.
const checkTimeout = 4 * time.Minute

// RunAll runs the checks in order. A check that panics or overruns is reported
// as unknown; it never stops the others.
func RunAll(ctx context.Context, h probe.Host, list []Check, opt Options) []Result {
	results := make([]Result, 0, len(list))
	for _, c := range list {
		results = append(results, runOne(ctx, h, c, opt))
	}
	return results
}

func runOne(ctx context.Context, h probe.Host, c Check, opt Options) (res Result) {
	started := time.Now()
	res = Result{
		CheckID:          c.ID,
		FactKind:         c.FactKind,
		Setting:          c.Setting,
		Severity:         c.Severity,
		RecommendedValue: c.RecommendedValue,
		ObservedAt:       h.Now().UTC(),
	}
	defer func() {
		if r := recover(); r != nil {
			res.Status = StatusUnknown
			res.Summary = fmt.Sprintf("%s: check failed unexpectedly", c.ID)
			res.CurrentValue = "Not determined"
			res.Raw = map[string]any{"error": fmt.Sprint(r)}
		}
		if res.Raw == nil {
			res.Raw = map[string]any{}
		}
		res.DurationMs = time.Since(started).Milliseconds()
	}()

	ctx, cancel := context.WithTimeout(ctx, checkTimeout)
	defer cancel()

	out := c.Run(ctx, h, opt)
	res.Status = out.Status
	res.Summary = out.Summary
	res.CurrentValue = out.CurrentValue
	res.Raw = out.Raw
	res.NeedsElevation = out.NeedsElevation
	if res.Status == "" {
		res.Status = StatusUnknown
	}
	if res.CurrentValue == "" {
		res.CurrentValue = res.Summary
	}
	return res
}

// unknown builds an Outcome for a setting that could not be read.
func unknown(summary string, raw map[string]any) Outcome {
	return Outcome{Status: StatusUnknown, Summary: summary, CurrentValue: "Not determined", Raw: raw}
}

// needsElevation builds an Outcome for a setting only a privileged agent can
// read.
func needsElevation(what string) Outcome {
	return Outcome{
		Status:         StatusUnknown,
		Summary:        what + " can only be read by an elevated agent (root, SYSTEM or an administrator)",
		CurrentValue:   "Not determined (agent not elevated)",
		NeedsElevation: true,
		Raw:            map[string]any{"needsElevation": true},
	}
}

// joinNonEmpty joins the non-empty parts with a separator.
func joinNonEmpty(sep string, parts ...string) string {
	var kept []string
	for _, p := range parts {
		if strings.TrimSpace(p) != "" {
			kept = append(kept, p)
		}
	}
	return strings.Join(kept, sep)
}

func plural(n int, one, many string) string {
	if n == 1 {
		return fmt.Sprintf("%d %s", n, one)
	}
	return fmt.Sprintf("%d %s", n, many)
}
