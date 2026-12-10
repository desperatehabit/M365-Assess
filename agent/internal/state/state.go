// Package state stores the agent's enrolment: the per-device secret the portal
// issued and the identifiers that go with it.
//
// The secret is the only credential the agent holds. It is written to one
// file that only the agent's own account and the machine's administrators can
// read: mode 0600 on Linux, a protected ACL on Windows. See ADR-0020.
package state

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

// FileName is the state file inside the data directory.
const FileName = "state.json"

// ErrNotEnrolled means there is no state file: the agent has not enrolled.
var ErrNotEnrolled = errors.New("state: the agent is not enrolled")

// State is the agent's enrolment.
type State struct {
	PortalURL              string    `json:"portalUrl"`
	AgentID                string    `json:"agentId"`
	DeviceID               string    `json:"deviceId"`
	TenantID               string    `json:"tenantId"`
	AgentSecret            string    `json:"agentSecret"`
	Role                   string    `json:"role"`
	CheckInIntervalSeconds int       `json:"checkInIntervalSeconds"`
	CheckSetVersion        string    `json:"checkSetVersion"`
	EnrolledAt             time.Time `json:"enrolledAt"`
	// Evidence records, by check ID, the last posture extract uploaded to the
	// portal, so the agent uploads again only when something changed or the
	// extract has aged. It holds no evidence content.
	Evidence map[string]EvidenceRecord `json:"evidence,omitempty"`
}

// EvidenceRecord is the last evidence upload for one check.
type EvidenceRecord struct {
	// Status is the check status the uploaded extract recorded.
	Status     string    `json:"status"`
	SHA256     string    `json:"sha256"`
	ArtifactID string    `json:"artifactId"`
	UploadedAt time.Time `json:"uploadedAt"`
}

// Path returns the state file path for a data directory.
func Path(dir string) string { return filepath.Join(dir, FileName) }

// Load reads the state file. It refuses a file other accounts can read, the
// way ssh refuses a loose private key.
func Load(dir string) (*State, error) {
	path := Path(dir)
	for _, check := range []func() error{
		func() error { return verifyTrusted(dir) },
		func() error { return verifySecure(path) },
		func() error { return verifyTrusted(path) },
	} {
		if err := check(); err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return nil, ErrNotEnrolled
			}
			return nil, err
		}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, ErrNotEnrolled
		}
		return nil, fmt.Errorf("state: reading %s: %w", path, err)
	}
	var s State
	if err := json.Unmarshal(data, &s); err != nil {
		return nil, fmt.Errorf("state: %s is not valid: %w", path, err)
	}
	if s.AgentID == "" || s.AgentSecret == "" || s.PortalURL == "" {
		return nil, fmt.Errorf("state: %s is incomplete; enrol again", path)
	}
	return &s, nil
}

// Save writes the state file atomically. The file is restricted before the
// secret is written to it, so the secret never sits on disk readable by
// others, and a crash leaves either the old file or the new one.
func Save(dir string, s *State) error {
	if err := ensureDir(dir); err != nil {
		return err
	}
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return fmt.Errorf("state: encoding: %w", err)
	}
	data = append(data, '\n')

	tmp, err := createSecure(dir)
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	committed := false
	defer func() {
		if !committed {
			tmp.Close()
			os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		return fmt.Errorf("state: writing: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		return fmt.Errorf("state: flushing: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("state: closing: %w", err)
	}
	if err := os.Rename(tmpPath, Path(dir)); err != nil {
		return fmt.Errorf("state: replacing %s: %w", Path(dir), err)
	}
	committed = true
	return nil
}

// VerifyTrusted refuses a file or directory that an unprivileged account owns
// or can change: one not owned by root (SYSTEM or Administrators on Windows)
// or by the account the agent runs as, or one other accounts can write to.
// The agent applies it to everything it takes instructions from: its data
// directory, its state file and its configuration file.
func VerifyTrusted(path string) error { return verifyTrusted(path) }

// Remove deletes the state file. Removing a file that is not there succeeds.
func Remove(dir string) error {
	err := os.Remove(Path(dir))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("state: removing %s: %w", Path(dir), err)
	}
	return nil
}
