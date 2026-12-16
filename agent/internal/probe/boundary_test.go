package probe

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"testing"
)

// These tests hold the read-only boundary from ADR-0020. If one fails, the
// change that broke it needs a security review, not a relaxed test.

// allowedExecutables is every program the agent may start.
var allowedExecutables = map[string]string{
	"powershell.exe": OSWindows,
	"sshd":           OSLinux,
	"nft":            OSLinux,
	"apt-config":     OSLinux,
	"apt-get":        OSLinux,
	"auditctl":       OSLinux,
	"systemctl":      OSLinux,
	"ss":             OSLinux,
	"rustdesk":       OSLinux,
	"sw_vers":        OSMacOS,
	"ioreg":          OSMacOS,
	"fdesetup":       OSMacOS,
	"socketfilterfw": OSMacOS,
	"spctl":          OSMacOS,
	"profiles":       OSMacOS,
}

// crossPlatformExecutables are read-only tools approved on more than one OS.
var crossPlatformExecutables = map[string]map[string]bool{
	"meshagent": {OSLinux: true, OSMacOS: true},
}

// macOSArguments is the one argument list each macOS tool may be given. Every
// one of these tools can also change the system (fdesetup enable, spctl
// --master-disable, socketfilterfw --setglobalstate, profiles remove), so the
// whole argument list is pinned, not just its first word.
var macOSArguments = map[string]string{
	"sw_vers":        "",
	"ioreg":          "-rd1 -c IOPlatformExpertDevice",
	"fdesetup":       "status",
	"socketfilterfw": "--getglobalstate",
	"spctl":          "--status",
	"profiles":       "status -type enrollment",
	"meshagent":      "-nodeid",
}

// readOnlyCmdlets is every PowerShell cmdlet the scripts may call.
var readOnlyCmdlets = map[string]bool{
	"Get-CimInstance":        true,
	"Get-NetFirewallProfile": true,
	"Get-Service":            true,
	"Get-Command":            true,
	"Get-WBSummary":          true,
	"Select-Object":          true,
	"ForEach-Object":         true,
	"ConvertTo-Json":         true,
}

// reCmdlet matches every Verb-Noun shaped token. The one such token that is
// not a cmdlet is the date format string.
var reCmdlet = regexp.MustCompile(`[A-Za-z]+-[A-Za-z]+`)

const dateFormatToken = "yyyy-MM"

