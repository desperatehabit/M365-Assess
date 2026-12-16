//go:build linux

package probe

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"time"
)

// maxFileSize caps how much of a file the agent reads.
const maxFileSize = 1 << 20

// linuxBinDirs is where allowlisted executables are looked up. PATH is never
// consulted.
var linuxBinDirs = []string{"/usr/sbin", "/usr/bin", "/sbin", "/bin", "/usr/local/bin", "/usr/local/mesh_services/meshagent"}

// linuxEnv is the whole environment given to child processes: a fixed PATH
// and the C locale, so output parses the same on every system.
var linuxEnv = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL=C", "LANG=C"}

type linuxHost struct{}

// NewHost returns the Host for the machine the agent runs on.
func NewHost() Host { return linuxHost{} }

func (linuxHost) OS() string     { return OSLinux }
func (linuxHost) Elevated() bool { return os.Geteuid() == 0 }
func (linuxHost) Now() time.Time { return time.Now() }

func resolveLinuxExe(exe string) (string, error) {
	for _, dir := range linuxBinDirs {
		candidate := filepath.Join(dir, exe)
		info, err := os.Stat(candidate)
		if err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0o111 != 0 {
			return candidate, nil
		}
	}
	return "", fmt.Errorf("%w: executable %q", ErrNotFound, exe)
}

func (linuxHost) Run(ctx context.Context, id CommandID) (Output, error) {
	return runAllowed(ctx, OSLinux, id, resolveLinuxExe, linuxEnv, nil)
}

func mapFSError(err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, fs.ErrNotExist):
		return fmt.Errorf("%w: %v", ErrNotFound, err)
	case errors.Is(err, fs.ErrPermission):
		return fmt.Errorf("%w: %v", ErrPermission, err)
	default:
		return err
	}
}

func (linuxHost) ReadFile(path string) ([]byte, error) {
	if !FileAllowed(path) {
		return nil, fmt.Errorf("%w: file %q", ErrNotAllowed, path)
	}
	f, err := os.Open(filepath.Clean(path))
	if err != nil {
		return nil, mapFSError(err)
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxFileSize))
	return data, mapFSError(err)
}

func (linuxHost) Glob(pattern string) ([]string, error) {
	if !GlobAllowed(pattern) {
		return nil, fmt.Errorf("%w: pattern %q", ErrNotAllowed, pattern)
	}
	matches, err := filepath.Glob(pattern)
	if err != nil {
		return nil, err
	}
	sort.Strings(matches)
	return matches, nil
}

func (linuxHost) Exists(path string) bool {
	if !FileAllowed(path) {
		return false
	}
	_, err := os.Stat(filepath.Clean(path))
	return err == nil
}

func (linuxHost) RegDWORD(string, string) (uint32, error)     { return 0, ErrUnsupported }
func (linuxHost) RegString(string, string) (string, error)    { return "", ErrUnsupported }
func (linuxHost) RegKeyExists(string) (bool, error)           { return false, ErrUnsupported }
func (linuxHost) LocalAdministrators() ([]GroupMember, error) { return nil, ErrUnsupported }
func (linuxHost) LocalAccountPolicy() (AccountPolicy, error) {
	return AccountPolicy{}, ErrUnsupported
}
