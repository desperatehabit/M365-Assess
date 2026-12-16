//go:build darwin

package probe

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

// darwinBinDirs is where allowlisted executables are looked up. PATH is never
// consulted. The last entries hold socketfilterfw and the MeshAgent binary.
var darwinBinDirs = []string{"/usr/bin", "/usr/sbin", "/usr/libexec/ApplicationFirewall", "/usr/local/mesh_services/meshagent"}

// darwinEnv is the whole environment given to child processes: a fixed PATH
// and the C locale, so output parses the same on every system.
var darwinEnv = []string{"PATH=/usr/bin:/bin:/usr/sbin:/sbin", "LC_ALL=C", "LANG=C"}

// darwinHost answers the macOS checks. Every macOS probe is a command; no
// file or registry is read.
type darwinHost struct{}

// NewHost returns the Host for the machine the agent runs on.
func NewHost() Host { return darwinHost{} }

func (darwinHost) OS() string     { return OSMacOS }
func (darwinHost) Elevated() bool { return os.Geteuid() == 0 }
func (darwinHost) Now() time.Time { return time.Now() }

func resolveDarwinExe(exe string) (string, error) {
	for _, dir := range darwinBinDirs {
		candidate := filepath.Join(dir, exe)
		info, err := os.Stat(candidate)
		if err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0o111 != 0 {
			return candidate, nil
		}
	}
	return "", fmt.Errorf("%w: executable %q", ErrNotFound, exe)
}

func (darwinHost) Run(ctx context.Context, id CommandID) (Output, error) {
	return runAllowed(ctx, OSMacOS, id, resolveDarwinExe, darwinEnv, nil)
}

func (darwinHost) ReadFile(string) ([]byte, error)             { return nil, ErrUnsupported }
func (darwinHost) Glob(string) ([]string, error)               { return nil, ErrUnsupported }
func (darwinHost) Exists(string) bool                          { return false }
func (darwinHost) RegDWORD(string, string) (uint32, error)     { return 0, ErrUnsupported }
func (darwinHost) RegString(string, string) (string, error)    { return "", ErrUnsupported }
func (darwinHost) RegKeyExists(string) (bool, error)           { return false, ErrUnsupported }
func (darwinHost) LocalAdministrators() ([]GroupMember, error) { return nil, ErrUnsupported }
func (darwinHost) LocalAccountPolicy() (AccountPolicy, error) {
	return AccountPolicy{}, ErrUnsupported
}
