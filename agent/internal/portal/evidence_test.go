package portal

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/checks"
)

// All values here are invented; none identifies a real device or tenant.

var testAgent = ExtractAgent{Version: "0.2.0", CheckSet: "1.1.0", Elevated: true}

func evidenceRequest(t *testing.T, r checks.Result) EvidenceRequest {
	t.Helper()
	req, err := NewEvidenceRequest("agent-uuid", testDevice, r, testAgent)
	if err != nil {
		t.Fatal(err)
	}
	return req
}

// TestEvidenceWireFieldNames pins the evidence upload to the portal's
// AgentEvidenceUploadRequest and AgentEvidenceUploadResponse.
func TestEvidenceWireFieldNames(t *testing.T) {
	req := evidenceRequest(t, testResult)
	if got, want := keys(t, req), "agentId,checkIds,contentText,description,expectedSha256,filename,mediaType,title"; got != want {
		t.Errorf("evidence request keys = %s\nwant %s", got, want)
	}
	if req.AgentID != "agent-uuid" || req.Filename != "win-disk-001-posture.json" || req.MediaType != "application/json" {
		t.Errorf("request = %+v", req)
	}
	if req.Title != "Windows Endpoint Full-Disk Encryption (BitLocker) (WKSTN-01.contoso.example)" {
		t.Errorf("title = %q", req.Title)
	}
	if len(req.CheckIDs) != 1 || req.CheckIDs[0] != "WIN-DISK-001" {
		t.Errorf("checkIds = %v", req.CheckIDs)
	}

	var resp EvidenceResponse
	const respJSON = `{"uploadId":"agev_1","artifactId":"ev_1","tenantId":"t","deviceId":"d","filename":"win-disk-001-posture.json","sha256":"ab","sizeBytes":24,"checkIds":["WIN-DISK-001"],"uploadedAt":"2026-12-09T20:00:00.000Z"}`
	if err := json.Unmarshal([]byte(respJSON), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.UploadID != "agev_1" || resp.ArtifactID != "ev_1" || resp.TenantID != "t" || resp.DeviceID != "d" || resp.Sha256 != "ab" ||
		resp.SizeBytes != 24 || len(resp.CheckIDs) != 1 || resp.UploadedAt != "2026-12-09T20:00:00.000Z" {
		t.Errorf("evidence response = %+v", resp)
	}
}

func TestEvidenceDigestIsOfTheExactBytesSent(t *testing.T) {
	req := evidenceRequest(t, testResult)
	sum := sha256.Sum256([]byte(req.ContentText))
	if req.ExpectedSha256 != hex.EncodeToString(sum[:]) {
		t.Errorf("expectedSha256 = %s, the content hashes to %x", req.ExpectedSha256, sum)
	}
	// The portal hashes the text after decoding the request JSON. That must
	// give the same bytes, including for text that JSON escapes on the way.
	awkward := testResult
	awkward.Summary = "Tom & Jerry <admins> \"quoted\"   café \U0001F512"
	req = evidenceRequest(t, awkward)
	wire, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	var received struct {
		ContentText    string `json:"contentText"`
		ExpectedSha256 string `json:"expectedSha256"`
	}
	if err := json.Unmarshal(wire, &received); err != nil {
		t.Fatal(err)
	}
	sum = sha256.Sum256([]byte(received.ContentText))
	if received.ExpectedSha256 != hex.EncodeToString(sum[:]) {
		t.Error("the digest does not survive the request's JSON encoding")
	}
}

func TestPostureExtractContent(t *testing.T) {
	req := evidenceRequest(t, testResult)
	var extract PostureExtract
	if err := json.Unmarshal([]byte(req.ContentText), &extract); err != nil {
		t.Fatalf("the extract is not JSON: %v\n%s", err, req.ContentText)
	}
	if extract.Schema != ExtractSchema || extract.CheckID != "WIN-DISK-001" || extract.Status != "pass" ||
		extract.ObservedAt != "2026-12-09T18:00:00.000Z" || extract.CurrentValue != testResult.CurrentValue {
		t.Errorf("extract = %+v", extract)
	}
	if extract.Evidence["volume"] != "C:" {
		t.Errorf("evidence = %v", extract.Evidence)
	}
	// What a pass does and does not establish travels with the evidence.
	if !strings.Contains(extract.Measures, "BitLocker protection status") || !strings.Contains(extract.NotAssessed, "Recovery-key escrow") {
		t.Errorf("measures %q, notAssessed %q", extract.Measures, extract.NotAssessed)
	}
	if extract.Agent != testAgent {
		t.Errorf("agent = %+v", extract.Agent)
	}
	want := ExtractDevice{Hostname: testDevice.Hostname, Kind: "workstation", Platform: "windows", OSName: "Windows 11 Pro", OSVersion: "10.0.26100", Serial: "SN-12345678"}
	if extract.Device != want {
		t.Errorf("device = %+v", extract.Device)
	}
	// The network identity is not evidence of posture and stays out.
	for _, absent := range []string{testDevice.MACAddress, testDevice.IPAddress, "agent-uuid"} {
		if strings.Contains(req.ContentText, absent) {
			t.Errorf("the extract contains %q", absent)
		}
	}
	if !strings.HasSuffix(req.ContentText, "}\n") || !strings.Contains(req.ContentText, "\n  \"checkId\"") {
		t.Error("the extract is not indented JSON ending in a newline")
	}
}

func TestEvidenceRequestRespectsThePortalLimits(t *testing.T) {
	long := testResult
	long.Setting = strings.Repeat("S", 400)
	device := testDevice
	device.Hostname = strings.Repeat("h", 255)
	req, err := NewEvidenceRequest("agent-uuid", device, long, testAgent)
	if err != nil {
		t.Fatal(err)
	}
	if len(req.Title) > maxEvidenceTitle || len(req.Description) > maxEvidenceDescription || len(req.Filename) > maxEvidenceFilename {
		t.Errorf("title %d, description %d, filename %d characters", len(req.Title), len(req.Description), len(req.Filename))
	}
	if req.Title == "" || req.Description == "" || req.ContentText == "" {
		t.Error("a required field is empty")
	}

	t.Run("a result with no raw evidence still uploads an object", func(t *testing.T) {
		bare := testResult
		bare.Raw = nil
		if req := evidenceRequest(t, bare); !strings.Contains(req.ContentText, `"evidence": {}`) {
			t.Errorf("content = %s", req.ContentText)
		}
	})
	t.Run("an extract over the portal limit is refused before sending", func(t *testing.T) {
		huge := testResult
		huge.Raw = map[string]any{"blob": strings.Repeat("x", MaxEvidenceBytes)}
		if _, err := NewEvidenceRequest("agent-uuid", testDevice, huge, testAgent); err == nil {
			t.Error("no error")
		}
	})
}

func TestUploadEvidence(t *testing.T) {
	req := evidenceRequest(t, testResult)
	accepted := func(sha string) func(w http.ResponseWriter, r *http.Request) {
		return func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			io.WriteString(w, `{"uploadId":"agev_1","artifactId":"ev_1","tenantId":"tenant-1","deviceId":"device-1","filename":"win-disk-001-posture.json","sha256":"`+sha+`","sizeBytes":10,"checkIds":["WIN-DISK-001"],"uploadedAt":"2026-12-09T20:00:00.000Z"}`)
		}
	}

	p := newFakePortal(t, accepted(strings.ToUpper(req.ExpectedSha256)))
	resp, err := client(t, p.URL).UploadEvidence(context.Background(), "agsec_example", req)
	if err != nil {
		t.Fatal(err)
	}
	if resp.ArtifactID != "ev_1" || resp.UploadID != "agev_1" {
		t.Errorf("response = %+v", resp)
	}
	r := p.requests[0]
	if r.Method != http.MethodPost || r.URL.Path != "/v1/agent/evidence" || r.Header.Get(TokenHeader) != "agsec_example" {
		t.Errorf("request = %s %s, token %q", r.Method, r.URL.Path, r.Header.Get(TokenHeader))
	}
	if strings.Contains(p.bodies[0], "agsec_example") {
		t.Error("the device secret appears in the request body")
	}

	t.Run("a different digest from the portal is an error", func(t *testing.T) {
		p := newFakePortal(t, accepted(strings.Repeat("0", 64)))
		if _, err := client(t, p.URL).UploadEvidence(context.Background(), "agsec_example", req); err == nil || !strings.Contains(err.Error(), "different SHA-256") {
			t.Errorf("error = %v", err)
		}
	})
	t.Run("a response with no artifact is an error", func(t *testing.T) {
		p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusCreated)
			io.WriteString(w, `{"uploadId":"agev_1"}`)
		})
		if _, err := client(t, p.URL).UploadEvidence(context.Background(), "agsec_example", req); err == nil {
			t.Error("no error")
		}
	})
	t.Run("200 is not the agreed status", func(t *testing.T) {
		p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, `{}`) })
		var apiErr *APIError
		if _, err := client(t, p.URL).UploadEvidence(context.Background(), "agsec_example", req); !errors.As(err, &apiErr) || apiErr.Status != 200 {
			t.Errorf("error = %v", err)
		}
	})
	t.Run("the portal's reason for a refusal is kept", func(t *testing.T) {
		p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusServiceUnavailable)
			io.WriteString(w, `{"code":"evidence.unavailable","message":"Evidence Locker is not configured on this server"}`)
		})
		_, err := client(t, p.URL).UploadEvidence(context.Background(), "agsec_example", req)
		var apiErr *APIError
		if !errors.As(err, &apiErr) || apiErr.Code != "evidence.unavailable" || IsUnauthorized(err) {
			t.Errorf("error = %v", err)
		}
	})
	t.Run("nothing is sent without a secret", func(t *testing.T) {
		p := newFakePortal(t, accepted(req.ExpectedSha256))
		if _, err := client(t, p.URL).UploadEvidence(context.Background(), "", req); err == nil {
			t.Error("no error")
		}
		if len(p.requests) != 0 {
			t.Error("a request was sent without a secret")
		}
	})
}

