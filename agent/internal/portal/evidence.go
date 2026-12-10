package portal

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/checks"
)

// Limits the portal enforces on an evidence upload. It rejects a field over
// its limit rather than shortening it, so the agent shortens before sending.
const (
	maxEvidenceFilename    = 255
	maxEvidenceTitle       = 250
	maxEvidenceDescription = 1000
	// MaxEvidenceBytes is the portal's limit on one artifact.
	MaxEvidenceBytes = 10 << 20
)

// ExtractSchema identifies the posture extract document format.
const ExtractSchema = "m365-assess-agent/posture-extract/v1"

// EvidenceRequest is the body of POST /v1/agent/evidence.
type EvidenceRequest struct {
	AgentID        string   `json:"agentId"`
	Filename       string   `json:"filename"`
	Title          string   `json:"title"`
	Description    string   `json:"description"`
	MediaType      string   `json:"mediaType"`
	ContentText    string   `json:"contentText"`
	ExpectedSha256 string   `json:"expectedSha256"`
	CheckIDs       []string `json:"checkIds"`
}

// EvidenceResponse is the 201 body of POST /v1/agent/evidence.
type EvidenceResponse struct {
	UploadID   string   `json:"uploadId"`
	ArtifactID string   `json:"artifactId"`
	TenantID   string   `json:"tenantId"`
	DeviceID   string   `json:"deviceId"`
	Filename   string   `json:"filename"`
	Sha256     string   `json:"sha256"`
	SizeBytes  int      `json:"sizeBytes"`
	CheckIDs   []string `json:"checkIds"`
	UploadedAt string   `json:"uploadedAt"`
}

// PostureExtract is the document uploaded as evidence for one check. Every
// field is copied from the check result, the check's own description or the
// device identity already sent at check-in. Building it reads nothing from
// the machine, so an extract cannot carry anything a check-in does not.
type PostureExtract struct {
	Schema           string         `json:"schema"`
	CheckID          string         `json:"checkId"`
	Setting          string         `json:"setting"`
	Status           string         `json:"status"`
	Summary          string         `json:"summary"`
	CurrentValue     string         `json:"currentValue"`
	RecommendedValue string         `json:"recommendedValue"`
	Measures         string         `json:"measures"`
	NotAssessed      string         `json:"notAssessed"`
	ObservedAt       string         `json:"observedAt"`
	Device           ExtractDevice  `json:"device"`
	Agent            ExtractAgent   `json:"agent"`
	Evidence         map[string]any `json:"evidence"`
}

// ExtractDevice identifies the machine an extract was read from.
type ExtractDevice struct {
	Hostname  string `json:"hostname"`
	Kind      string `json:"kind"`
	Platform  string `json:"platform"`
	OSName    string `json:"osName"`
	OSVersion string `json:"osVersion"`
	Serial    string `json:"serial,omitempty"`
}

// ExtractAgent identifies the agent that read it.
type ExtractAgent struct {
	Version  string `json:"version"`
	CheckSet string `json:"checkSet"`
	Elevated bool   `json:"elevated"`
}

// NewEvidenceRequest builds the evidence upload for one check result: the
// posture extract as indented JSON text, with its SHA-256 computed here so
// the portal can refuse a body that arrives altered.
func NewEvidenceRequest(agentID string, d Device, r checks.Result, agent ExtractAgent) (EvidenceRequest, error) {
	raw := r.Raw
	if raw == nil {
		raw = map[string]any{}
	}
	extract := PostureExtract{
		Schema:           ExtractSchema,
		CheckID:          r.CheckID,
		Setting:          r.Setting,
		Status:           string(r.Status),
		Summary:          r.Summary,
		CurrentValue:     r.CurrentValue,
		RecommendedValue: r.RecommendedValue,
		ObservedAt:       r.ObservedAt.UTC().Format("2006-01-02T15:04:05.000Z"),
		Device: ExtractDevice{
			Hostname: d.Hostname, Kind: d.Kind, Platform: d.Platform,
			OSName: d.OSName, OSVersion: d.OSVersion, Serial: d.Serial,
		},
		Agent:    agent,
		Evidence: raw,
	}
	if c, ok := checks.Find(r.CheckID); ok {
		extract.Measures, extract.NotAssessed = c.Measures, c.NotAssessed
	}

	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetIndent("", "  ")
	enc.SetEscapeHTML(false)
	if err := enc.Encode(extract); err != nil {
		return EvidenceRequest{}, fmt.Errorf("portal: encoding the posture extract for %s: %w", r.CheckID, err)
	}
	if buf.Len() > MaxEvidenceBytes {
		return EvidenceRequest{}, fmt.Errorf("portal: the posture extract for %s is %d bytes, over the portal's %d-byte limit", r.CheckID, buf.Len(), MaxEvidenceBytes)
	}
	sum := sha256.Sum256(buf.Bytes())

	description := fmt.Sprintf("Read-only posture extract for %s collected by m365-assess-agent %s (check set %s) on %s. Measures: %s Not assessed: %s",
		r.CheckID, agent.Version, agent.CheckSet, d.Hostname, extract.Measures, extract.NotAssessed)
	return EvidenceRequest{
		AgentID:        agentID,
		Filename:       clamp(strings.ToLower(r.CheckID)+"-posture.json", maxEvidenceFilename),
		Title:          clamp(fmt.Sprintf("%s (%s)", r.Setting, d.Hostname), maxEvidenceTitle),
		Description:    clamp(description, maxEvidenceDescription),
		MediaType:      "application/json",
		ContentText:    buf.String(),
		ExpectedSha256: hex.EncodeToString(sum[:]),
		CheckIDs:       []string{r.CheckID},
	}, nil
}
