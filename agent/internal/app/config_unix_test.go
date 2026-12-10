//go:build !windows

package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A configuration file other accounts can write to is refused outright: it
// could widen allowedLocalAdmins or redirect enrolment.
func TestConfigWritableByOthersIsRefused(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(path, []byte(`{"allowedLocalAdmins":["CONTOSO\\jdoe"]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := loadConfig(path); err != nil {
		t.Fatalf("0644 configuration refused: %v", err)
	}
	if err := os.Chmod(path, 0o666); err != nil {
		t.Fatal(err)
	}
	_, err := loadConfig(path)
	if err == nil || !strings.Contains(err.Error(), "refusing configuration") {
		t.Fatalf("world-writable configuration: err = %v", err)
	}
}
