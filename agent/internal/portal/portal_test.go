package portal

import (
	"context"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/desperatehabit/M365-Assess/agent/internal/checks"
)

// All values here are invented; none identifies a real device or tenant.

var testDevice = Device{
	Hostname: "WKSTN-01.contoso.example", Kind: "workstation", Platform: "windows",
	OSName: "Windows 11 Pro", OSVersion: "10.0.26100", Serial: "SN-12345678",
	MACAddress: "00:11:22:33:44:55", IPAddress: "192.0.2.10",
}

var testResult = checks.Result{
	CheckID: "WIN-DISK-001", FactKind: "disk-encryption", Severity: "High",
	Setting: "Windows Endpoint Full-Disk Encryption (BitLocker)",
	Status:  checks.StatusPass, Summary: "BitLocker: C: protected (XTS-AES 256)",
	CurrentValue: "C: protected (XTS-AES 256)", RecommendedValue: "BitLocker protection on for the OS volume and all fixed data volumes",
	ObservedAt: time.Date(2026, 12, 9, 18, 0, 0, 0, time.UTC),
	Raw:        map[string]any{"volume": "C:"},
}

// keys returns the top-level JSON object keys of v, in sorted order.
func keys(t *testing.T, v any) string {
	t.Helper()
	data, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(data, &m); err != nil {
		t.Fatal(err)
	}
	var names []string
	for k := range m {
		names = append(names, k)
	}
	return strings.Join(sorted(names), ",")
}

func sorted(s []string) []string {
	for i := 1; i < len(s); i++ {
		for j := i; j > 0 && s[j] < s[j-1]; j-- {
			s[j], s[j-1] = s[j-1], s[j]
		}
	}
	return s
}

// TestWireFieldNames pins the JSON field names to the Portal Agent API. A
// failure here means the agent and the portal no longer agree.
func TestWireFieldNames(t *testing.T) {
	enrol := NewEnrolRequest("agtok_example", testDevice, "0.1.0")
	if got, want := keys(t, enrol), "agentVersion,enrolmentToken,hostname,kind,macAddress,osName,osVersion,platform,serial"; got != want {
		t.Errorf("enrol request keys = %s\nwant %s", got, want)
	}

	checkin := NewCheckinRequest("agent-uuid", "0.1.0", testDevice, []checks.Result{testResult}, true)
	if got, want := keys(t, checkin), "agentId,agentVersion,facts,findings,hostname,ipAddress,osName,osVersion"; got != want {
		t.Errorf("check-in request keys = %s\nwant %s", got, want)
	}
	if got, want := keys(t, checkin.Facts[0]), "checkId,currentValue,factKind,observedAt,raw,recommendedValue,status,summary"; got != want {
		t.Errorf("fact keys = %s\nwant %s", got, want)
	}
	if got, want := keys(t, checkin.Findings[0]), "checkId,currentValue,evidence,recommendedValue,setting,severity,status"; got != want {
		t.Errorf("finding keys = %s\nwant %s", got, want)
	}

	fact := checkin.Facts[0]
	if fact.Status != "pass" || fact.ObservedAt != "2026-12-09T18:00:00.000Z" || fact.FactKind != "disk-encryption" {
		t.Errorf("fact = %+v", fact)
	}
	if checkin.Findings[0].Status != "Pass" {
		t.Errorf("finding status = %q, want Pass", checkin.Findings[0].Status)
	}

	var enrolResp EnrolResponse
	const enrolJSON = `{"agentId":"a","deviceId":"d","tenantId":"t","agentSecret":"agsec_x","role":"endpoint","checkInIntervalSeconds":3600,"checkSetVersion":"1.0.0"}`
	if err := json.Unmarshal([]byte(enrolJSON), &enrolResp); err != nil {
		t.Fatal(err)
	}
	if enrolResp != (EnrolResponse{"a", "d", "t", "agsec_x", "endpoint", 3600, "1.0.0"}) {
		t.Errorf("enrol response = %+v", enrolResp)
	}
	var checkinResp CheckinResponse
	const checkinJSON = `{"agentId":"a","deviceId":"d","tenantId":"t","role":"collector","checkInIntervalSeconds":900,"acceptedFacts":6,"acceptedFindings":0,"serverTime":"2026-12-09T18:00:01.000Z"}`
	if err := json.Unmarshal([]byte(checkinJSON), &checkinResp); err != nil {
		t.Fatal(err)
	}
	if checkinResp != (CheckinResponse{"a", "d", "t", "collector", 900, 6, 0, "2026-12-09T18:00:01.000Z"}) {
		t.Errorf("check-in response = %+v", checkinResp)
	}
}

