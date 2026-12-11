package checks

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
)

// All fixtures here are invented. No value comes from a real machine.

// stockSudoers is the shape of a distribution's default /etc/sudoers.
const stockSudoers = `#
# This file MUST be edited with the 'visudo' command as root.
#
Defaults	env_reset
Defaults	mail_badpass
Defaults	secure_path="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
Defaults	use_pty

# User privilege specification
root	ALL=(ALL:ALL) ALL

# Members of the admin group may gain root privileges
%admin ALL=(ALL) ALL
%sudo	ALL=(ALL:ALL) ALL

# See sudoers(5) for more information on "@include" directives:
@includedir /etc/sudoers.d
`

func TestBroadNoPasswd(t *testing.T) {
	cases := []struct {
		commands string
		want     bool
	}{
		{"(ALL) NOPASSWD: ALL", true},
		{"(ALL:ALL) NOPASSWD:ALL", true},
		{"NOPASSWD: ALL", true},
		{" (ALL)  NOPASSWD :  ALL ", true},
		{"(ALL) NOPASSWD: SETENV: ALL", true},
		{"(ALL) SETENV: NOPASSWD: ALL", true},
		{"(ALL) NOPASSWD: ALL, !/usr/bin/su", true},
		{"(ALL) NOPASSWD: /usr/bin/systemctl, ALL", true},            // the tag carries to later commands
		{"(ALL) NOPASSWD: /usr/bin/systemctl, (root) ALL", true},     // and across a change of run-as user
		{"(ALL) ALL : backuphost = (ALL) NOPASSWD: ALL", true},       // a second host specification
		{"(ALL) NOPASSWD: ALL : backuphost = (ALL) ALL", true},       // the first of two
		{"(ALL) /usr/bin/env PATH=/usr/bin, NOPASSWD: ALL", true},    // "=" inside a command argument
		{"(ALL) ALL", false},
		{"(ALL:ALL) ALL", false},
		{"(root) NOPASSWD: /usr/bin/rsync", false},
		{"(ALL) NOPASSWD: /usr/bin/systemctl restart app, /usr/bin/journalctl", false},
		{"(ALL) NOPASSWD: /usr/bin/systemctl, PASSWD: ALL", false},   // PASSWD: turns the tag off again
		{"(ALL) PASSWD: ALL", false},
		{"(ALL) NOPASSWD: ALLOWED_COMMANDS", false},                  // an alias is not expanded
		{"(ALL) NOEXEC: ALL", false},
		{"(ALL) ALL : backuphost = (ALL) ALL", false},
		{"", false},
	}
	for _, tc := range cases {
		if got := broadNoPasswd(tc.commands); got != tc.want {
			t.Errorf("broadNoPasswd(%q) = %v, want %v", tc.commands, got, tc.want)
		}
	}
}

