// Package portal speaks the Portal Agent API: POST /v1/agent/enrol,
// POST /v1/agent/checkin, POST /v1/agent/evidence and GET /v1/agent-releases.
// The JSON field names here are the wire protocol agreed with the portal
// (portal/contracts/src/fleet-devices.ts); portal_test.go pins them.
package portal

import (
	"unicode/utf16"

	"github.com/desperatehabit/M365-Assess/agent/internal/checks"
)

// Paths of the agent endpoints.
const (
	EnrolPath    = "/v1/agent/enrol"
	CheckinPath  = "/v1/agent/checkin"
	EvidencePath = "/v1/agent/evidence"
	ReleasesPath = "/v1/agent-releases"
	// TokenHeader carries the per-device secret on every call after enrolment.
	TokenHeader = "X-Agent-Token"
)

// Field length limits the portal enforces. A string over its limit makes the
// portal reject the whole request, so the agent shortens before sending.
const (
	maxHostname     = 255
	maxSerial       = 200
	maxMACAddress   = 64
	maxOSField      = 200
	maxAgentVersion = 64
	maxIPAddress    = 100
	maxCheckID      = 64
	maxFactValue    = 500
)

// EnrolRequest is the body of POST /v1/agent/enrol.
type EnrolRequest struct {
	EnrolmentToken string `json:"enrolmentToken"`
	Hostname       string `json:"hostname"`
	Serial         string `json:"serial,omitempty"`
	MACAddress     string `json:"macAddress,omitempty"`
	Kind           string `json:"kind"`
	Platform       string `json:"platform"`
	OSName         string `json:"osName,omitempty"`
	OSVersion      string `json:"osVersion,omitempty"`
	AgentVersion   string `json:"agentVersion"`
}

// EnrolResponse is the 201 body of POST /v1/agent/enrol.
type EnrolResponse struct {
	AgentID                string `json:"agentId"`
	DeviceID               string `json:"deviceId"`
	TenantID               string `json:"tenantId"`
	AgentSecret            string `json:"agentSecret"`
	Role                   string `json:"role"`
	CheckInIntervalSeconds int    `json:"checkInIntervalSeconds"`
	CheckSetVersion        string `json:"checkSetVersion"`
}

// Fact is one posture fact in a check-in.
type Fact struct {
	FactKind         string         `json:"factKind"`
	CheckID          string         `json:"checkId"`
	Status           string         `json:"status"`
	Summary          string         `json:"summary"`
	CurrentValue     string         `json:"currentValue"`
	RecommendedValue string         `json:"recommendedValue"`
	ObservedAt       string         `json:"observedAt"`
	Raw              map[string]any `json:"raw"`
}

// Finding is one control finding in a check-in.
type Finding struct {
	CheckID          string         `json:"checkId"`
	Status           string         `json:"status"`
	Setting          string         `json:"setting"`
	CurrentValue     string         `json:"currentValue"`
	RecommendedValue string         `json:"recommendedValue"`
	Severity         string         `json:"severity"`
	Evidence         map[string]any `json:"evidence"`
}

// RemoteControlLink holds non-secret local MeshCentral / RustDesk identifiers
// discovered on the host so the portal can auto-link the device for remote
// control without manual copy-paste.
type RemoteControlLink struct {
	MeshNodeID  string `json:"meshNodeId,omitempty"`
	MeshGroupID string `json:"meshGroupId,omitempty"`
	RustDeskID  string `json:"rustdeskId,omitempty"`
}

// CheckinRequest is the body of POST /v1/agent/checkin.
type CheckinRequest struct {
	AgentID       string             `json:"agentId"`
	AgentVersion  string             `json:"agentVersion"`
	Hostname      string             `json:"hostname,omitempty"`
	OSName        string             `json:"osName,omitempty"`
	OSVersion     string             `json:"osVersion,omitempty"`
	IPAddress     string             `json:"ipAddress,omitempty"`
	RemoteControl *RemoteControlLink `json:"remoteControl,omitempty"`
	Facts         []Fact             `json:"facts"`
	Findings      []Finding          `json:"findings,omitempty"`
}

// CheckinResponse is the 200 body of POST /v1/agent/checkin.
type CheckinResponse struct {
	AgentID                string `json:"agentId"`
	DeviceID               string `json:"deviceId"`
	TenantID               string `json:"tenantId"`
	Role                   string `json:"role"`
	CheckInIntervalSeconds int    `json:"checkInIntervalSeconds"`
	AcceptedFacts          int    `json:"acceptedFacts"`
	AcceptedFindings       int    `json:"acceptedFindings"`
	ServerTime             string `json:"serverTime"`
}