func TestCheckinRequestShape(t *testing.T) {
	t.Run("findings are omitted unless asked for", func(t *testing.T) {
		req := NewCheckinRequest("agent-uuid", "0.1.0", testDevice, []checks.Result{testResult}, false)
		data, _ := json.Marshal(req)
		if strings.Contains(string(data), `"findings"`) {
			t.Errorf("findings present: %s", data)
		}
	})
	t.Run("remoteControl is included when present on Device", func(t *testing.T) {
		dev := testDevice
		dev.RemoteControl = &RemoteControlLink{MeshNodeID: "node//abc123", MeshGroupID: "mesh//grp1", RustDeskID: "123456789"}
		req := NewCheckinRequest("agent-uuid", "0.1.0", dev, nil, false)
		data, _ := json.Marshal(req)
		for _, want := range []string{`"remoteControl"`, `"meshNodeId":"node//abc123"`, `"meshGroupId":"mesh//grp1"`, `"rustdeskId":"123456789"`} {
			if !strings.Contains(string(data), want) {
				t.Errorf("check-in JSON missing %s: %s", want, data)
			}
		}
	})
	t.Run("no results still sends an empty facts array", func(t *testing.T) {
		data, _ := json.Marshal(NewCheckinRequest("agent-uuid", "0.1.0", testDevice, nil, false))
		if !strings.Contains(string(data), `"facts":[]`) {
			t.Errorf("facts is not an empty array: %s", data)
		}
	})
	t.Run("nil raw becomes an object", func(t *testing.T) {
		r := testResult
		r.Raw = nil
		data, _ := json.Marshal(NewCheckinRequest("agent-uuid", "0.1.0", testDevice, []checks.Result{r}, false))
		if !strings.Contains(string(data), `"raw":{}`) {
			t.Errorf("raw is not an object: %s", data)
		}
	})
	t.Run("unknown and review map to the Review finding status", func(t *testing.T) {
		for _, s := range []checks.Status{checks.StatusUnknown, checks.StatusReview} {
			r := testResult
			r.Status = s
			req := NewCheckinRequest("agent-uuid", "0.1.0", testDevice, []checks.Result{r}, true)
			if req.Facts[0].Status != string(s) || req.Findings[0].Status != "Review" {
				t.Errorf("%s: fact %q finding %q", s, req.Facts[0].Status, req.Findings[0].Status)
			}
		}
	})
	t.Run("fields are shortened to the portal's limits", func(t *testing.T) {
		r := testResult
		r.Summary = strings.Repeat("s", 2000)
		r.CurrentValue = strings.Repeat("\U0001F512", 400) // 2 UTF-16 units each
		r.RecommendedValue = strings.Repeat("r", 501)
		d := testDevice
		d.Hostname = strings.Repeat("h", 300)
		d.OSName = strings.Repeat("o", 300)
		req := NewCheckinRequest("agent-uuid", "0.1.0", d, []checks.Result{r}, true)
		units := func(s string) int { return len(utf16.Encode([]rune(s))) }
		f := req.Facts[0]
		for name, tc := range map[string]struct {
			value string
			max   int
		}{
			"summary": {f.Summary, 500}, "currentValue": {f.CurrentValue, 500}, "recommendedValue": {f.RecommendedValue, 500},
			"hostname": {req.Hostname, 255}, "osName": {req.OSName, 200}, "finding currentValue": {req.Findings[0].CurrentValue, 500},
		} {
			if got := units(tc.value); got > tc.max {
				t.Errorf("%s is %d UTF-16 units, over the limit of %d", name, got, tc.max)
			}
			if !strings.HasSuffix(tc.value, "...") {
				t.Errorf("%s was shortened without an ellipsis", name)
			}
		}
		if !json.Valid([]byte(`"`+f.CurrentValue+`"`)) || strings.ContainsRune(f.CurrentValue, '�') {
			t.Error("currentValue was cut in the middle of a character")
		}
	})
	t.Run("values at the limit are untouched", func(t *testing.T) {
		exact := strings.Repeat("x", 500)
		if clamp(exact, 500) != exact {
			t.Error("a 500-unit value was changed")
		}
		wide := strings.Repeat("é", 499) // 499 units, 998 bytes
		if clamp(wide, 500) != wide {
			t.Error("a value under the limit in UTF-16 units was shortened because it is long in bytes")
		}
	})
}