func TestReleases(t *testing.T) {
	const manifest = `{"channels":[{"channel":"all","version":"0.3.0","artifacts":{}}],"history":[]}`
	p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, manifest) })
	got, err := client(t, p.URL).Releases(context.Background(), "agsec_example")
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != manifest {
		t.Errorf("manifest = %s", got)
	}
	r := p.requests[0]
	if r.Method != http.MethodGet || r.URL.Path != "/v1/agent-releases" || r.Header.Get(TokenHeader) != "agsec_example" {
		t.Errorf("request = %s %s, token %q", r.Method, r.URL.Path, r.Header.Get(TokenHeader))
	}
	if p.bodies[0] != "" || r.Header.Get("Content-Type") != "" {
		t.Errorf("a GET carried a body or content type: %q, %q", p.bodies[0], r.Header.Get("Content-Type"))
	}

	t.Run("operator-only portals answer 401", func(t *testing.T) {
		p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusUnauthorized)
			io.WriteString(w, `{"code":"auth.unauthenticated","message":"sign-in required"}`)
		})
		if _, err := client(t, p.URL).Releases(context.Background(), "agsec_example"); !IsUnauthorized(err) {
			t.Errorf("error = %v, want a credential rejection", err)
		}
	})
	t.Run("a reply that is not JSON is an error", func(t *testing.T) {
		p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, `<html>sign in</html>`) })
		if _, err := client(t, p.URL).Releases(context.Background(), "agsec_example"); err == nil {
			t.Error("no error")
		}
	})
	t.Run("nothing is sent without a secret", func(t *testing.T) {
		p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, manifest) })
		if _, err := client(t, p.URL).Releases(context.Background(), ""); err == nil || len(p.requests) != 0 {
			t.Errorf("error = %v, requests = %d", err, len(p.requests))
		}
	})
}