func TestAllowlistOnlyNamesKnownExecutables(t *testing.T) {
	for _, c := range Commands() {
		if osMap, ok := crossPlatformExecutables[c.Exe]; ok {
			if !osMap[c.OS] {
				t.Errorf("%s: %q is not approved on %s", c.ID, c.Exe, c.OS)
			}
		} else {
			wantOS, ok := allowedExecutables[c.Exe]
			if !ok {
				t.Errorf("%s runs %q, which is not an approved executable", c.ID, c.Exe)
				continue
			}
			if c.OS != wantOS {
				t.Errorf("%s: %q is a %s program but the command is marked %s", c.ID, c.Exe, wantOS, c.OS)
			}
		}
		if strings.ContainsAny(c.Exe, `/\`) {
			t.Errorf("%s: executable %q must be a bare name resolved against fixed directories", c.ID, c.Exe)
		}
		if c.Timeout <= 0 {
			t.Errorf("%s has no timeout", c.ID)
		}
		if strings.TrimSpace(c.Purpose) == "" {
			t.Errorf("%s has no stated purpose", c.ID)
		}
	}
}

func TestAllowlistHasNoShell(t *testing.T) {
	shells := []string{"sh", "bash", "dash", "zsh", "cmd.exe", "cmd", "pwsh", "pwsh.exe", "wscript.exe", "cscript.exe", "python", "python3", "perl"}
	for _, c := range Commands() {
		for _, shell := range shells {
			if strings.EqualFold(c.Exe, shell) {
				t.Errorf("%s runs the interpreter %q", c.ID, c.Exe)
			}
		}
	}
}

func TestPowerShellScriptsAreConstantAndReadOnly(t *testing.T) {
	forbidden := []string{
		`"`, "`", "Invoke-", "iex", "Start-", "Stop-", "Set-", "New-", "Remove-", "Add-", "Clear-", "Restart-",
		"Enable-", "Disable-", "Register-", "Out-File", "Export-", "Import-", "DownloadString", "DownloadFile",
		"http:", "https:", "Net.WebClient", "ScriptBlock", "-EncodedCommand", "-ExecutionPolicy", "$env:", "$args",
		"$input", "Read-Host", "&&", "||",
	}
	count := 0
	for _, c := range Commands() {
		if c.Exe != "powershell.exe" {
			continue
		}
		count++
		if len(c.Args) != 5 {
			t.Fatalf("%s: want 5 arguments, got %d", c.ID, len(c.Args))
		}
		wantPrefix := []string{"-NoLogo", "-NoProfile", "-NonInteractive", "-Command"}
		for i, want := range wantPrefix {
			if c.Args[i] != want {
				t.Errorf("%s: argument %d is %q, want %q", c.ID, i, c.Args[i], want)
			}
		}
		script := c.Args[4]
		if !strings.HasPrefix(script, psPrefix) || !strings.HasSuffix(script, psSuffix) {
			t.Errorf("%s: script is not wrapped in the standard error handler", c.ID)
		}
		for _, bad := range forbidden {
			if strings.Contains(script, bad) {
				t.Errorf("%s: script contains forbidden text %q", c.ID, bad)
			}
		}
		for _, cmdlet := range reCmdlet.FindAllString(script, -1) {
			if !readOnlyCmdlets[cmdlet] && cmdlet != dateFormatToken {
				t.Errorf("%s: script calls %s, which is not an approved read-only cmdlet", c.ID, cmdlet)
			}
		}
	}
	if count == 0 {
		t.Fatal("no PowerShell commands found; the test is not checking anything")
	}
}

func TestLinuxCommandsCannotChangeTheSystem(t *testing.T) {
	for _, c := range Commands() {
		if c.OS != OSLinux {
			continue
		}
		for _, arg := range c.Args {
			if strings.ContainsAny(arg, ";|&`$><\n") {
				t.Errorf("%s: argument %q contains shell syntax", c.ID, arg)
			}
		}
		switch c.Exe {
		case "systemctl":
			if c.Args[0] != "show" {
				t.Errorf("%s: systemctl may only be used with \"show\", not %q", c.ID, c.Args[0])
			}
		case "apt-get":
			if c.Args[0] != "-s" {
				t.Errorf("%s: apt-get must run in simulation mode (-s first)", c.ID)
			}
			joined := strings.Join(c.Args, " ")
			for _, need := range []string{"Debug::NoLocking=true", "Dir::Cache::pkgcache=", "Dir::Cache::srcpkgcache="} {
				if !strings.Contains(joined, need) {
					t.Errorf("%s: apt-get is missing %q, which keeps the simulation from writing", c.ID, need)
				}
			}
			for _, arg := range c.Args {
				switch arg {
				case "install", "remove", "purge", "update", "dist-upgrade", "full-upgrade", "autoremove", "clean", "-y", "--yes":
					t.Errorf("%s: apt-get argument %q is not allowed", c.ID, arg)
				}
			}
		case "apt-config":
			if len(c.Args) != 1 || c.Args[0] != "dump" {
				t.Errorf("%s: apt-config may only run \"dump\"", c.ID)
			}
		case "nft":
			if strings.Join(c.Args, " ") != "list ruleset" {
				t.Errorf("%s: nft may only run \"list ruleset\"", c.ID)
			}
		case "auditctl":
			if strings.Join(c.Args, " ") != "-l" {
				t.Errorf("%s: auditctl may only run \"-l\"", c.ID)
			}
		case "sshd":
			if strings.Join(c.Args, " ") != "-T" {
				t.Errorf("%s: sshd may only run \"-T\"", c.ID)
			}
		case "ss":
			// Listing only. -K (kill sockets), -D (dump to a file), -F (read
			// a filter file) and -p (walk every process) stay out.
			if strings.Join(c.Args, " ") != "-H -l -n -t -u" {
				t.Errorf("%s: ss may only run \"-H -l -n -t -u\"", c.ID)
			}
		case "meshagent":
			if strings.Join(c.Args, " ") != "-nodeid" {
				t.Errorf("%s: meshagent may only run \"-nodeid\"", c.ID)
			}
		case "rustdesk":
			if strings.Join(c.Args, " ") != "--get-id" {
				t.Errorf("%s: rustdesk may only run \"--get-id\"", c.ID)
			}
		default:
			t.Errorf("%s: %q has no rule in this test; add one before allowlisting it", c.ID, c.Exe)
		}
	}
}

