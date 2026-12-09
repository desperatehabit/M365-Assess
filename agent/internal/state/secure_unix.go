//go:build !windows

package state

import (
	"fmt"
	"os"
	"syscall"
)

// DefaultDir is where the agent keeps its state when none is given.
func DefaultDir() string { return "/var/lib/m365-assess-agent" }

// DefaultConfigPath is the operator configuration file read when none is given.
func DefaultConfigPath() string { return "/etc/m365-assess-agent/config.json" }

// ensureDir creates the data directory, owner-only, if it does not exist. An
// existing directory is left as the operator made it.
func ensureDir(dir string) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("state: creating %s: %w", dir, err)
	}
	return verifyTrusted(dir)
}

// createSecure creates an empty temporary file in dir that only the owner can
// read or write. CreateTemp opens with mode 0600 and O_EXCL.
func createSecure(dir string) (*os.File, error) {
	f, err := os.CreateTemp(dir, ".state-*")
	if err != nil {
		return nil, fmt.Errorf("state: creating file in %s: %w", dir, err)
	}
	if err := f.Chmod(0o600); err != nil {
		f.Close()
		os.Remove(f.Name())
		return nil, fmt.Errorf("state: restricting %s: %w", f.Name(), err)
	}
	return f, nil
}

// verifySecure refuses a state file that group or other can read or write.
func verifySecure(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	if perm := info.Mode().Perm(); perm&0o077 != 0 {
		return fmt.Errorf("state: %s has mode %04o; it holds the device secret and must be 0600", path, perm)
	}
	return nil
}

// verifyTrusted refuses a file or directory that an account other than root,
// or the one the agent runs as, owns or can write to. Such a path could have
// been planted, or could be changed, by someone the agent must not take
// configuration from.
func verifyTrusted(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	if st, ok := info.Sys().(*syscall.Stat_t); ok {
		if uid := int(st.Uid); uid != 0 && uid != os.Geteuid() {
			return fmt.Errorf("state: %s is owned by uid %d; it must be owned by root or by the account the agent runs as", path, uid)
		}
	}
	if perm := info.Mode().Perm(); perm&0o022 != 0 {
		return fmt.Errorf("state: %s has mode %04o, so other accounts can change it; remove group and other write access", path, perm)
	}
	return nil
}
