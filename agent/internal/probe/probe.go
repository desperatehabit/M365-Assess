// Package probe is the agent's only route to the operating system.
//
// It is the read-only security boundary described in ADR-0020. Every external
// command the agent can run is a compile-time constant in the allowlist in
// commands.go, addressed by ID. There is no function here that takes a command
// line, and nothing the portal sends reaches a command, a file path or a
// registry path. File and registry reads are limited to the prefixes in
// allowlist.go and are opened read-only.
package probe

import (
	"context"
	"errors"
	"time"
)

// Operating systems the agent supports, named as the portal names a device
// platform.
const (
	OSWindows = "windows"
	OSLinux   = "linux"
	OSMacOS   = "macos"
)

var (
	// ErrNotFound means the file, registry value, or executable is absent.
	ErrNotFound = errors.New("probe: not found")
	// ErrPermission means the read was refused for lack of privilege.
	ErrPermission = errors.New("probe: permission denied")
	// ErrNotAllowed means the request is outside the compiled-in allowlist.
	ErrNotAllowed = errors.New("probe: not in allowlist")
	// ErrUnsupported means the probe does not exist on this operating system.
	ErrUnsupported = errors.New("probe: not supported on this operating system")
)

// Output is what an allowlisted command printed.
type Output struct {
	Stdout   string
	ExitCode int
}

// GroupMember is one member of the local Administrators group.
type GroupMember struct {
	// Name is DOMAIN\name, or empty when the SID does not resolve.
	Name string
	SID  string
	// Type is one of the MemberType constants.
	Type string
}

// Member types, from the Windows SID_NAME_USE values the agent distinguishes.
const (
	MemberUser      = "user"
	MemberGroup     = "group"
	MemberWellKnown = "wellknown"
	MemberDeleted   = "deleted"
	MemberComputer  = "computer"
	MemberUnknown   = "unknown"
)

// AccountPolicy is the password and lockout policy of the local account
// database, which on a domain member is what domain policy set it to. It
// describes the rules accounts are held to; it names no account and holds no
// password.
type AccountPolicy struct {
	MinPasswordLength int
	// PasswordHistory is how many previous passwords are remembered.
	PasswordHistory int
	// MaxPasswordAgeDays is -1 when passwords never expire.
	MaxPasswordAgeDays int
	MinPasswordAgeDays int
	// LockoutThreshold is the number of failed sign-ins that locks an
	// account; 0 means accounts are never locked.
	LockoutThreshold int
	// LockoutDurationMinutes is -1 when a locked account stays locked until
	// an administrator unlocks it.
	LockoutDurationMinutes int
	// LockoutWindowMinutes is how long failed sign-ins are counted for.
	LockoutWindowMinutes int
}

// Host is everything a check may ask of the machine. Every method reads; none
// writes. Checks receive a Host and nothing else, so a check cannot reach the
// operating system any other way, and tests substitute a fake.
type Host interface {
	// OS is OSWindows, OSLinux or OSMacOS.
	OS() string
	// Elevated reports whether the agent runs as root, SYSTEM or an elevated
	// administrator.
	Elevated() bool
	// Now is the wall clock; tests pin it.
	Now() time.Time
	// Run executes one allowlisted command. A non-zero exit is not an error:
	// it is returned in Output. An error means the command did not run.
	Run(ctx context.Context, id CommandID) (Output, error)
	// ReadFile reads an allowlisted file (Linux).
	ReadFile(path string) ([]byte, error)
	// Glob lists allowlisted files matching a pattern, sorted (Linux).
	Glob(pattern string) ([]string, error)
	// Exists reports whether an allowlisted path exists (Linux).
	Exists(path string) bool
	// RegDWORD reads an allowlisted HKEY_LOCAL_MACHINE DWORD value (Windows).
	RegDWORD(key, name string) (uint32, error)
	// RegString reads an allowlisted HKEY_LOCAL_MACHINE string value (Windows).
	RegString(key, name string) (string, error)
	// RegKeyExists reports whether an allowlisted HKEY_LOCAL_MACHINE key
	// exists (Windows).
	RegKeyExists(key string) (bool, error)
	// LocalAdministrators lists the built-in Administrators group (Windows).
	LocalAdministrators() ([]GroupMember, error)
	// LocalAccountPolicy reads the password and lockout policy of the local
	// account database (Windows).
	LocalAccountPolicy() (AccountPolicy, error)
}