func TestMacOSCommandsCannotChangeTheSystem(t *testing.T) {
	count := 0
	for _, c := range Commands() {
		if c.OS != OSMacOS {
			continue
		}
		count++
		for _, arg := range c.Args {
			if strings.ContainsAny(arg, ";|&`$><\n") {
				t.Errorf("%s: argument %q contains shell syntax", c.ID, arg)
			}
		}
		want, ok := macOSArguments[c.Exe]
		if !ok {
			t.Errorf("%s: %q has no rule in this test; add one before allowlisting it", c.ID, c.Exe)
			continue
		}
		if got := strings.Join(c.Args, " "); got != want {
			t.Errorf("%s: %s may only run %q, not %q", c.ID, c.Exe, want, got)
		}
	}
	if count != len(macOSArguments) {
		t.Errorf("found %d macOS commands, want one for each of the %d approved tools", count, len(macOSArguments))
	}
}

func TestWindowsCommandsAreAllPowerShellScripts(t *testing.T) {
	// The PowerShell test above only looks at powershell.exe. A second Windows
	// executable would slip past it, so there must not be one.
	for _, c := range Commands() {
		if c.OS == OSWindows && c.Exe != "powershell.exe" {
			t.Errorf("%s runs %q; Windows probes must be constant PowerShell scripts", c.ID, c.Exe)
		}
	}
}

func TestUnknownCommandsAreRefused(t *testing.T) {
	for _, id := range []CommandID{
		"", "rm", "linux-systemctl-show:sshd.service", SystemctlShow("anything.service"), SystemctlShow("auditd.service; reboot"),
		"macos-filevault-enable", "win-audit-policy",
	} {
		if _, ok := Lookup(id); ok {
			t.Errorf("Lookup(%q) found a command; it must not be in the allowlist", id)
		}
		if _, err := NewHost().Run(context.Background(), id); !errors.Is(err, ErrNotAllowed) {
			t.Errorf("Run(%q) error = %v, want ErrNotAllowed", id, err)
		}
	}
}

func TestCommandsForAnotherOperatingSystemDoNotRun(t *testing.T) {
	host := NewHost()
	ran := 0
	for _, c := range Commands() {
		if c.OS == host.OS() {
			continue
		}
		ran++
		if _, err := host.Run(context.Background(), c.ID); !errors.Is(err, ErrUnsupported) {
			t.Errorf("Run(%q) on %s: error = %v, want ErrUnsupported", c.ID, host.OS(), err)
		}
	}
	if ran == 0 {
		t.Fatal("no cross-platform commands found; the test is not checking anything")
	}
}

func TestCommandsReturnsCopies(t *testing.T) {
	first := Commands()
	first[0].Args[0] = "tampered"
	if again, _ := Lookup(first[0].ID); again.Args[0] == "tampered" {
		t.Fatal("Commands() exposed the allowlist's own argument slice")
	}
}

