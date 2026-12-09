// Package version holds the agent and check-set versions.
//
// These are independent of the M365-Assess PowerShell module version. The
// agent version changes when the binary changes; the check-set version changes
// when what a check measures, or how it grades, changes.
package version

const (
	// Agent is reported to the portal as agentVersion.
	Agent = "0.1.0"
	// CheckSet identifies the compiled-in check set. The portal returns the
	// version it expects at enrolment; a mismatch is logged, never acted on.
	CheckSet = "1.0.0"
)
