//go:build !windows

package state

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStateFileIsOwnerOnly(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "agent")
	if err := Save(dir, sample()); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(Path(dir))
	if err != nil {
		t.Fatal(err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Errorf("state file mode = %04o, want 0600", perm)
	}
	dirInfo, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}
	if perm := dirInfo.Mode().Perm(); perm != 0o700 {
		t.Errorf("data directory mode = %04o, want 0700", perm)
	}
}

func TestStateFileIsOwnerOnlyWhateverTheUmask(t *testing.T) {
	// A permissive directory must not loosen the file.
	dir := t.TempDir()
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := Save(dir, sample()); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(Path(dir))
	if err != nil {
		t.Fatal(err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Errorf("state file mode = %04o, want 0600", perm)
	}
}

func TestLoadRefusesALooseStateFile(t *testing.T) {
	for _, mode := range []os.FileMode{0o640, 0o604, 0o660, 0o644} {
		dir := t.TempDir()
		if err := Save(dir, sample()); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(Path(dir), mode); err != nil {
			t.Fatal(err)
		}
		_, err := Load(dir)
		if err == nil {
			t.Errorf("mode %04o: the state file was loaded", mode)
			continue
		}
		if !strings.Contains(err.Error(), "0600") {
			t.Errorf("mode %04o: error does not say what is expected: %v", mode, err)
		}
	}
}

func TestPathsOtherAccountsCanChangeAreRefused(t *testing.T) {
	// A data directory others can write to: they could swap the state file.
	dir := t.TempDir()
	if err := os.Chmod(dir, 0o777); err != nil {
		t.Fatal(err)
	}
	if err := Save(dir, sample()); err == nil || !strings.Contains(err.Error(), "other accounts can change it") {
		t.Errorf("Save into a world-writable directory: err = %v", err)
	}
	if _, err := os.Stat(Path(dir)); err == nil {
		t.Error("the state file was written into a world-writable directory")
	}

	// The same directory made safe after a state file exists is accepted;
	// loosened again it is refused on load.
	if err := os.Chmod(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := Save(dir, sample()); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(dir); err != nil {
		t.Fatalf("Load from an owner-only directory: %v", err)
	}
	if err := os.Chmod(dir, 0o770); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(dir); err == nil || !strings.Contains(err.Error(), "other accounts can change it") {
		t.Errorf("Load from a group-writable directory: err = %v", err)
	}

	// A file: group- or world-writable is refused, read-only for others is fine.
	file := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(file, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := VerifyTrusted(file); err != nil {
		t.Errorf("0644 file refused: %v", err)
	}
	for _, mode := range []os.FileMode{0o664, 0o646, 0o666} {
		if err := os.Chmod(file, mode); err != nil {
			t.Fatal(err)
		}
		if err := VerifyTrusted(file); err == nil {
			t.Errorf("%04o file accepted", mode)
		}
	}
}
