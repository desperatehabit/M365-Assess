//go:build !windows && !linux && !darwin

package probe

import (
	"context"
	"runtime"
	"time"
)

// unsupportedHost lets the agent build on other operating systems, for
// development. Every probe reports ErrUnsupported.
type unsupportedHost struct{}

// NewHost returns the Host for the machine the agent runs on.
func NewHost() Host { return unsupportedHost{} }

func (unsupportedHost) OS() string     { return runtime.GOOS }
func (unsupportedHost) Elevated() bool { return false }
func (unsupportedHost) Now() time.Time { return time.Now() }
func (unsupportedHost) Run(context.Context, CommandID) (Output, error) {
	return Output{}, ErrUnsupported
}
func (unsupportedHost) ReadFile(string) ([]byte, error)             { return nil, ErrUnsupported }
func (unsupportedHost) Glob(string) ([]string, error)               { return nil, ErrUnsupported }
func (unsupportedHost) Exists(string) bool                          { return false }
func (unsupportedHost) RegDWORD(string, string) (uint32, error)     { return 0, ErrUnsupported }
func (unsupportedHost) RegString(string, string) (string, error)    { return "", ErrUnsupported }
func (unsupportedHost) RegKeyExists(string) (bool, error)           { return false, ErrUnsupported }
func (unsupportedHost) LocalAdministrators() ([]GroupMember, error) { return nil, ErrUnsupported }
func (unsupportedHost) LocalAccountPolicy() (AccountPolicy, error) {
	return AccountPolicy{}, ErrUnsupported
}
