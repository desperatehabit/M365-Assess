// Command stubportal stands in for the portal's agent endpoints so CI can
// run the installed agent (systemd unit, Windows service) end to end without
// a portal. It is test tooling only: the agent is built from
// cmd/m365-assess-agent, which cannot import this package, and the agent
// itself never opens a listening socket (see TestSourceBoundary).
//
// The stub checks the enrolment token and the per-device secret, records one
// JSON line per accepted check-in and per accepted evidence upload, and binds
// to loopback addresses only. Like the portal, it refuses an evidence upload
// whose content does not hash to the digest the agent sent.
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/portal"
	"github.com/desperatehabit/M365-Assess/agent/internal/version"
)

// record is one line of the --record file.
type record struct {
	AgentID  string   `json:"agentId"`
	Hostname string   `json:"hostname"`
	Facts    int      `json:"facts"`
	Findings int      `json:"findings"`
	CheckIDs []string `json:"checkIds"`
}

// evidenceRecord is one line of the --evidence-record file.
type evidenceRecord struct {
	AgentID   string   `json:"agentId"`
	Filename  string   `json:"filename"`
	Sha256    string   `json:"sha256"`
	SizeBytes int      `json:"sizeBytes"`
	CheckIDs  []string `json:"checkIds"`
}

type stub struct {
	enrolToken         string
	recordPath         string
	evidenceRecordPath string
	releasesPath       string

	mu     sync.Mutex
	secret string
}

func main() {
	addr := flag.String("addr", "127.0.0.1:18080", "loopback address to listen on")
	token := flag.String("enrol-token", "", "the enrolment token to accept")
	recordPath := flag.String("record", "", "file to append one JSON line to per accepted check-in")
	evidenceRecordPath := flag.String("evidence-record", "", "file to append one JSON line to per accepted evidence upload; without it uploads are refused as a portal with no Evidence Locker does")
	releasesPath := flag.String("releases", "", "release manifest to serve to an enrolled agent; without it the manifest is refused, as a portal that serves operators only does")
	flag.Parse()
	if *token == "" || *recordPath == "" {
		log.Fatal("stubportal: --enrol-token and --record are required")
	}
	if err := requireLoopback(*addr); err != nil {
		log.Fatalf("stubportal: %v", err)
	}

	s := &stub{enrolToken: *token, recordPath: *recordPath, evidenceRecordPath: *evidenceRecordPath, releasesPath: *releasesPath}
	mux := http.NewServeMux()
	mux.HandleFunc("POST "+portal.EnrolPath, s.enrol)
	mux.HandleFunc("POST "+portal.CheckinPath, s.checkin)
	mux.HandleFunc("POST "+portal.EvidencePath, s.evidence)
	mux.HandleFunc("GET "+portal.ReleasesPath, s.releases)
	server := &http.Server{Addr: *addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	log.Printf("stubportal: listening on http://%s", *addr)
	log.Fatal(server.ListenAndServe())
}

func requireLoopback(addr string) error {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return err
	}
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
		return fmt.Errorf("%s is not a loopback address", addr)
	}
	return nil
}

