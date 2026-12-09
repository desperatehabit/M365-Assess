//go:build windows

package probe

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

type windowsHost struct{}

// NewHost returns the Host for the machine the agent runs on.
func NewHost() Host { return windowsHost{} }

func (windowsHost) OS() string     { return OSWindows }
func (windowsHost) Now() time.Time { return time.Now() }

func (windowsHost) Elevated() bool {
	return windows.GetCurrentProcessToken().IsElevated()
}

// resolveWindowsExe maps the one allowlisted Windows executable to its fixed
// location under the system directory. PATH is never consulted.
func resolveWindowsExe(exe string) (string, error) {
	if exe != "powershell.exe" {
		return "", fmt.Errorf("%w: executable %q", ErrNotAllowed, exe)
	}
	sysDir, err := windows.GetSystemDirectory()
	if err != nil {
		return "", fmt.Errorf("probe: system directory: %w", err)
	}
	full := filepath.Join(sysDir, "WindowsPowerShell", "v1.0", exe)
	if _, err := os.Stat(full); err != nil {
		return "", fmt.Errorf("%w: %s", ErrNotFound, full)
	}
	return full, nil
}

func (windowsHost) Run(ctx context.Context, id CommandID) (Output, error) {
	return runAllowed(ctx, OSWindows, id, resolveWindowsExe, os.Environ(), func(c *exec.Cmd) {
		c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	})
}

func (windowsHost) ReadFile(string) ([]byte, error) { return nil, ErrUnsupported }
func (windowsHost) Glob(string) ([]string, error)   { return nil, ErrUnsupported }
func (windowsHost) Exists(string) bool              { return false }

func mapRegistryError(err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, registry.ErrNotExist):
		return fmt.Errorf("%w: %v", ErrNotFound, err)
	case errors.Is(err, windows.ERROR_ACCESS_DENIED):
		return fmt.Errorf("%w: %v", ErrPermission, err)
	default:
		return err
	}
}

// openKey opens an allowlisted HKEY_LOCAL_MACHINE key for reading values only,
// in the 64-bit view.
func openKey(key string) (registry.Key, error) {
	if !RegistryAllowed(key) {
		return 0, fmt.Errorf("%w: registry key %q", ErrNotAllowed, key)
	}
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, key, registry.QUERY_VALUE|registry.WOW64_64KEY)
	return k, mapRegistryError(err)
}

func (windowsHost) RegDWORD(key, name string) (uint32, error) {
	k, err := openKey(key)
	if err != nil {
		return 0, err
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue(name)
	if err != nil {
		return 0, mapRegistryError(err)
	}
	return uint32(v), nil
}

func (windowsHost) RegString(key, name string) (string, error) {
	k, err := openKey(key)
	if err != nil {
		return "", err
	}
	defer k.Close()
	v, _, err := k.GetStringValue(name)
	return v, mapRegistryError(err)
}

func (windowsHost) RegKeyExists(key string) (bool, error) {
	k, err := openKey(key)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return false, nil
		}
		return false, err
	}
	k.Close()
	return true, nil
}

var (
	modNetapi32                 = windows.NewLazySystemDLL("netapi32.dll")
	procNetLocalGroupGetMembers = modNetapi32.NewProc("NetLocalGroupGetMembers")
)

// localGroupMembersInfo2 mirrors LOCALGROUP_MEMBERS_INFO_2.
type localGroupMembersInfo2 struct {
	sid           *windows.SID
	sidUsage      uint32
	domainAndName *uint16
}

const maxPreferredLength = 0xFFFFFFFF

func memberType(sidUsage uint32) string {
	switch sidUsage {
	case windows.SidTypeUser:
		return MemberUser
	case windows.SidTypeGroup, windows.SidTypeAlias:
		return MemberGroup
	case windows.SidTypeWellKnownGroup:
		return MemberWellKnown
	case windows.SidTypeDeletedAccount:
		return MemberDeleted
	case windows.SidTypeComputer:
		return MemberComputer
	default:
		return MemberUnknown
	}
}

// LocalAdministrators lists the members of the built-in Administrators group.
// The group is found by its well-known SID, so a localised group name does not
// matter, and members whose SID no longer resolves are still returned.
func (windowsHost) LocalAdministrators() ([]GroupMember, error) {
	adminSID, err := windows.CreateWellKnownSid(windows.WinBuiltinAdministratorsSid)
	if err != nil {
		return nil, fmt.Errorf("probe: administrators SID: %w", err)
	}
	groupName, _, _, err := adminSID.LookupAccount("")
	if err != nil {
		return nil, fmt.Errorf("probe: administrators group name: %w", err)
	}
	groupNamePtr, err := windows.UTF16PtrFromString(groupName)
	if err != nil {
		return nil, err
	}

	var (
		buf          *byte
		entriesRead  uint32
		totalEntries uint32
	)
	status, _, _ := procNetLocalGroupGetMembers.Call(
		0,
		uintptr(unsafe.Pointer(groupNamePtr)),
		2,
		uintptr(unsafe.Pointer(&buf)),
		maxPreferredLength,
		uintptr(unsafe.Pointer(&entriesRead)),
		uintptr(unsafe.Pointer(&totalEntries)),
		0,
	)
	if buf != nil {
		defer windows.NetApiBufferFree(buf)
	}
	if status != 0 {
		return nil, mapRegistryError(fmt.Errorf("probe: NetLocalGroupGetMembers: %w", syscall.Errno(status)))
	}

	entries := unsafe.Slice((*localGroupMembersInfo2)(unsafe.Pointer(buf)), int(entriesRead))
	members := make([]GroupMember, 0, len(entries))
	for _, e := range entries {
		m := GroupMember{Type: memberType(e.sidUsage)}
		if e.sid != nil {
			m.SID = e.sid.String()
		}
		if e.domainAndName != nil {
			m.Name = windows.UTF16PtrToString(e.domainAndName)
		}
		members = append(members, m)
	}
	return members, nil
}
