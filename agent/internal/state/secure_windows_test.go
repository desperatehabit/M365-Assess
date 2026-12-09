//go:build windows

package state

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

// sddlOf returns the DACL of path in SDDL form.
func sddlOf(t *testing.T, path string) string {
	t.Helper()
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	return sd.String()
}

// setSDDL replaces the DACL of path.
func setSDDL(t *testing.T, path, sddl string) {
	t.Helper()
	sd, err := windows.SecurityDescriptorFromString(sddl)
	if err != nil {
		t.Fatal(err)
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		t.Fatal(err)
	}
	err = windows.SetNamedSecurityInfo(path, windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, dacl, nil)
	if err != nil {
		t.Fatal(err)
	}
}

func currentUserSID(t *testing.T) string {
	t.Helper()
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	return user.User.Sid.String()
}

func TestStateFileACLIsRestricted(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "agent")
	if err := Save(dir, sample()); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{Path(dir), dir} {
		sddl := sddlOf(t, path)
		if !strings.HasPrefix(sddl, "D:P") {
			t.Errorf("%s: DACL is not protected from inheritance: %s", path, sddl)
		}
		for _, broad := range []string{";WD)", ";AU)", ";BU)", ";IU)", ";AN)", ";BG)"} {
			if strings.Contains(sddl, broad) {
				t.Errorf("%s: DACL grants access to a broad group (%s): %s", path, broad, sddl)
			}
		}
		for _, need := range []string{";SY)", ";BA)"} {
			if !strings.Contains(sddl, need) {
				t.Errorf("%s: DACL does not grant %s: %s", path, need, sddl)
			}
		}
		// Elevated (an administrator enrolling, or the service): SYSTEM and
		// Administrators only, so the service trusts what the administrator
		// wrote. Unelevated: the account itself as well.
		want, named := 2, false
		if !windows.GetCurrentProcessToken().IsElevated() {
			want, named = 3, true
		}
		if aces := strings.Count(sddl, "(A;"); aces != want {
			t.Errorf("%s: DACL has %d allow entries, want %d: %s", path, aces, want, sddl)
		}
		if got := strings.Contains(sddl, ";"+currentUserSID(t)+")"); got != named && currentUserSID(t) != "S-1-5-18" {
			t.Errorf("%s: the current account named in the DACL = %v, want %v: %s", path, got, named, sddl)
		}
	}
}

// The path the service takes: an administrator enrols, then another trusted
// account (SYSTEM) loads the state. Anyone named in the file's DACL other than
// SYSTEM and Administrators would make that load refuse the file.
func TestStateWrittenElevatedNamesNoPersonalAccount(t *testing.T) {
	if !windows.GetCurrentProcessToken().IsElevated() {
		t.Skip("needs an elevated process; CI runs elevated")
	}
	dir := filepath.Join(t.TempDir(), "agent")
	if err := Save(dir, sample()); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{Path(dir), dir} {
		sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT,
			windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
		if err != nil {
			t.Fatal(err)
		}
		owner, _, err := sd.Owner()
		if err != nil {
			t.Fatal(err)
		}
		if !owner.IsWellKnown(windows.WinBuiltinAdministratorsSid) {
			t.Errorf("%s is owned by %s, want Administrators", path, owner)
		}
		if sddl := sd.String(); strings.Contains(sddl, "S-1-5-21-") {
			t.Errorf("%s names an account in its security descriptor: %s", path, sddl)
		}
	}
}

func TestStateFileIsRestrictedEvenInAnOpenDirectory(t *testing.T) {
	// An existing directory that every user can read must not make the
	// secret readable: the file carries its own protected ACL.
	dir := t.TempDir()
	setSDDL(t, dir, "D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+currentUserSID(t)+")(A;OICI;FR;;;BU)")
	if err := Save(dir, sample()); err != nil {
		t.Fatal(err)
	}
	if sddl := sddlOf(t, Path(dir)); strings.Contains(sddl, ";BU)") {
		t.Errorf("the state file inherited the Users entry from its directory: %s", sddl)
	}
	if !strings.Contains(sddlOf(t, dir), ";BU)") {
		t.Error("the agent re-permissioned a directory it did not create")
	}
	if _, err := Load(dir); err != nil {
		t.Errorf("Load: %v", err)
	}
}

func TestLoadRefusesAStateFileOthersCanRead(t *testing.T) {
	for name, extra := range map[string]string{
		"Users":               "(A;;FR;;;BU)",
		"Everyone":            "(A;;FR;;;WD)",
		"Authenticated Users": "(A;;FA;;;AU)",
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			if err := Save(dir, sample()); err != nil {
				t.Fatal(err)
			}
			setSDDL(t, Path(dir), "D:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;"+currentUserSID(t)+")"+extra)
			_, err := Load(dir)
			if err == nil {
				t.Fatal("a state file readable by a broad group was loaded")
			}
			if !strings.Contains(err.Error(), "broad group") {
				t.Errorf("error = %v", err)
			}
		})
	}
}

func TestTrustedSIDs(t *testing.T) {
	sid := func(s string) *windows.SID {
		t.Helper()
		parsed, err := windows.StringToSid(s)
		if err != nil {
			t.Fatal(err)
		}
		return parsed
	}
	for s, want := range map[string]bool{
		"S-1-5-18":             true,  // SYSTEM
		"S-1-5-32-544":         true,  // Administrators
		currentUserSID(t):      true,  // the account running the agent
		"S-1-5-32-545":         false, // Users
		"S-1-1-0":              false, // Everyone
		"S-1-5-11":             false, // Authenticated Users
		"S-1-5-21-1-2-3-1001":  false, // some other account
		"S-1-5-21-1-2-3-500":   false, // another machine's Administrator
		"S-1-5-80-956008885-1": false, // a service SID
	} {
		if got := trustedSID(sid(s)); got != want {
			t.Errorf("trustedSID(%s) = %v, want %v", s, got, want)
		}
	}
	if trustedSID(nil) {
		t.Error("a missing owner is trusted")
	}
}

func TestFilesOtherAccountsCanChangeAreRefused(t *testing.T) {
	file := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(file, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	me := currentUserSID(t)
	base := "D:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;" + me + ")"

	// Read access for everyone is fine: the configuration holds no secret.
	for _, readOnly := range []string{"", "(A;;0x1200a9;;;BU)", "(A;;FR;;;WD)", "(A;;FRFX;;;AU)"} {
		setSDDL(t, file, base+readOnly)
		if err := VerifyTrusted(file); err != nil {
			t.Errorf("DACL %q refused: %v", readOnly, err)
		}
	}
	// Any right that lets another account change the file is not.
	for _, writable := range []string{
		"(A;;0x1301bf;;;BU)", // modify
		"(A;;FA;;;WD)",       // full control
		"(A;;FW;;;AU)",       // write
		"(A;;0x1200ab;;;BU)", // read plus write data
		"(A;;0x1300a9;;;BU)", // read plus delete
		"(A;;0x1600a9;;;BU)", // read plus change permissions
		"(A;;FA;;;S-1-5-21-1-2-3-1001)",
	} {
		setSDDL(t, file, base+writable)
		err := VerifyTrusted(file)
		if err == nil || !strings.Contains(err.Error(), "can be changed by") {
			t.Errorf("DACL %q: err = %v", writable, err)
		}
	}

	// A directory is judged on its owner alone.
	if err := VerifyTrusted(t.TempDir()); err != nil {
		t.Errorf("own temporary directory refused: %v", err)
	}
	if err := VerifyTrusted(filepath.Join(t.TempDir(), "absent")); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("missing path: err = %v", err)
	}
}