func TestValidateURL(t *testing.T) {
	ok := map[string]string{
		"https://portal.example.com":         "https://portal.example.com",
		"https://portal.example.com/":        "https://portal.example.com",
		" https://portal.example.com:8443/ ": "https://portal.example.com:8443",
		"https://portal.example.com/base/":   "https://portal.example.com/base",
		"http://localhost:3001":              "http://localhost:3001",
		"http://127.0.0.1:3001":              "http://127.0.0.1:3001",
		"http://[::1]:3001":                  "http://[::1]:3001",
	}
	for in, want := range ok {
		u, err := ValidateURL(in)
		if err != nil {
			t.Errorf("ValidateURL(%q) error: %v", in, err)
			continue
		}
		if u.String() != want {
			t.Errorf("ValidateURL(%q) = %q, want %q", in, u.String(), want)
		}
	}
	insecure := []string{"http://portal.example.com", "http://192.0.2.10:3001", "http://localhost.example.com", "ftp://portal.example.com", "portal.example.com"}
	for _, in := range insecure {
		if _, err := ValidateURL(in); err == nil {
			t.Errorf("ValidateURL(%q) accepted a URL that is not HTTPS", in)
		}
	}
	for _, in := range []string{"https://user:pass@portal.example.com", "https://portal.example.com?x=1", "https://portal.example.com/#frag", "https://", ""} {
		if _, err := ValidateURL(in); err == nil {
			t.Errorf("ValidateURL(%q) = nil error, want rejection", in)
		}
	}
	if _, err := ValidateURL("http://portal.example.com"); !errors.Is(err, ErrInsecureURL) {
		t.Errorf("plain HTTP error = %v, want ErrInsecureURL", err)
	}
}

// fakePortal is an httptest server that records what it was sent.
type fakePortal struct {
	*httptest.Server
	requests []*http.Request
	bodies   []string
	handler  func(w http.ResponseWriter, r *http.Request)
}

func newFakePortal(t *testing.T, handler func(w http.ResponseWriter, r *http.Request)) *fakePortal {
	t.Helper()
	p := &fakePortal{handler: handler}
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		p.requests = append(p.requests, r)
		p.bodies = append(p.bodies, string(body))
		p.handler(w, r)
	}))
	t.Cleanup(p.Close)
	return p
}

