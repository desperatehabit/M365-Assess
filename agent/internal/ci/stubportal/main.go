// Command stubportal stands in for the portal's two agent endpoints so CI can
// run the installed agent (systemd unit, Windows service) end to end without
// a portal. It is test tooling only: the agent is built from
// cmd/m365-assess-agent, which cannot import this package, and the agent
// itself never opens a listening socket (see TestSourceBoundary).
//
// The stub checks the enrolment token and the per-device secret, records one
// JSON line per accepted check-in, and binds to loopback addresses only.
package main

import (
	"crypto/rand"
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

type stub struct {
	enrolToken string
	recordPath string

	mu     sync.Mutex
	secret string
}

func main() {
	addr := flag.String("addr", "127.0.0.1:18080", "loopback address to listen on")
	token := flag.String("enrol-token", "", "the enrolment token to accept")
	recordPath := flag.String("record", "", "file to append one JSON line to per accepted check-in")
	flag.Parse()
	if *token == "" || *recordPath == "" {
		log.Fatal("stubportal: --enrol-token and --record are required")
	}
	if err := requireLoopback(*addr); err != nil {
		log.Fatalf("stubportal: %v", err)
	}

	s := &stub{enrolToken: *token, recordPath: *recordPath}
	mux := http.NewServeMux()
	mux.HandleFunc("POST "+portal.EnrolPath, s.enrol)
	mux.HandleFunc("POST "+portal.CheckinPath, s.checkin)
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

func (s *stub) checkin(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	secret := s.secret
	s.mu.Unlock()
	if secret == "" || r.Header.Get(portal.TokenHeader) != secret {
		fail(w, http.StatusUnauthorized, "unauthorized", "agent credential not recognised")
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
	if err := s.append(line); err != nil {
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

func (s *stub) append(line record) error {
	data, err := json.Marshal(line)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := os.OpenFile(s.recordPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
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