// Device is the identity the agent reports about its host.
type Device struct {
	Hostname      string             `json:"hostname"`
	Kind          string             `json:"kind"`
	Platform      string             `json:"platform"`
	OSName        string             `json:"osName"`
	OSVersion     string             `json:"osVersion"`
	Serial        string             `json:"serial,omitempty"`
	MACAddress    string             `json:"macAddress,omitempty"`
	IPAddress     string             `json:"ipAddress,omitempty"`
	RemoteControl *RemoteControlLink `json:"remoteControl,omitempty"`
}

// clamp shortens s to at most max UTF-16 code units, which is how the portal
// measures length, without splitting a character.
func clamp(s string, max int) string {
	runeUnits := func(r rune) int {
		if n := utf16.RuneLen(r); n > 0 {
			return n
		}
		return 1
	}
	total := 0
	for _, r := range s {
		total += runeUnits(r)
	}
	if total <= max {
		return s
	}
	const ellipsis = "..."
	units := 0
	for i, r := range s {
		n := runeUnits(r)
		if units+n > max-len(ellipsis) {
			return s[:i] + ellipsis
		}
		units += n
	}
	return s
}

// NewEnrolRequest builds the enrolment body for a device.
func NewEnrolRequest(token string, d Device, agentVersion string) EnrolRequest {
	return EnrolRequest{
		EnrolmentToken: token,
		Hostname:       clamp(d.Hostname, maxHostname),
		Serial:         clamp(d.Serial, maxSerial),
		MACAddress:     clamp(d.MACAddress, maxMACAddress),
		Kind:           d.Kind,
		Platform:       d.Platform,
		OSName:         clamp(d.OSName, maxOSField),
		OSVersion:      clamp(d.OSVersion, maxOSField),
		AgentVersion:   clamp(agentVersion, maxAgentVersion),
	}
}

// findingStatus maps a fact status to the finding vocabulary, which has no
// "unknown".
func findingStatus(s checks.Status) string {
	switch s {
	case checks.StatusPass:
		return "Pass"
	case checks.StatusFail:
		return "Fail"
	case checks.StatusWarning:
		return "Warning"
	default:
		return "Review"
	}
}

// NewCheckinRequest builds the check-in body from check results. Each result
// becomes one fact. Findings repeat the same results in the finding shape and
// are included only when withFindings is set: the portal stores a finding as a
// second fact for the same check, so sending both doubles every count.
func NewCheckinRequest(agentID, agentVersion string, d Device, results []checks.Result, withFindings bool) CheckinRequest {
	req := CheckinRequest{
		AgentID:       agentID,
		AgentVersion:  clamp(agentVersion, maxAgentVersion),
		Hostname:      clamp(d.Hostname, maxHostname),
		OSName:        clamp(d.OSName, maxOSField),
		OSVersion:     clamp(d.OSVersion, maxOSField),
		IPAddress:     clamp(d.IPAddress, maxIPAddress),
		RemoteControl: d.RemoteControl,
		Facts:         make([]Fact, 0, len(results)),
	}
	for _, r := range results {
		raw := r.Raw
		if raw == nil {
			raw = map[string]any{}
		}
		req.Facts = append(req.Facts, Fact{
			FactKind:         r.FactKind,
			CheckID:          clamp(r.CheckID, maxCheckID),
			Status:           string(r.Status),
			Summary:          clamp(r.Summary, maxFactValue),
			CurrentValue:     clamp(r.CurrentValue, maxFactValue),
			RecommendedValue: clamp(r.RecommendedValue, maxFactValue),
			ObservedAt:       r.ObservedAt.UTC().Format("2006-01-02T15:04:05.000Z"),
			Raw:              raw,
		})
		if withFindings {
			req.Findings = append(req.Findings, Finding{
				CheckID:          clamp(r.CheckID, maxCheckID),
				Status:           findingStatus(r.Status),
				Setting:          clamp(r.Setting, maxFactValue),
				CurrentValue:     clamp(r.CurrentValue, maxFactValue),
				RecommendedValue: clamp(r.RecommendedValue, maxFactValue),
				Severity:         r.Severity,
				Evidence:         raw,
			})
		}
	}
	return req
}