func client(t *testing.T, baseURL string) *Client {
	t.Helper()
	c, err := New(baseURL, Options{UserAgentVersion: "0.1.0", Timeout: 5 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestEnrol(t *testing.T) {
	p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		io.WriteString(w, `{"agentId":"agent-1","deviceId":"device-1","tenantId":"tenant-1","agentSecret":"agsec_example","role":"endpoint","checkInIntervalSeconds":3600,"checkSetVersion":"1.0.0"}`)
	})
	resp, err := client(t, p.URL).Enrol(context.Background(), NewEnrolRequest("agtok_example", testDevice, "0.1.0"))
	if err != nil {
		t.Fatal(err)
	}
	if resp.AgentID != "agent-1" || resp.AgentSecret != "agsec_example" || resp.CheckInIntervalSeconds != 3600 {
		t.Errorf("response = %+v", resp)
	}
	r := p.requests[0]
	if r.Method != http.MethodPost || r.URL.Path != "/v1/agent/enrol" {
		t.Errorf("request = %s %s", r.Method, r.URL.Path)
	}
	if r.Header.Get("Content-Type") != "application/json" || !strings.HasPrefix(r.Header.Get("User-Agent"), "m365-assess-agent/0.1.0 (") {
		t.Errorf("headers = %v", r.Header)
	}
	if r.Header.Get(TokenHeader) != "" {
		t.Error("enrolment sent an X-Agent-Token header")
	}
	var sent map[string]any
	if err := json.Unmarshal([]byte(p.bodies[0]), &sent); err != nil {
		t.Fatal(err)
	}
	if sent["enrolmentToken"] != "agtok_example" || sent["hostname"] != testDevice.Hostname || sent["platform"] != "windows" || sent["kind"] != "workstation" {
		t.Errorf("body = %s", p.bodies[0])
	}
}

func TestEnrolRejectsAnIncompleteResponse(t *testing.T) {
	p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusCreated)
		io.WriteString(w, `{"agentId":"agent-1","deviceId":"device-1"}`)
	})
	if _, err := client(t, p.URL).Enrol(context.Background(), NewEnrolRequest("agtok_example", testDevice, "0.1.0")); err == nil {
		t.Fatal("an enrolment response with no secret was accepted")
	}
}

func TestCheckin(t *testing.T) {
	p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `{"agentId":"agent-1","deviceId":"device-1","tenantId":"tenant-1","role":"endpoint","checkInIntervalSeconds":1800,"acceptedFacts":1,"acceptedFindings":0,"serverTime":"2026-12-09T18:00:01.000Z"}`)
	})
	req := NewCheckinRequest("agent-1", "0.1.0", testDevice, []checks.Result{testResult}, false)
	resp, err := client(t, p.URL+"/").Checkin(context.Background(), "agsec_example", req)
	if err != nil {
		t.Fatal(err)
	}
	if resp.AcceptedFacts != 1 || resp.CheckInIntervalSeconds != 1800 {
		t.Errorf("response = %+v", resp)
	}
	r := p.requests[0]
	if r.URL.Path != "/v1/agent/checkin" || r.Header.Get(TokenHeader) != "agsec_example" {
		t.Errorf("path %s token %q", r.URL.Path, r.Header.Get(TokenHeader))
	}
	if strings.Contains(p.bodies[0], "agsec_example") {
		t.Error("the device secret appears in the request body")
	}

	t.Run("refuses to check in without a secret", func(t *testing.T) {
		before := len(p.requests)
		if _, err := client(t, p.URL).Checkin(context.Background(), "", req); err == nil {
			t.Error("no error")
		}
		if len(p.requests) != before {
			t.Error("a request was sent without a secret")
		}
	})
}

func TestErrorResponses(t *testing.T) {
	t.Run("revoked credential", func(t *testing.T) {
		p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusUnauthorized)
			io.WriteString(w, `{"code":"agent.unauthenticated","message":"invalid or revoked agent credential","correlationId":"corr-1"}`)
		})
		_, err := client(t, p.URL).Checkin(context.Background(), "agsec_example", CheckinRequest{AgentID: "agent-1"})
		var apiErr *APIError
		if !errors.As(err, &apiErr) || apiErr.Status != 401 || apiErr.Code != "agent.unauthenticated" || apiErr.CorrelationID != "corr-1" {
			t.Fatalf("error = %v", err)
		}
		if !IsUnauthorized(err) {
			t.Error("IsUnauthorized = false")
		}
		if strings.Contains(err.Error(), "agsec_example") {
			t.Error("the error message contains the device secret")
		}
	})
	t.Run("validation failure is not a credential problem", func(t *testing.T) {
		p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusBadRequest)
			io.WriteString(w, `{"code":"validation.failed","message":"currentValue must be a string up to 500 chars"}`)
		})
		_, err := client(t, p.URL).Checkin(context.Background(), "agsec_example", CheckinRequest{AgentID: "agent-1"})
		if err == nil || IsUnauthorized(err) || !strings.Contains(err.Error(), "500 chars") {
			t.Errorf("error = %v", err)
		}
	})
	t.Run("non-JSON error body", func(t *testing.T) {
		p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusBadGateway)
			io.WriteString(w, "<html>bad gateway</html>")
		})
		_, err := client(t, p.URL).Checkin(context.Background(), "agsec_example", CheckinRequest{AgentID: "agent-1"})
		var apiErr *APIError
		if !errors.As(err, &apiErr) || apiErr.Status != 502 {
			t.Errorf("error = %v", err)
		}
	})
	t.Run("success status with a body that is not JSON", func(t *testing.T) {
		p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok") })
		if _, err := client(t, p.URL).Checkin(context.Background(), "agsec_example", CheckinRequest{AgentID: "agent-1"}); err == nil {
			t.Error("no error")
		}
	})
}