func (s *stub) enrol(w http.ResponseWriter, r *http.Request) {
	var request portal.EnrolRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&request); err != nil {
		fail(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	if request.EnrolmentToken != s.enrolToken {
		fail(w, http.StatusUnauthorized, "unauthorized", "enrolment token not recognised")
		return
	}
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		fail(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	s.mu.Lock()
	s.secret = hex.EncodeToString(raw)
	secret := s.secret
	s.mu.Unlock()

	reply(w, http.StatusCreated, portal.EnrolResponse{
		AgentID:                "agent-ci",
		DeviceID:               "device-ci",
		TenantID:               "tenant-ci",
		AgentSecret:            secret,
		Role:                   request.Kind,
		CheckInIntervalSeconds: 3600,
		CheckSetVersion:        version.CheckSet,
	})
}

// authenticated reports whether the request carries the secret issued at
// enrolment, and answers 401 when it does not.
func (s *stub) authenticated(w http.ResponseWriter, r *http.Request) bool {
	s.mu.Lock()
	secret := s.secret
	s.mu.Unlock()
	if secret == "" || r.Header.Get(portal.TokenHeader) != secret {
		fail(w, http.StatusUnauthorized, "unauthorized", "agent credential not recognised")
		return false
	}
	return true
}

func (s *stub) evidence(w http.ResponseWriter, r *http.Request) {
	if !s.authenticated(w, r) {
		return
	}
	if s.evidenceRecordPath == "" {
		fail(w, http.StatusServiceUnavailable, "evidence.unavailable", "Evidence Locker is not configured on this server")
		return
	}
	var request portal.EvidenceRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<20)).Decode(&request); err != nil {
		fail(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	if request.ContentText == "" || len(request.ContentText) > portal.MaxEvidenceBytes {
		fail(w, http.StatusBadRequest, "invalid_request", "artifact size must be between 1 byte and 10 MB")
		return
	}
	sum := sha256.Sum256([]byte(request.ContentText))
	digest := hex.EncodeToString(sum[:])
	if request.ExpectedSha256 != digest {
		fail(w, http.StatusBadRequest, "invalid_request", "uploaded artifact SHA-256 does not match expectedSha256")
		return
	}
	line := evidenceRecord{
		AgentID: request.AgentID, Filename: request.Filename, Sha256: digest,
		SizeBytes: len(request.ContentText), CheckIDs: request.CheckIDs,
	}
	if err := s.append(s.evidenceRecordPath, line); err != nil {
		fail(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	reply(w, http.StatusCreated, portal.EvidenceResponse{
		UploadID:   "agev_ci_" + digest[:12],
		ArtifactID: "ev_ci_" + digest[:12],
		TenantID:   "tenant-ci",
		DeviceID:   "device-ci",
		Filename:   request.Filename,
		Sha256:     digest,
		SizeBytes:  len(request.ContentText),
		CheckIDs:   request.CheckIDs,
		UploadedAt: time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *stub) releases(w http.ResponseWriter, r *http.Request) {
	if s.releasesPath == "" {
		fail(w, http.StatusUnauthorized, "unauthorized", "the release manifest is served to signed-in operators only")
		return
	}
	if !s.authenticated(w, r) {
		return
	}
	manifest, err := os.ReadFile(s.releasesPath)
	if err != nil {
		fail(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(manifest)
}

func (s *stub) checkin(w http.ResponseWriter, r *http.Request) {
	if !s.authenticated(w, r) {
		return
	}
	var request portal.CheckinRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&request); err != nil {
		fail(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	line := record{
		AgentID: request.AgentID, Hostname: request.Hostname,
		Facts: len(request.Facts), Findings: len(request.Findings), CheckIDs: []string{},
	}
	for _, fact := range request.Facts {
		line.CheckIDs = append(line.CheckIDs, fact.CheckID)
	}
	if err := s.append(s.recordPath, line); err != nil {
		fail(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	reply(w, http.StatusOK, portal.CheckinResponse{
		AgentID:  request.AgentID,
		DeviceID: "device-ci",
		TenantID: "tenant-ci",
		Role:     "server",
		// Differs from the enrolment interval on purpose: the agent then has
		// to save its state again, which CI checks it can do as a service.
		CheckInIntervalSeconds: 1800,
		AcceptedFacts:          len(request.Facts),
		AcceptedFindings:       len(request.Findings),
		ServerTime:             time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *stub) append(path string, line any) error {
	data, err := json.Marshal(line)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, writeErr := f.Write(append(data, '\n'))
	return errors.Join(writeErr, f.Close())
}

func reply(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func fail(w http.ResponseWriter, status int, code, message string) {
	reply(w, status, map[string]string{"code": code, "message": message, "correlationId": "stub"})
}
