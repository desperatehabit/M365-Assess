package app

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"

	"github.com/desperatehabit/M365-Assess/agent/internal/state"
)

// Config is the optional operator configuration file. It holds no secret.
type Config struct {
	// PortalURL is the portal base URL used by enrol when --portal-url is not
	// given.
	PortalURL string `json:"portalUrl"`
	// CACertFile is a PEM bundle trusted in addition to the system roots.
	CACertFile string `json:"caCertFile"`
	// AllowedLocalAdmins are accounts (DOMAIN\name, bare name or SID) the
	// operator expects in the local Administrators group.
	AllowedLocalAdmins []string `json:"allowedLocalAdmins"`
	// ReportFindings also sends each result in the protocol's "findings"
	// array. Off by default: the portal records a finding as a second fact
	// for the same check.
	ReportFindings bool `json:"reportFindings"`
	// UploadEvidence also uploads a posture extract for each check to the
	// tenant's Evidence Locker, when a check's status changes and every
	// EvidenceRefreshDays after that.
	UploadEvidence bool `json:"uploadEvidence"`
	// EvidenceRefreshDays is how old an uploaded extract may get before it is
	// uploaded again. Zero means the default.
	EvidenceRefreshDays int `json:"evidenceRefreshDays"`
	// RemoteControl holds optional non-secret operator-supplied remote-control
	// identifiers (e.g. a RustDesk ID on Windows) merged with auto-discovered
	// MeshAgent identifiers on check-in.
	RemoteControl *ConfigRemoteControl `json:"remoteControl,omitempty"`
}

// ConfigRemoteControl holds optional non-secret remote-control overrides.
type ConfigRemoteControl struct {
	MeshNodeID  string `json:"meshNodeId,omitempty"`
	MeshGroupID string `json:"meshGroupId,omitempty"`
	RustDeskID  string `json:"rustdeskId,omitempty"`
}

// loadConfig reads the configuration file. With no --config flag the default
// path is tried and its absence is fine; a path given explicitly must exist.
// Unknown keys are an error, so a misspelt setting is not silently ignored.
func loadConfig(path string) (Config, error) {
	explicit := path != ""
	if !explicit {
		path = state.DefaultConfigPath()
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if !explicit && errors.Is(err, fs.ErrNotExist) {
			return Config{}, nil
		}
		return Config{}, fmt.Errorf("reading configuration %s: %w", path, err)
	}
	// The file can widen what the agent accepts (allowedLocalAdmins) and say
	// where enrolment goes, so it is read only if an unprivileged account
	// could neither have written it nor change it.
	if err := state.VerifyTrusted(path); err != nil {
		return Config{}, fmt.Errorf("refusing configuration: %w", err)
	}
	var cfg Config
	dec := json.NewDecoder(bytes.NewReader(bytes.TrimPrefix(data, []byte{0xEF, 0xBB, 0xBF})))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&cfg); err != nil {
		return Config{}, fmt.Errorf("configuration %s is not valid: %w", path, err)
	}
	if cfg.EvidenceRefreshDays != 0 && (cfg.EvidenceRefreshDays < minEvidenceRefreshDays || cfg.EvidenceRefreshDays > maxEvidenceRefreshDays) {
		return Config{}, fmt.Errorf("configuration %s is not valid: evidenceRefreshDays must be between %d and %d", path, minEvidenceRefreshDays, maxEvidenceRefreshDays)
	}
	return cfg, nil
}