func TestRedirectsAreNotFollowed(t *testing.T) {
	elsewhere := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, `{}`) })
	p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, elsewhere.URL+"/v1/agent/checkin", http.StatusTemporaryRedirect)
	})
	_, err := client(t, p.URL).Checkin(context.Background(), "agsec_example", CheckinRequest{AgentID: "agent-1"})
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.Status != http.StatusTemporaryRedirect {
		t.Fatalf("error = %v, want the 307 reported as an error", err)
	}
	if len(elsewhere.requests) != 0 {
		t.Fatal("the agent followed a redirect and sent its secret to another host")
	}
}

func TestOversizedResponseIsNotBuffered(t *testing.T) {
	p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `{"agentId":"`+strings.Repeat("a", 2*maxResponseBytes)+`"}`)
	})
	if _, err := client(t, p.URL).Checkin(context.Background(), "agsec_example", CheckinRequest{AgentID: "agent-1"}); err == nil {
		t.Error("a response over the size cap was accepted")
	}
}

func TestTimeout(t *testing.T) {
	release := make(chan struct{})
	p := newFakePortal(t, func(w http.ResponseWriter, r *http.Request) { <-release })
	defer close(release)
	c, err := New(p.URL, Options{Timeout: 200 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	started := time.Now()
	if _, err := c.Checkin(context.Background(), "agsec_example", CheckinRequest{AgentID: "agent-1"}); err == nil {
		t.Error("no error from a portal that never answers")
	}
	if elapsed := time.Since(started); elapsed > 5*time.Second {
		t.Errorf("gave up after %v; the timeout is not applied", elapsed)
	}
}

func TestTLS(t *testing.T) {
	tlsServer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `{"agentId":"agent-1","acceptedFacts":0}`)
	}))
	defer tlsServer.Close()

	t.Run("an untrusted certificate is refused", func(t *testing.T) {
		c, err := New(tlsServer.URL, Options{Timeout: 5 * time.Second})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := c.Checkin(context.Background(), "agsec_example", CheckinRequest{AgentID: "agent-1"}); err == nil {
			t.Fatal("the agent talked to a portal whose certificate it cannot verify")
		}
	})
	t.Run("a private CA can be trusted through caCertFile", func(t *testing.T) {
		caFile := filepath.Join(t.TempDir(), "portal-ca.crt")
		encoded := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: tlsServer.Certificate().Raw})
		if err := os.WriteFile(caFile, encoded, 0o600); err != nil {
			t.Fatal(err)
		}
		c, err := New(tlsServer.URL, Options{CACertFile: caFile, Timeout: 5 * time.Second})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := c.Checkin(context.Background(), "agsec_example", CheckinRequest{AgentID: "agent-1"}); err != nil {
			t.Fatalf("check-in with the CA trusted: %v", err)
		}
	})
	t.Run("a CA file with no certificate is an error", func(t *testing.T) {
		caFile := filepath.Join(t.TempDir(), "empty.crt")
		os.WriteFile(caFile, []byte("not a certificate"), 0o600)
		if _, err := New(tlsServer.URL, Options{CACertFile: caFile}); err == nil {
			t.Error("no error")
		}
	})
}
