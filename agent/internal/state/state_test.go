package state

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func sample() *State {
	return &State{
		PortalURL:              "https://portal.example.com",
		AgentID:                "agent-1",
		DeviceID:               "device-1",
		TenantID:               "tenant-1",
		AgentSecret:            "agsec_example-secret",
		Role:                   "endpoint",
		CheckInIntervalSeconds: 3600,
		CheckSetVersion:        "1.0.0",
		EnrolledAt:             time.Date(2026, 12, 9, 18, 0, 0, 0, time.UTC),
	}
}

func TestSaveAndLoadRoundTrip(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "agent")
	if err := Save(dir, sample()); err != nil {
		t.Fatal(err)
	}
	got, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if *got != *sample() {
		t.Errorf("loaded %+v, want %+v", got, sample())
	}
}

func TestLoadWithoutStateIsNotEnrolled(t *testing.T) {
	if _, err := Load(filepath.Join(t.TempDir(), "missing")); !errors.Is(err, ErrNotEnrolled) {
		t.Errorf("error = %v, want ErrNotEnrolled", err)
	}
	if _, err := Load(t.TempDir()); !errors.Is(err, ErrNotEnrolled) {
		t.Errorf("error = %v, want ErrNotEnrolled", err)
	}
}

func TestSaveReplacesAtomicallyAndLeavesNoTempFiles(t *testing.T) {
	dir := t.TempDir()
	if err := Save(dir, sample()); err != nil {
		t.Fatal(err)
	}
	updated := sample()
	updated.CheckInIntervalSeconds = 900
	updated.AgentSecret = "agsec_second-secret"
	if err := Save(dir, updated); err != nil {
		t.Fatal(err)
	}
	got, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got.CheckInIntervalSeconds != 900 || got.AgentSecret != "agsec_second-secret" {
		t.Errorf("loaded %+v", got)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != FileName {
		var names []string
		for _, e := range entries {
			names = append(names, e.Name())
		}
		t.Errorf("directory holds %v, want only %s", names, FileName)
	}
}

func TestLoadRejectsIncompleteOrCorruptState(t *testing.T) {
	for name, content := range map[string]string{
		"corrupt":    "{not json",
		"no secret":  `{"portalUrl":"https://portal.example.com","agentId":"agent-1"}`,
		"no agentId": `{"portalUrl":"https://portal.example.com","agentSecret":"agsec_x"}`,
		"no portal":  `{"agentId":"agent-1","agentSecret":"agsec_x"}`,
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			if err := Save(dir, sample()); err != nil {
				t.Fatal(err)
			}
			// Overwrite in place so the file keeps its restricted permissions.
			if err := os.WriteFile(Path(dir), []byte(content), 0o600); err != nil {
				t.Fatal(err)
			}
			_, err := Load(dir)
			if err == nil || errors.Is(err, ErrNotEnrolled) {
				t.Errorf("error = %v, want a load failure", err)
			}
			if err != nil && strings.Contains(err.Error(), "agsec_") {
				t.Error("the error message contains the secret")
			}
		})
	}
}

func TestRemove(t *testing.T) {
	dir := t.TempDir()
	if err := Remove(dir); err != nil {
		t.Errorf("removing a missing file: %v", err)
	}
	if err := Save(dir, sample()); err != nil {
		t.Fatal(err)
	}
	if err := Remove(dir); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(dir); !errors.Is(err, ErrNotEnrolled) {
		t.Errorf("after Remove, Load error = %v", err)
	}
}
