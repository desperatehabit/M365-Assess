package app

import (
	"context"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/checks"
	"github.com/desperatehabit/M365-Assess/agent/internal/portal"
	"github.com/desperatehabit/M365-Assess/agent/internal/state"
	"github.com/desperatehabit/M365-Assess/agent/internal/version"
)

// How old an uploaded extract may get before the agent uploads it again. The
// default sits well inside the portal's 90-day evidence freshness window.
const (
	defaultEvidenceRefreshDays = 30
	minEvidenceRefreshDays     = 1
	maxEvidenceRefreshDays     = 365
)

// What happened to one check's posture extract.
const (
	evidenceUploaded    = "uploaded"
	evidenceCurrent     = "current"
	evidenceSkipped     = "skipped"
	evidenceFailed      = "failed"
	evidenceWouldUpload = "would-upload"
)

// EvidenceOutcome is one line of the evidence part of a report.
type EvidenceOutcome struct {
	CheckID    string `json:"checkId"`
	Action     string `json:"action"`
	Filename   string `json:"filename,omitempty"`
	SHA256     string `json:"sha256,omitempty"`
	ArtifactID string `json:"artifactId,omitempty"`
	Reason     string `json:"reason,omitempty"`
}

func evidenceRefresh(cfg Config) time.Duration {
	days := cfg.EvidenceRefreshDays
	if days == 0 {
		days = defaultEvidenceRefreshDays
	}
	return time.Duration(days) * 24 * time.Hour
}

// evidenceDue reports whether a check's extract should be uploaded: there is
// no upload on record, the status has changed since the last one, or the last
// one has reached the refresh age. An unchanged check is not uploaded again
// each cycle, because every upload is kept in the Evidence Locker for years.
func evidenceDue(rec state.EvidenceRecord, known bool, status checks.Status, now time.Time, refresh time.Duration) bool {
	if !known || rec.Status != string(status) {
		return true
	}
	return !now.Before(rec.UploadedAt.Add(refresh))
}

func (a *App) extractAgent() portal.ExtractAgent {
	return portal.ExtractAgent{Version: version.Agent, CheckSet: version.CheckSet, Elevated: a.Host.Elevated()}
}

// evidenceSkipReason says why a result has no extract. A check that could not
// be read attests to nothing.
const evidenceSkipReason = "the check could not be read, so there is nothing to attest"

// evidencePreview builds the uploads a dry run would make: one per check that
// produced an answer. Nothing is sent.
func (a *App) evidencePreview(agentID string, c collection) ([]EvidenceOutcome, []portal.EvidenceRequest) {
	var (
		outcomes []EvidenceOutcome
		requests []portal.EvidenceRequest
	)
	for _, res := range c.results {
		out := EvidenceOutcome{CheckID: res.CheckID}
		if res.Status == checks.StatusUnknown {
			out.Action, out.Reason = evidenceSkipped, evidenceSkipReason
			outcomes = append(outcomes, out)
			continue
		}
		req, err := portal.NewEvidenceRequest(agentID, c.device, res, a.extractAgent())
		if err != nil {
			out.Action, out.Reason = evidenceFailed, err.Error()
			outcomes = append(outcomes, out)
			continue
		}
		out.Action, out.Filename, out.SHA256 = evidenceWouldUpload, req.Filename, req.ExpectedSha256
		outcomes = append(outcomes, out)
		requests = append(requests, req)
	}
	return outcomes, requests
}

// uploadEvidence uploads the posture extracts that are due and records each
// success in the state file. A failure never fails the check-in that came
// before it: it is reported, the remaining uploads are left for the next
// cycle, and nothing is recorded, so the extract is tried again then.
func (r *runner) uploadEvidence(ctx context.Context, c collection) []EvidenceOutcome {
	a := r.app
	now := a.Host.Now().UTC()
	refresh := evidenceRefresh(r.cfg)
	var (
		outcomes []EvidenceOutcome
		saved    bool
		failure  string
		counts   = map[string]int{}
	)
	for _, res := range c.results {
		out := EvidenceOutcome{CheckID: res.CheckID}
		rec, known := r.state.Evidence[res.CheckID]
		switch {
		case res.Status == checks.StatusUnknown:
			out.Action, out.Reason = evidenceSkipped, evidenceSkipReason
		case !r.forceEvidence && !evidenceDue(rec, known, res.Status, now, refresh):
			out.Action, out.SHA256, out.ArtifactID = evidenceCurrent, rec.SHA256, rec.ArtifactID
			out.Reason = "status unchanged since the upload of " + rec.UploadedAt.UTC().Format("2006-01-02")
		case failure != "":
			out.Action, out.Reason = evidenceFailed, "not attempted after an earlier upload failed this cycle"
		default:
			req, err := portal.NewEvidenceRequest(r.state.AgentID, c.device, res, a.extractAgent())
			var resp portal.EvidenceResponse
			if err == nil {
				resp, err = r.client.UploadEvidence(ctx, r.state.AgentSecret, req)
			}
			if err != nil {
				failure = err.Error()
				out.Action, out.Reason = evidenceFailed, failure
				break
			}
			out.Action, out.Filename, out.SHA256, out.ArtifactID = evidenceUploaded, req.Filename, req.ExpectedSha256, resp.ArtifactID
			if r.state.Evidence == nil {
				r.state.Evidence = map[string]state.EvidenceRecord{}
			}
			r.state.Evidence[res.CheckID] = state.EvidenceRecord{
				Status: string(res.Status), SHA256: req.ExpectedSha256, ArtifactID: resp.ArtifactID, UploadedAt: now,
			}
			saved = true
		}
		counts[out.Action]++
		outcomes = append(outcomes, out)
	}

	if saved {
		if err := state.Save(r.common.dataDir, r.state); err != nil {
			// The uploads happened; only the record of them is lost, so the
			// same extracts are uploaded again next cycle.
			a.log.Warn("could not record the evidence uploads", "error", err.Error())
		}
	}
	if counts[evidenceUploaded] > 0 || failure != "" {
		a.log.Info("evidence", "uploaded", counts[evidenceUploaded], "current", counts[evidenceCurrent],
			"skipped", counts[evidenceSkipped], "failed", counts[evidenceFailed])
	}
	if failure != "" {
		a.log.Warn("evidence upload failed; it will be tried again next cycle", "error", failure)
	}
	return outcomes
}

// evidenceFailure returns the reason of the first failed upload, or "".
func evidenceFailure(outcomes []EvidenceOutcome) string {
	for _, o := range outcomes {
		if o.Action == evidenceFailed {
			return o.Reason
		}
	}
	return ""
}