func TestFileAllowlist(t *testing.T) {
	allowed := []string{
		"/etc/os-release", "/usr/lib/os-release", "/etc/ssh/sshd_config", "/etc/ssh/sshd_config.d/50-cloud-init.conf",
		"/etc/ufw/ufw.conf", "/etc/default/ufw", "/etc/dnf/automatic.conf", "/etc/dnf/dnf.conf",
		"/sys/class/dmi/id/product_serial", "/proc/sys/kernel/osrelease", "/var/run/reboot-required",
		"/usr/bin/unattended-upgrade", "/run/systemd/system", "/usr/sbin/sshd",
		"/etc/sudoers", "/etc/sudoers.d/90-admins", "/etc/rsyslog.conf", "/etc/rsyslog.d/50-default.conf",
		PathMeshAgentMsh,
	}
	refused := []string{
		"", "etc/os-release", "/etc/shadow", "/etc/passwd", "/etc/ssh/../shadow", "/etc/ssh/../../root/.ssh/id_rsa",
		"/etc/sshd_config", "/etc/ssh", "/etc/default/grub", "/root/.ssh/authorized_keys", "/etc/os-release/../shadow",
		"/proc/sys/kernel", "/var/lib/m365-assess-agent/state.json", "/etc/ssh/\x00", "/home/user/.ssh/config",
		"/etc/sudoers.d", "/etc/sudoers.d/../shadow", "/etc/sudoers.bak", "/etc/sudoers.d/../gshadow", "/etc/rsyslog.d",
		"/etc/rsyslog.d/../shadow", "/etc/rsyslog.conf.d/x", "/etc/security/opasswd", "/etc/pam.d/common-auth",
		"/etc/audit/audit.rules", "/var/log/auth.log", "/etc/krb5.keytab",
		"/usr/local/mesh_services/meshagent/meshagent.db",
	}
	for _, p := range allowed {
		if !FileAllowed(p) {
			t.Errorf("FileAllowed(%q) = false, want true", p)
		}
	}
	for _, p := range refused {
		if FileAllowed(p) {
			t.Errorf("FileAllowed(%q) = true, want false", p)
		}
	}
}

func TestGlobAllowlist(t *testing.T) {
	allowed := []string{"/etc/ssh/sshd_config.d/*.conf", "/etc/ssh/*.conf", "/etc/sudoers.d/*", "/etc/rsyslog.d/*.conf"}
	refused := []string{
		"/etc/*", "/etc/*/sshd_config", "/etc/ssh*/x", "/etc/shadow*", "/etc/ssh/", "*.conf", "/etc/ssh/../*",
		"/etc/sudoers*", "/etc/sudoers.d/../*", "/etc/sudoers.d*/x", "/etc/rsyslog*", "/etc/rsyslog.d/", "/etc/pam.d/*",
	}
	for _, p := range allowed {
		if !GlobAllowed(p) {
			t.Errorf("GlobAllowed(%q) = false, want true", p)
		}
	}
	for _, p := range refused {
		if GlobAllowed(p) {
			t.Errorf("GlobAllowed(%q) = true, want false", p)
		}
	}
}

