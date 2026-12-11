// Package probetest provides a scripted probe.Host for tests. Nothing in it
// touches the machine the tests run on.
package probetest

import (
	"context"
	"fmt"
	"path"
	"sort"
	"strings"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// CommandResult is the scripted outcome of one command.
type CommandResult struct {
	Stdout   string
	ExitCode int
	Err      error
}

// Host is a probe.Host whose every answer is supplied by the test. Anything
// not supplied reports probe.ErrNotFound, as a machine without it would.
type Host struct {
	HostOS      string
	IsElevated  bool
	Time        time.Time
	Commands    map[probe.CommandID]CommandResult
	Files       map[string]string
	FileErrors  map[string]error
	DWORDs      map[string]uint32
	Strings     map[string]string
	Keys        map[string]bool
	RegErrors   map[string]error
	Admins      []probe.GroupMember
	AdminsError error
	// AccountPolicy is returned by LocalAccountPolicy when set; otherwise the
	// call reports AccountPolicyError, or probe.ErrNotFound when that is nil.
	AccountPolicy      *probe.AccountPolicy
	AccountPolicyError error

	// Ran records the command IDs requested, in order.
	Ran []probe.CommandID
}

var _ probe.Host = (*Host)(nil)

// Windows returns an empty fake Windows host with a fixed clock.
func Windows() *Host { return newHost(probe.OSWindows) }

// Linux returns an empty fake Linux host with a fixed clock.
func Linux() *Host { return newHost(probe.OSLinux) }

// MacOS returns an empty fake macOS host with a fixed clock.
func MacOS() *Host { return newHost(probe.OSMacOS) }

func newHost(hostOS string) *Host {
	return &Host{
		HostOS:     hostOS,
		Time:       time.Date(2026, 12, 9, 18, 0, 0, 0, time.UTC),
		Commands:   map[probe.CommandID]CommandResult{},
		Files:      map[string]string{},
		FileErrors: map[string]error{},
		DWORDs:     map[string]uint32{},
		Strings:    map[string]string{},
		Keys:       map[string]bool{},
		RegErrors:  map[string]error{},
	}
}

// RegName builds the map key for a registry value.
func RegName(key, name string) string { return strings.ToLower(key + `\\` + name) }

// SetDWORD scripts a registry DWORD value.
func (h *Host) SetDWORD(key, name string, value uint32) *Host {
	h.DWORDs[RegName(key, name)] = value
	return h
}

// SetString scripts a registry string value.
func (h *Host) SetString(key, name, value string) *Host {
	h.Strings[RegName(key, name)] = value
	return h
}

// SetCommand scripts a command that exits 0 with the given stdout.
func (h *Host) SetCommand(id probe.CommandID, stdout string) *Host {
	h.Commands[id] = CommandResult{Stdout: stdout}
	return h
}

// SetFile scripts a readable file.
func (h *Host) SetFile(name, content string) *Host {
	h.Files[name] = content
	return h
}

func (h *Host) OS() string     { return h.HostOS }
func (h *Host) Elevated() bool { return h.IsElevated }
func (h *Host) Now() time.Time { return h.Time }

func (h *Host) Run(_ context.Context, id probe.CommandID) (probe.Output, error) {
	h.Ran = append(h.Ran, id)
	cmd, ok := probe.Lookup(id)
	if !ok {
		return probe.Output{}, fmt.Errorf("%w: command %q", probe.ErrNotAllowed, id)
	}
	if cmd.OS != h.HostOS {
		return probe.Output{}, fmt.Errorf("%w: command %q", probe.ErrUnsupported, id)
	}
	res, ok := h.Commands[id]
	if !ok {
		return probe.Output{}, fmt.Errorf("%w: executable %q", probe.ErrNotFound, cmd.Exe)
	}
	if res.Err != nil {
		return probe.Output{}, res.Err
	}
	return probe.Output{Stdout: res.Stdout, ExitCode: res.ExitCode}, nil
}

func (h *Host) ReadFile(name string) ([]byte, error) {
	if !probe.FileAllowed(name) {
		return nil, fmt.Errorf("%w: file %q", probe.ErrNotAllowed, name)
	}
	if err, ok := h.FileErrors[name]; ok {
		return nil, err
	}
	content, ok := h.Files[name]
	if !ok {
		return nil, fmt.Errorf("%w: %s", probe.ErrNotFound, name)
	}
	return []byte(content), nil
}

func (h *Host) Glob(pattern string) ([]string, error) {
	if !probe.GlobAllowed(pattern) {
		return nil, fmt.Errorf("%w: pattern %q", probe.ErrNotAllowed, pattern)
	}
	var matches []string
	for name := range h.Files {
		if ok, _ := path.Match(pattern, name); ok {
			matches = append(matches, name)
		}
	}
	sort.Strings(matches)
	return matches, nil
}

func (h *Host) Exists(name string) bool {
	if !probe.FileAllowed(name) {
		return false
	}
	_, ok := h.Files[name]
	return ok
}

func (h *Host) regErr(key string) error {
	if !probe.RegistryAllowed(key) {
		return fmt.Errorf("%w: registry key %q", probe.ErrNotAllowed, key)
	}
	if err, ok := h.RegErrors[strings.ToLower(key)]; ok {
		return err
	}
	return nil
}

func (h *Host) RegDWORD(key, name string) (uint32, error) {
	if err := h.regErr(key); err != nil {
		return 0, err
	}
	v, ok := h.DWORDs[RegName(key, name)]
	if !ok {
		return 0, fmt.Errorf("%w: %s\\%s", probe.ErrNotFound, key, name)
	}
	return v, nil
}

func (h *Host) RegString(key, name string) (string, error) {
	if err := h.regErr(key); err != nil {
		return "", err
	}
	v, ok := h.Strings[RegName(key, name)]
	if !ok {
		return "", fmt.Errorf("%w: %s\\%s", probe.ErrNotFound, key, name)
	}
	return v, nil
}

func (h *Host) RegKeyExists(key string) (bool, error) {
	if err := h.regErr(key); err != nil {
		return false, err
	}
	return h.Keys[strings.ToLower(key)], nil
}

func (h *Host) LocalAdministrators() ([]probe.GroupMember, error) {
	if h.AdminsError != nil {
		return nil, h.AdminsError
	}
	return h.Admins, nil
}

func (h *Host) LocalAccountPolicy() (probe.AccountPolicy, error) {
	if h.AccountPolicyError != nil {
		return probe.AccountPolicy{}, h.AccountPolicyError
	}
	if h.AccountPolicy == nil {
		return probe.AccountPolicy{}, fmt.Errorf("%w: account policy", probe.ErrNotFound)
	}
	return *h.AccountPolicy, nil
}