func TestParseSudoers(t *testing.T) {
	dir := func(p string) sudoersInclude { return sudoersInclude{directory: true, path: p} }
	file := func(p string) sudoersInclude { return sudoersInclude{path: p} }
	cases := []struct {
		name, content string
		want          sudoersRules
	}{
		{"empty file", "", sudoersRules{}},
		{"distribution default", stockSudoers, sudoersRules{rules: 3, includes: []sudoersInclude{dir("/etc/sudoers.d")}}},
		{"password-less sudo for one user", "deploy ALL=(ALL) NOPASSWD: ALL\n", sudoersRules{rules: 1, broadNoPasswd: 1}},
		{"password-less sudo for a group, no space", "%wheel\tALL=(ALL)\tNOPASSWD:ALL\n", sudoersRules{rules: 1, broadNoPasswd: 1}},
		{"password-less sudo for everyone", "ALL ALL=(ALL) NOPASSWD: ALL\n", sudoersRules{rules: 1, broadNoPasswd: 1}},
		{"password-less sudo for a numeric user ID", "#1001 ALL=(ALL) NOPASSWD: ALL\n", sudoersRules{rules: 1, broadNoPasswd: 1}},
		{"password-less sudo for a numeric group ID", "%#1001 ALL=(ALL) NOPASSWD: ALL\n", sudoersRules{rules: 1, broadNoPasswd: 1}},
		{"password-less for one command only", "backup ALL=(root) NOPASSWD: /usr/bin/rsync\n", sudoersRules{rules: 1}},
		{"a commented-out rule is not a rule", "# deploy ALL=(ALL) NOPASSWD: ALL\n#deploy ALL=(ALL) NOPASSWD: ALL\n", sudoersRules{}},
		{"a trailing comment is ignored", "deploy ALL=(ALL) NOPASSWD: ALL # until the migration is done\n", sudoersRules{rules: 1, broadNoPasswd: 1}},
		{"a rule continued over two lines", "deploy ALL=(ALL) \\\n    NOPASSWD: ALL\n", sudoersRules{rules: 1, broadNoPasswd: 1}},
		{"windows line endings", "deploy ALL=(ALL) NOPASSWD: ALL\r\nops ALL=(ALL) ALL\r\n", sudoersRules{rules: 2, broadNoPasswd: 1}},
		{"aliases are not rules", strings.Join([]string{
			"User_Alias OPERATORS = alice, bob",
			"Runas_Alias SERVICE = www-data",
			"Host_Alias WEB = web1, web2",
			"Cmnd_Alias RESTART = /usr/bin/systemctl restart app",
			"OPERATORS WEB=(SERVICE) NOPASSWD: RESTART",
		}, "\n"), sudoersRules{rules: 1}},
		{"defaults that turn the password prompt off", strings.Join([]string{
			"Defaults !authenticate",
			"Defaults:deploy !authenticate",
			"Defaults authenticate",
			"Defaults env_keep += \"LANG\"",
		}, "\n"), sudoersRules{noAuthenticate: 2}},
		{"several rules, two of them broad", strings.Join([]string{
			"root ALL=(ALL:ALL) ALL",
			"deploy ALL=(ALL) NOPASSWD: ALL",
			"%ops ALL=(ALL) NOPASSWD: /usr/bin/systemctl",
			"ci ALL=NOPASSWD: ALL",
		}, "\n"), sudoersRules{rules: 4, broadNoPasswd: 2}},
		{"include directives, current and legacy spelling", strings.Join([]string{
			"@include /etc/sudoers.d/extra",
			"#include /etc/sudoers.d/legacy",
			"@includedir \"/etc/sudoers.d\"",
			"#includedir /etc/sudoers.d",
			"## includedir is described in sudoers(5)",
			"#includes are read in lexical order",
			"# include nothing here",
		}, "\n"), sudoersRules{includes: []sudoersInclude{
			file("/etc/sudoers.d/extra"), file("/etc/sudoers.d/legacy"), dir("/etc/sudoers.d"), dir("/etc/sudoers.d"),
		}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := parseSudoers(tc.content)
			if !reflect.DeepEqual(got, tc.want) {
				t.Errorf("parseSudoers = %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestReadSudoers(t *testing.T) {
	cases := []struct {
		name string
		host func() *probetest.Host
		want sudoersFindings
	}{
		{"sudo not installed", func() *probetest.Host { return probetest.Linux() }, sudoersFindings{}},
		{"default file, empty drop-in directory", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSudoers, stockSudoers)
		}, sudoersFindings{installed: true, filesRead: 1, rules: 3}},
		{"drop-in files are read, the ones sudo skips are not", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSudoers, stockSudoers).
				SetFile("/etc/sudoers.d/90-cloud-users", "deploy ALL=(ALL) NOPASSWD: ALL\n").
				SetFile("/etc/sudoers.d/README", "# drop-in files go here\n").
				SetFile("/etc/sudoers.d/old.bak", "former ALL=(ALL) NOPASSWD: ALL\n").
				SetFile("/etc/sudoers.d/editing~", "former ALL=(ALL) NOPASSWD: ALL\n")
		}, sudoersFindings{installed: true, filesRead: 3, rules: 4, broadNoPasswd: 1}},
		{"main file refused", func() *probetest.Host {
			h := probetest.Linux()
			h.FileErrors[probe.PathSudoers] = probe.ErrPermission
			return h
		}, sudoersFindings{installed: true, filesNotRead: 1, needsElevation: true}},
		{"a drop-in file refused", func() *probetest.Host {
			h := probetest.Linux().SetFile(probe.PathSudoers, stockSudoers).SetFile("/etc/sudoers.d/10-ops", "")
			h.FileErrors["/etc/sudoers.d/10-ops"] = probe.ErrPermission
			return h
		}, sudoersFindings{installed: true, filesRead: 1, filesNotRead: 1, needsElevation: true, rules: 3}},
		{"an include outside the allowlist is not followed", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSudoers, "root ALL=(ALL) ALL\n@include /etc/shadow\n@includedir /usr/local/etc/sudoers.d\n")
		}, sudoersFindings{installed: true, filesRead: 1, filesNotRead: 2, rules: 1}},
		{"relative includes resolve beside the including file", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSudoers, "@includedir sudoers.d\n").
				SetFile("/etc/sudoers.d/ops", "@include extra\n%ops ALL=(ALL) ALL\n").
				SetFile("/etc/sudoers.d/extra", "ci ALL=(ALL) NOPASSWD: ALL\n")
		}, sudoersFindings{installed: true, filesRead: 3, rules: 2, broadNoPasswd: 1}},
		{"a host-name escape is not expanded", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSudoers, "@include /etc/sudoers.d/%h\n")
		}, sudoersFindings{installed: true, filesRead: 1, filesNotRead: 1}},
		{"a file that includes itself is read once", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSudoers, "@include /etc/sudoers\nroot ALL=(ALL) ALL\n")
		}, sudoersFindings{installed: true, filesRead: 1, rules: 1}},
		{"includes nested too deeply are counted as not read", func() *probetest.Host {
			h := probetest.Linux().SetFile(probe.PathSudoers, "@include /etc/sudoers.d/a\n")
			for _, link := range [][2]string{{"a", "b"}, {"b", "c"}, {"c", "d"}, {"d", "e"}, {"e", "f"}} {
				h.SetFile("/etc/sudoers.d/"+link[0], "@include /etc/sudoers.d/"+link[1]+"\n")
			}
			return h.SetFile("/etc/sudoers.d/f", "ci ALL=(ALL) NOPASSWD: ALL\n")
		}, sudoersFindings{installed: true, filesRead: 5, filesNotRead: 1}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := readSudoers(tc.host()); got != tc.want {
				t.Errorf("readSudoers = %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestAuditdSudoers(t *testing.T) {
	audited := func() *probetest.Host {
		return unit(systemd(), "auditd.service", "loaded", "active", "enabled")
	}
	cases := []struct {
		name           string
		host           func() *probetest.Host
		want           Status
		needsElevation bool
		contains       []string
	}{
		{"no broad rule", func() *probetest.Host {
			return audited().SetFile(probe.PathSudoers, stockSudoers)
		}, StatusPass, false, []string{"auditd running, enabled at boot, no NOPASSWD: ALL rule in sudoers"}},
		{"sudo not installed", audited, StatusPass, false, []string{"auditd running, enabled at boot"}},
		{"one broad rule in a drop-in file", func() *probetest.Host {
			return audited().SetFile(probe.PathSudoers, stockSudoers).
				SetFile("/etc/sudoers.d/90-cloud-users", "deploy ALL=(ALL) NOPASSWD: ALL\n")
		}, StatusWarning, false, []string{"1 sudoers entry grants every command without a password"}},
		{"broad rules and a default that skips the password", func() *probetest.Host {
			return audited().SetFile(probe.PathSudoers, stockSudoers+"deploy ALL=(ALL) NOPASSWD: ALL\nDefaults:ci !authenticate\n").
				SetFile("/etc/sudoers.d/ops", "%ops ALL=(ALL) NOPASSWD: ALL\n")
		}, StatusWarning, false, []string{"3 sudoers entries grant every command without a password"}},
		{"sudoers refused to an unprivileged agent", func() *probetest.Host {
			h := audited()
			h.FileErrors[probe.PathSudoers] = probe.ErrPermission
			return h
		}, StatusUnknown, true, []string{"sudoers not fully read (1 file not read)"}},
		{"sudoers refused to an elevated agent", func() *probetest.Host {
			h := audited().SetCommand(probe.CmdAuditctlList, "-w /etc/sudoers -p wa -k scope\n")
			h.FileErrors[probe.PathSudoers] = probe.ErrPermission
			h.IsElevated = true
			return h
		}, StatusUnknown, false, []string{"1 audit rule loaded", "sudoers not fully read"}},
		{"a broad rule that was read is reported even if another file was not", func() *probetest.Host {
			h := audited().SetFile(probe.PathSudoers, stockSudoers+"deploy ALL=(ALL) NOPASSWD: ALL\n").SetFile("/etc/sudoers.d/ops", "")
			h.FileErrors["/etc/sudoers.d/ops"] = probe.ErrPermission
			return h
		}, StatusWarning, false, []string{"1 sudoers entry grants"}},
		{"a warning outranks an unread sudoers", func() *probetest.Host {
			h := unit(systemd(), "auditd.service", "loaded", "active", "disabled")
			h.FileErrors[probe.PathSudoers] = probe.ErrPermission
			return h
		}, StatusWarning, false, []string{"not enabled at boot", "sudoers not fully read"}},
		{"auditd stopped is a failure whatever sudoers says", func() *probetest.Host {
			return unit(systemd(), "auditd.service", "loaded", "inactive", "enabled").
				SetFile(probe.PathSudoers, "deploy ALL=(ALL) NOPASSWD: ALL\n")
		}, StatusFail, false, []string{"not running (inactive)"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := run(t, tc.host(), "LNX-AUDIT-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if r.NeedsElevation != tc.needsElevation {
				t.Errorf("NeedsElevation = %v, want %v", r.NeedsElevation, tc.needsElevation)
			}
		})
	}

	t.Run("evidence holds counts, never names", func(t *testing.T) {
		h := audited().SetFile(probe.PathSudoers, stockSudoers+"deploy ALL=(ALL) NOPASSWD: ALL\n").
			SetFile("/etc/sudoers.d/ops", "%operators ALL=(ALL) NOPASSWD: /usr/bin/systemctl\n")
		r := run(t, h, "LNX-AUDIT-001", Options{})
		for key, want := range map[string]any{
			"sudoInstalled": true, "sudoersFilesRead": 2, "sudoersFilesNotRead": 0, "sudoersRules": 5,
			"sudoersNoPasswdAllRules": 1, "sudoersNoAuthenticateDefaults": 0,
		} {
			if r.Raw[key] != want {
				t.Errorf("raw[%q] = %v, want %v", key, r.Raw[key], want)
			}
		}
		encoded, err := json.Marshal(r.Raw)
		if err != nil {
			t.Fatal(err)
		}
		reported := string(encoded) + " | " + r.Summary + " | " + r.CurrentValue
		for _, name := range []string{"deploy", "operators", "systemctl", "admin", "root"} {
			if strings.Contains(reported, name) {
				t.Errorf("the result names %q; sudoers evidence must be counts only: %s", name, reported)
			}
		}
	})

	t.Run("no sudoers evidence without a sudoers file", func(t *testing.T) {
		r := run(t, audited(), "LNX-AUDIT-001", Options{})
		if r.Raw["sudoInstalled"] != false {
			t.Errorf("sudoInstalled = %v, want false", r.Raw["sudoInstalled"])
		}
		for _, key := range []string{"sudoersFilesRead", "sudoersRules", "sudoersNoPasswdAllRules"} {
			if _, ok := r.Raw[key]; ok {
				t.Errorf("raw[%q] is set on a host without sudo", key)
			}
		}
	})
}
