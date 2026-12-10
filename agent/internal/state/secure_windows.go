//go:build windows

package state

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// DefaultDir is where the agent keeps its state when none is given.
func DefaultDir() string {
	return filepath.Join(programData(), "M365-Assess", "Agent")
}

// DefaultConfigPath is the operator configuration file read when none is given.
func DefaultConfigPath() string {
	return filepath.Join(programData(), "M365-Assess", "Agent", "config.json")
}

func programData() string {
	if dir, err := windows.KnownFolderPath(windows.FOLDERID_ProgramData, 0); err == nil && dir != "" {
		return dir
	}
	return `C:\ProgramData`
}

// restrictedSDDL builds a protected DACL granting full control to SYSTEM and
// to the built-in Administrators group, and to no one else. "P" blocks
// inheritance from the parent directory, which under ProgramData would
// otherwise let every user read the file.
//
// An elevated process is not named in the list: it reaches the file through
// the Administrators group, and naming the person who enrolled would leave a
// personal account able to change a file the service (SYSTEM) must trust.
// Only an unelevated process, which has no other way in, adds its own account;
// that is a developer running against a directory of their own.
func restrictedSDDL(inheritable bool) (string, error) {
	flags := ""
	if inheritable {
		flags = "OICI"
	}
	sddl := fmt.Sprintf("D:PAI(A;%s;FA;;;SY)(A;%s;FA;;;BA)", flags, flags)
	token := windows.GetCurrentProcessToken()
	if token.IsElevated() {
		return sddl, nil
	}
	user, err := token.GetTokenUser()
	if err != nil {
		return "", fmt.Errorf("state: current account: %w", err)
	}
	return sddl + fmt.Sprintf("(A;%s;FA;;;%s)", flags, user.User.Sid.String()), nil
}

// applyACL replaces the DACL on path with the restricted one.
func applyACL(path string, inheritable bool) error {
	sddl, err := restrictedSDDL(inheritable)
	if err != nil {
		return err
	}
	sd, err := windows.SecurityDescriptorFromString(sddl)
	if err != nil {
		return fmt.Errorf("state: building access control list: %w", err)
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		return fmt.Errorf("state: reading access control list: %w", err)
	}
	// An elevated process also hands ownership to the Administrators group.
	// Depending on policy an administrator's files are owned by the group or
	// by the person; fixing it here means the service, running as SYSTEM,
	// trusts what an administrator enrolled, and no personal account is left
	// owning the secret.
	info := windows.SECURITY_INFORMATION(windows.DACL_SECURITY_INFORMATION | windows.PROTECTED_DACL_SECURITY_INFORMATION)
	var owner *windows.SID
	if windows.GetCurrentProcessToken().IsElevated() {
		owner, err = windows.CreateWellKnownSid(windows.WinBuiltinAdministratorsSid)
		if err != nil {
			return fmt.Errorf("state: administrators group: %w", err)
		}
		info |= windows.OWNER_SECURITY_INFORMATION
	}
	if err := windows.SetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, info, owner, nil, dacl, nil); err != nil {
		return fmt.Errorf("state: restricting %s: %w", path, err)
	}
	return nil
}

// ensureDir creates the data directory with the restricted ACL if it does not
// exist. An existing directory keeps its ACL: the agent does not re-permission
// a directory it did not create. The state file is restricted on its own.
func ensureDir(dir string) error {
	if _, err := os.Stat(dir); err == nil {
		return verifyTrusted(dir)
	} else if !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("state: checking %s: %w", dir, err)
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("state: creating %s: %w", dir, err)
	}
	return applyACL(dir, true)
}

// createSecure creates an empty temporary file in dir and restricts its ACL
// before returning it, so nothing is written while others could read it.
func createSecure(dir string) (*os.File, error) {
	f, err := os.CreateTemp(dir, ".state-*")
	if err != nil {
		return nil, fmt.Errorf("state: creating file in %s: %w", dir, err)
	}
	if err := applyACL(f.Name(), false); err != nil {
		f.Close()
		os.Remove(f.Name())
		return nil, err
	}
	return f, nil
}

// reBroadACE matches an allow entry for a principal that must never read the
// secret: Everyone, Authenticated Users, Users, INTERACTIVE, Anonymous, Guests.
var reBroadACE = regexp.MustCompile(`\(A;[^;)]*;[^;)]*;[^;)]*;[^;)]*;(WD|AU|BU|IU|AN|BG)\)`)

// verifySecure refuses a state file whose ACL grants access to a broad group
// such as Users or Everyone.
func verifySecure(path string) error {
	if _, err := os.Stat(path); err != nil {
		return err
	}
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return fmt.Errorf("state: reading the access control list of %s: %w", path, err)
	}
	sddl := sd.String()
	if strings.Contains(sddl, "NO_ACCESS_CONTROL") {
		return fmt.Errorf("state: %s has no access control list; it holds the device secret and must be restricted", path)
	}
	if m := reBroadACE.FindStringSubmatch(sddl); m != nil {
		return fmt.Errorf("state: %s is accessible to a broad group (%s); it holds the device secret and must be restricted to SYSTEM and Administrators", path, m[1])
	}
	return nil
}

// writeRights are the access rights that let an account change or replace a
// file: write and append data, delete, change permissions, take ownership,
// and the generic rights that include them.
const writeRights = 0x2 | 0x4 | windows.DELETE | windows.WRITE_DAC | windows.WRITE_OWNER |
	windows.GENERIC_WRITE | windows.GENERIC_ALL

// trustedSID reports whether sid is SYSTEM, the built-in Administrators group
// or the account this process runs as.
func trustedSID(sid *windows.SID) bool {
	if sid == nil {
		return false
	}
	if sid.IsWellKnown(windows.WinLocalSystemSid) || sid.IsWellKnown(windows.WinBuiltinAdministratorsSid) {
		return true
	}
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	return err == nil && windows.EqualSid(sid, user.User.Sid)
}

// verifyTrusted refuses a file or directory owned by an account other than
// SYSTEM, Administrators or the one the agent runs as, and a file that any
// other account is allowed to change.
//
// Every user may create folders under ProgramData. Without the owner check, a
// standard user could create the agent's folder before the agent is installed
// and leave a configuration or state file in it for the service to trust.
func verifyTrusted(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return fmt.Errorf("state: reading the security descriptor of %s: %w", path, err)
	}
	owner, _, err := sd.Owner()
	if err != nil {
		return fmt.Errorf("state: reading the owner of %s: %w", path, err)
	}
	if !trustedSID(owner) {
		return fmt.Errorf("state: %s is owned by %s; it must be owned by SYSTEM, Administrators or the account the agent runs as (as an administrator: icacls \"%s\" /setowner *S-1-5-32-544)", path, owner.String(), path)
	}
	if info.IsDir() {
		return nil
	}
	dacl, _, err := sd.DACL()
	if err != nil || dacl == nil {
		return fmt.Errorf("state: %s has no access control list, so any account can change it", path)
	}
	for i := uint32(0); i < uint32(dacl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err := windows.GetAce(dacl, i, &ace); err != nil {
			return fmt.Errorf("state: reading the access control list of %s: %w", path, err)
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE || ace.Header.AceFlags&windows.INHERIT_ONLY_ACE != 0 {
			continue
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		if !trustedSID(sid) && ace.Mask&writeRights != 0 {
			return fmt.Errorf("state: %s can be changed by %s; only SYSTEM and Administrators may have write access", path, sid.String())
		}
	}
	return nil
}