func TestRegistryAllowlist(t *testing.T) {
	allowed := []string{
		RegKeyPoliciesSystem, strings.ToUpper(RegKeyPoliciesSystem), RegKeyMDMDeviceLock, RegKeyScriptBlockLogging,
		RegKeySchannelProtocols + `\TLS 1.0\Server`, RegKeyLanmanServer, RegKeyWURebootRequired, RegKeySecurityLog,
		RegKeyRemovableStorage, RegKeyRemovableDisks, RegKeyMDMStorage, RegKeyBitLockerPolicy, RegKeyDeviceInstallRestrict,
		RegKeyUSBStorService, RegKeyExplorerPolicies,
		RegKeyWindowsSystemPolicy, RegKeyMDMSmartScreen, RegKeyEdgePolicy, RegKeyChromePolicy, RegKeyLAPSPolicyMDM,
		RegKeyLAPSPolicyGPO, RegKeyLegacyLAPSPolicy, RegKeyTerminalServicesPolicy, RegKeyExplorerMachinePolicy,
		RegKeyInstallerPolicy, RegKeyWinRMPolicy, RegKeyWinRMClientPolicy, RegKeyWinRMServicePolicy, RegKeyLanmanWorkstation,
		RegKeyWDigest, RegKeySecureBootState, RegKeyMeshAgent2,
	}
	refused := []string{
		"", `SAM`, `SECURITY\Policy\Secrets`, `SOFTWARE`, `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\SystemX`, `SYSTEM\CurrentControlSet\Control\Lsa`,
		RegKeyPoliciesSystem + `\..\..\Run`, `SOFTWARE/Microsoft/Windows/CurrentVersion/Policies/System`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\Run`,
		`SYSTEM\CurrentControlSet\Services`, `SYSTEM\CurrentControlSet\Services\USBSTORX`, `SOFTWARE\Policies\Microsoft\Windows`,
		`SOFTWARE\Microsoft\PolicyManager\current\device`, `SOFTWARE\Policies\Microsoft\FVEX`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer\..\..\Run`,
		// Keys that hold a credential or key material next to the settings a
		// check might want. They stay out; see the note in allowlist.go.
		`SYSTEM\CurrentControlSet\Control\Lsa\JD`, `SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon`,
		`SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp`,
		`SYSTEM\CurrentControlSet\Control\Terminal Server`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\LAPS\State`, `SOFTWARE\Microsoft\Windows\CurrentVersion\LAPS`,
		// Parents and siblings of the keys added with check set 1.2.0.
		`SOFTWARE\Policies`, `SOFTWARE\Policies\Microsoft`, `SOFTWARE\Policies\Google`, `SOFTWARE\Policies\Microsoft Services`,
		`SOFTWARE\Policies\Microsoft\Windows NT`, `SOFTWARE\Policies\Microsoft\EdgeUpdate`, `SOFTWARE\Microsoft\Policies`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer`, `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\LAPSX`,
		`SYSTEM\CurrentControlSet\Control\SecurityProviders`, `SYSTEM\CurrentControlSet\Control\SecurityProviders\WDigestX`,
		`SYSTEM\CurrentControlSet\Control\SecureBoot`, `SYSTEM\CurrentControlSet\Control`,
		`SYSTEM\CurrentControlSet\Services\LanmanWorkstation`, `SYSTEM\CurrentControlSet\Services\LanmanServer`,
	}
	for _, k := range allowed {
		if !RegistryAllowed(k) {
			t.Errorf("RegistryAllowed(%q) = false, want true", k)
		}
	}
	for _, k := range refused {
		if RegistryAllowed(k) {
			t.Errorf("RegistryAllowed(%q) = true, want false", k)
		}
	}
}

func TestRealHostRefusesReadsOutsideTheAllowlist(t *testing.T) {
	host := NewHost()
	if _, err := host.ReadFile("/etc/shadow"); err == nil {
		t.Error("ReadFile(/etc/shadow) succeeded")
	}
	if host.Exists("/etc/shadow") {
		t.Error("Exists(/etc/shadow) = true")
	}
	if _, err := host.Glob("/etc/*"); err == nil {
		t.Error("Glob(/etc/*) succeeded")
	}
	if _, err := host.RegDWORD(`SYSTEM\CurrentControlSet\Control\Lsa`, "LimitBlankPasswordUse"); err == nil {
		t.Error("RegDWORD outside the allowlist succeeded")
	}
	if ok, _ := host.RegKeyExists(`SAM`); ok {
		t.Error("RegKeyExists(SAM) = true")
	}
	if _, err := host.ReadFile("/etc/sudoers.d/../shadow"); err == nil {
		t.Error("ReadFile(/etc/sudoers.d/../shadow) succeeded")
	}
	if _, err := host.Glob("/etc/sudoers*"); err == nil {
		t.Error("Glob(/etc/sudoers*) succeeded")
	}
	if _, err := host.RegString(`SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon`, "DefaultPassword"); err == nil {
		t.Error("RegString outside the allowlist succeeded")
	}
}
