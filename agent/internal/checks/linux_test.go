package checks

import (
	"fmt"
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
)

// All fixtures here are invented. No value comes from a real machine.

// systemd returns a fake Linux host on which systemd is running.
func systemd() *probetest.Host {
	return probetest.Linux().SetFile(probe.PathSystemdRuntime, "")
}

// unit scripts `systemctl show` for one unit.
func unit(h *probetest.Host, name, load, active, unitFile string) *probetest.Host {
	return h.SetCommand(probe.SystemctlShow(name),
		fmt.Sprintf("LoadState=%s\nActiveState=%s\nSubState=running\nUnitFileState=%s\n", load, active, unitFile))
}

func TestSSH(t *testing.T) {
	const hardened = "permitrootlogin no\npasswordauthentication no\npubkeyauthentication yes\nkbdinteractiveauthentication no\n"

	cases := []struct {
		name     string
		host     func() *probetest.Host
		want     Status
		contains []string
	}{
		{"root, effective config hardened", func() *probetest.Host {
			h := probetest.Linux().SetCommand(probe.CmdSshdEffectiveConfig, hardened)
			h.IsElevated = true
			return h
		}, StatusPass, []string{"PermitRootLogin no", "PasswordAuthentication no", "sshd -T"}},
		{"root, effective config permits passwords", func() *probetest.Host {
			h := probetest.Linux().SetCommand(probe.CmdSshdEffectiveConfig, "permitrootlogin no\npasswordauthentication yes\n")
			h.IsElevated = true
			return h
		}, StatusFail, []string{"PasswordAuthentication yes"}},
		{"root, sshd -T fails, falls back to the file", func() *probetest.Host {
			h := probetest.Linux().SetFile(probe.PathSshdConfig, "PermitRootLogin no\nPasswordAuthentication no\n")
			h.Commands[probe.CmdSshdEffectiveConfig] = probetest.CommandResult{ExitCode: 255}
			h.IsElevated = true
			return h
		}, StatusPass, []string{"sshd_config"}},
		{"unprivileged, file hardened", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSshdConfig, "# comment\nPermitRootLogin no\nPasswordAuthentication no\n")
		}, StatusPass, []string{"from sshd_config"}},
		{"defaults apply when nothing is set", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSshdConfig, "Port 22\n")
		}, StatusFail, []string{"prohibit-password (OpenSSH default)", "yes (OpenSSH default)"}},
		{"root login with a key only", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSshdConfig, "PermitRootLogin prohibit-password\nPasswordAuthentication no\n")
		}, StatusWarning, []string{"PermitRootLogin prohibit-password"}},
		{"root login allowed", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSshdConfig, "PermitRootLogin yes\nPasswordAuthentication no\n")
		}, StatusFail, nil},
		{"drop-in included first overrides the main file", func() *probetest.Host {
			return probetest.Linux().
				SetFile(probe.PathSshdConfig, "Include /etc/ssh/sshd_config.d/*.conf\nPermitRootLogin no\nPasswordAuthentication no\n").
				SetFile("/etc/ssh/sshd_config.d/50-cloud-init.conf", "PasswordAuthentication yes\n")
		}, StatusFail, []string{"PasswordAuthentication yes"}},
		{"settings inside a Match block are not global", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSshdConfig,
				"PermitRootLogin no\nPasswordAuthentication no\nMatch User deploy\n  PasswordAuthentication yes\n")
		}, StatusPass, nil},
		// sshd keeps the first value it meets. An Include that cannot be read
		// may set anything that follows it, so what follows is not known.
		{"include outside /etc/ssh cannot be read", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSshdConfig,
				"Include /opt/site/sshd.conf\nPermitRootLogin no\nPasswordAuthentication no\n")
		}, StatusUnknown, []string{"1 Include file was not read", "PermitRootLogin not determined", "PasswordAuthentication not determined"}},
		{"values set before an unread include stand", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSshdConfig,
				"PermitRootLogin no\nPasswordAuthentication no\nInclude /opt/site/sshd.conf\n")
		}, StatusPass, []string{"PermitRootLogin no; PasswordAuthentication no"}},
		{"a definite failure before an unread include still fails", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSshdConfig,
				"PermitRootLogin yes\nInclude /opt/site/sshd.conf\nPasswordAuthentication no\n")
		}, StatusFail, []string{"PermitRootLogin yes", "PasswordAuthentication not determined"}},
		{"a default cannot be assumed past an unread include", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSshdConfig,
				"PasswordAuthentication no\nInclude /opt/site/sshd.conf\n")
		}, StatusUnknown, []string{"PermitRootLogin not determined", "PasswordAuthentication no"}},
		{"config unreadable without root", func() *probetest.Host {
			h := probetest.Linux()
			h.FileErrors[probe.PathSshdConfig] = probe.ErrPermission
			return h
		}, StatusUnknown, []string{"elevated"}},
		{"openssh server not installed", func() *probetest.Host { return probetest.Linux() }, StatusPass, []string{"not installed"}},
		{"binary present but no config", func() *probetest.Host {
			return probetest.Linux().SetFile(probe.PathSshdBinary, "")
		}, StatusUnknown, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := run(t, tc.host(), "LNX-SSH-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if r.FactKind != "ssh-hardening" {
				t.Errorf("FactKind = %q", r.FactKind)
			}
		})
	}

	// Seen on a real Ubuntu cloud image: the drop-in that turns password
	// authentication on is root-only, and the main file says "no" after it.
	t.Run("an unreadable drop-in is not read past", func(t *testing.T) {
		h := probetest.Linux().
			SetFile(probe.PathSshdConfig, "Include /etc/ssh/sshd_config.d/*.conf\nPasswordAuthentication no\n").
			SetFile("/etc/ssh/sshd_config.d/50-cloud-init.conf", "PasswordAuthentication yes\n")
		h.FileErrors["/etc/ssh/sshd_config.d/50-cloud-init.conf"] = probe.ErrPermission
		r := run(t, h, "LNX-SSH-001", Options{})
		wantStatus(t, r, StatusUnknown, "PasswordAuthentication not determined", "run the agent as root")
		if said := strings.ReplaceAll(r.Summary+" "+r.CurrentValue, "not determined", "?"); strings.Contains(said, "PasswordAuthentication no") {
			t.Errorf("reported a value the unread file overrides: %q | %q", r.Summary, r.CurrentValue)
		}
		if !r.NeedsElevation {
			t.Error("NeedsElevation not set")
		}
		if r.Raw["passwordAuthentication"] != "unknown" {
			t.Errorf("raw passwordAuthentication = %v", r.Raw["passwordAuthentication"])
		}
	})

	t.Run("unprivileged agent never runs sshd -T", func(t *testing.T) {
		h := probetest.Linux().SetFile(probe.PathSshdConfig, "PermitRootLogin no\nPasswordAuthentication no\n").
			SetCommand(probe.CmdSshdEffectiveConfig, hardened)
		run(t, h, "LNX-SSH-001", Options{})
		if len(h.Ran) != 0 {
			t.Errorf("ran %v without root", h.Ran)
		}
	})
}

const (
	aptAutoOn  = "APT::Periodic \"\";\nAPT::Periodic::Update-Package-Lists \"1\";\nAPT::Periodic::Unattended-Upgrade \"1\";\n"
	aptAutoOff = "APT::Periodic \"\";\nAPT::Periodic::Update-Package-Lists \"1\";\nAPT::Periodic::Unattended-Upgrade \"0\";\n"
	aptNoKeys  = "APT \"\";\nAPT::Architecture \"amd64\";\n"

	aptNothingPending = "Reading package lists...\nBuilding dependency tree...\n0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n"
	aptPendingMixed   = "Inst libexample1 [1.0-1] (1.0-2 Ubuntu:24.04/noble-security [amd64])\n" +
		"Inst example-tools [2.0-1] (2.1-1 Ubuntu:24.04/noble-updates [amd64])\n" +
		"Inst libsample2 [3.0-1] (3.0-2 Debian-Security:12/stable-security [amd64])\n" +
		"Conf libexample1 (1.0-2 Ubuntu:24.04/noble-security [amd64])\n"
)

func TestLinuxPatchApt(t *testing.T) {
	apt := func(config, simulate string, installed bool) *probetest.Host {
		h := systemd().SetCommand(probe.CmdAptConfigDump, config)
		if simulate != "" {
			h.SetCommand(probe.CmdAptSimulateUpgrade, simulate)
		}
		if installed {
			h.SetFile(probe.PathUnattendedUpgrade, "")
		}
		return h
	}
	cases := []struct {
		name     string
		host     func() *probetest.Host
		want     Status
		contains []string
	}{
		{"unattended-upgrades on, timer active", func() *probetest.Host {
			return unit(apt(aptAutoOn, aptNothingPending, true), "apt-daily-upgrade.timer", "loaded", "active", "enabled")
		}, StatusPass, []string{"Automatic security updates enabled", "0 upgrades pending"}},
		{"on, with pending upgrades reported", func() *probetest.Host {
			return unit(apt(aptAutoOn, aptPendingMixed, true), "apt-daily-upgrade.timer", "loaded", "active", "enabled")
		}, StatusPass, []string{"3 upgrades pending (2 security)"}},
		{"on, restart required", func() *probetest.Host {
			h := unit(apt(aptAutoOn, aptNothingPending, true), "apt-daily-upgrade.timer", "loaded", "active", "enabled")
			return h.SetFile(probe.PathRebootRequired, "")
		}, StatusWarning, []string{"restart is required"}},
		{"configured but the timer is off", func() *probetest.Host {
			return unit(apt(aptAutoOn, aptNothingPending, true), "apt-daily-upgrade.timer", "loaded", "inactive", "disabled")
		}, StatusWarning, []string{"timer is not active"}},
		{"configured, systemd state unknown", func() *probetest.Host {
			h := probetest.Linux().SetCommand(probe.CmdAptConfigDump, aptAutoOn).SetFile(probe.PathUnattendedUpgrade, "")
			return h
		}, StatusPass, nil},
		{"setting on but package missing", func() *probetest.Host {
			return apt(aptAutoOn, aptPendingMixed, false)
		}, StatusFail, []string{"not installed"}},
		{"explicitly disabled, security updates pending", func() *probetest.Host {
			return apt(aptAutoOff, aptPendingMixed, true)
		}, StatusFail, []string{"No automatic security updates configured"}},
		{"disabled but nothing pending", func() *probetest.Host {
			return apt(aptAutoOff, aptNothingPending, true)
		}, StatusReview, []string{"another tool"}},
		{"not configured, pending count unknown", func() *probetest.Host {
			return apt(aptNoKeys, "", true)
		}, StatusFail, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := run(t, tc.host(), "LNX-PATCH-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if r.Raw["packageManager"] != "apt" {
				t.Errorf("packageManager = %v", r.Raw["packageManager"])
			}
		})
	}
}

func TestLinuxPatchDnf(t *testing.T) {
	const (
		applyYes = "[commands]\nupgrade_type = security\napply_updates = yes\n\n[emitters]\nemit_via = stdio\n"
		applyNo  = "[commands]\nupgrade_type = default\n# apply_updates = yes\napply_updates = no\n"
	)
	dnf := func() *probetest.Host { return systemd().SetFile("/etc/dnf/dnf.conf", "[main]\n") }
	missing := func(h *probetest.Host, names ...string) *probetest.Host {
		for _, n := range names {
			unit(h, n, "not-found", "inactive", "")
		}
		return h
	}
	cases := []struct {
		name     string
		host     func() *probetest.Host
		want     Status
		contains []string
	}{
		{"install timer active", func() *probetest.Host {
			h := missing(dnf(), "dnf-automatic.timer", "dnf-automatic-download.timer", "dnf-automatic-notifyonly.timer")
			return unit(h, "dnf-automatic-install.timer", "loaded", "active", "enabled")
		}, StatusPass, []string{"installs updates"}},
		{"generic timer with apply_updates yes", func() *probetest.Host {
			h := missing(dnf(), "dnf-automatic-install.timer", "dnf-automatic-download.timer", "dnf-automatic-notifyonly.timer")
			return unit(h, "dnf-automatic.timer", "loaded", "active", "enabled").SetFile(probe.PathDnfAutomaticConf, applyYes)
		}, StatusPass, nil},
		{"generic timer with apply_updates no", func() *probetest.Host {
			h := missing(dnf(), "dnf-automatic-install.timer", "dnf-automatic-download.timer", "dnf-automatic-notifyonly.timer")
			return unit(h, "dnf-automatic.timer", "loaded", "active", "enabled").SetFile(probe.PathDnfAutomaticConf, applyNo)
		}, StatusWarning, []string{"does not install"}},
		{"notify-only timer", func() *probetest.Host {
			h := missing(dnf(), "dnf-automatic-install.timer", "dnf-automatic.timer", "dnf-automatic-download.timer")
			return unit(h, "dnf-automatic-notifyonly.timer", "loaded", "active", "enabled")
		}, StatusWarning, nil},
		{"installed but no timer active", func() *probetest.Host {
			h := missing(dnf(), "dnf-automatic-download.timer", "dnf-automatic-notifyonly.timer")
			unit(h, "dnf-automatic-install.timer", "loaded", "inactive", "disabled")
			return unit(h, "dnf-automatic.timer", "loaded", "inactive", "disabled").SetFile(probe.PathDnfAutomaticConf, applyYes)
		}, StatusFail, []string{"no dnf-automatic timer is active"}},
		{"dnf-automatic not installed", func() *probetest.Host {
			return missing(dnf(), "dnf-automatic-install.timer", "dnf-automatic.timer", "dnf-automatic-download.timer", "dnf-automatic-notifyonly.timer")
		}, StatusFail, []string{"not installed"}},
		{"no systemd", func() *probetest.Host {
			return probetest.Linux().SetFile("/etc/dnf/dnf.conf", "[main]\n")
		}, StatusUnknown, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := run(t, tc.host(), "LNX-PATCH-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if r.Raw["packageManager"] != "dnf" {
				t.Errorf("packageManager = %v", r.Raw["packageManager"])
			}
		})
	}

	t.Run("no known package manager", func(t *testing.T) {
		wantStatus(t, run(t, systemd(), "LNX-PATCH-001", Options{}), StatusUnknown, "No supported package manager")
	})
}

func TestLinuxFirewall(t *testing.T) {
	const (
		nftDrop = "table inet filter {\n\tchain input {\n\t\ttype filter hook input priority filter; policy drop;\n\t\tct state established,related accept\n\t}\n}\n"
		nftOpen = "table inet filter {\n\tchain input {\n\t\ttype filter hook input priority filter; policy accept;\n\t}\n}\n"
		nftNone = "table inet nat {\n\tchain postrouting {\n\t\ttype nat hook postrouting priority srcnat; policy accept;\n\t}\n}\n"
	)
	inactive := func(h *probetest.Host, names ...string) *probetest.Host {
		for _, n := range names {
			unit(h, n, "not-found", "inactive", "")
		}
		return h
	}
	cases := []struct {
		name     string
		host     func() *probetest.Host
		want     Status
		contains []string
	}{
		{"ufw enabled, default deny", func() *probetest.Host {
			h := inactive(systemd(), "firewalld.service", "nftables.service")
			unit(h, "ufw.service", "loaded", "active", "enabled")
			return h.SetFile(probe.PathUfwConf, "# comment\nENABLED=yes\nLOGLEVEL=low\n").
				SetFile(probe.PathUfwDefaults, "IPV6=yes\nDEFAULT_INPUT_POLICY=\"DROP\"\nDEFAULT_OUTPUT_POLICY=\"ACCEPT\"\n")
		}, StatusPass, []string{"ufw active, default inbound policy DROP"}},
		{"ufw enabled, default accept", func() *probetest.Host {
			h := inactive(systemd(), "firewalld.service", "nftables.service")
			unit(h, "ufw.service", "loaded", "active", "enabled")
			return h.SetFile(probe.PathUfwConf, "ENABLED=yes\n").SetFile(probe.PathUfwDefaults, "DEFAULT_INPUT_POLICY=\"ACCEPT\"\n")
		}, StatusWarning, []string{"ACCEPT"}},
		{"ufw installed but disabled", func() *probetest.Host {
			h := inactive(systemd(), "firewalld.service", "nftables.service")
			unit(h, "ufw.service", "loaded", "active", "enabled")
			return h.SetFile(probe.PathUfwConf, "ENABLED=no\n")
		}, StatusFail, []string{"No active host firewall"}},
		{"ufw enabled in config but the service is down", func() *probetest.Host {
			h := inactive(systemd(), "firewalld.service", "nftables.service")
			unit(h, "ufw.service", "loaded", "inactive", "disabled")
			return h.SetFile(probe.PathUfwConf, "ENABLED=yes\n")
		}, StatusFail, nil},
		{"firewalld active", func() *probetest.Host {
			h := inactive(systemd(), "ufw.service", "nftables.service")
			return unit(h, "firewalld.service", "loaded", "active", "enabled")
		}, StatusPass, []string{"firewalld active"}},
		{"nftables service active", func() *probetest.Host {
			h := inactive(systemd(), "ufw.service", "firewalld.service")
			return unit(h, "nftables.service", "loaded", "active", "enabled")
		}, StatusPass, []string{"nftables service active"}},
		{"nftables service active with no input chain", func() *probetest.Host {
			h := inactive(systemd(), "ufw.service", "firewalld.service")
			unit(h, "nftables.service", "loaded", "active", "enabled").SetCommand(probe.CmdNftListRuleset, nftNone)
			h.IsElevated = true
			return h
		}, StatusWarning, []string{"no input chain"}},
		{"unmanaged default-drop ruleset seen as root", func() *probetest.Host {
			h := inactive(systemd(), "ufw.service", "firewalld.service", "nftables.service").SetCommand(probe.CmdNftListRuleset, nftDrop)
			h.IsElevated = true
			return h
		}, StatusPass, []string{"default-drop input chain"}},
		{"unmanaged accept-all ruleset", func() *probetest.Host {
			h := inactive(systemd(), "ufw.service", "firewalld.service", "nftables.service").SetCommand(probe.CmdNftListRuleset, nftOpen)
			h.IsElevated = true
			return h
		}, StatusFail, nil},
		{"nothing installed", func() *probetest.Host {
			return inactive(systemd(), "ufw.service", "firewalld.service", "nftables.service")
		}, StatusFail, []string{"No active host firewall"}},
		{"no systemd and no evidence", func() *probetest.Host { return probetest.Linux() }, StatusUnknown, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := run(t, tc.host(), "LNX-FW-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
		})
	}

	t.Run("unprivileged agent never runs nft", func(t *testing.T) {
		h := inactive(systemd(), "ufw.service", "firewalld.service", "nftables.service").SetCommand(probe.CmdNftListRuleset, nftDrop)
		run(t, h, "LNX-FW-001", Options{})
		for _, id := range h.Ran {
			if id == probe.CmdNftListRuleset {
				t.Error("ran nft without root")
			}
		}
	})
}

func TestAuditd(t *testing.T) {
	cases := []struct {
		name     string
		host     func() *probetest.Host
		want     Status
		contains []string
	}{
		{"running and enabled", func() *probetest.Host {
			return unit(systemd(), "auditd.service", "loaded", "active", "enabled")
		}, StatusPass, []string{"auditd running, enabled at boot"}},
		{"running, not enabled at boot", func() *probetest.Host {
			return unit(systemd(), "auditd.service", "loaded", "active", "disabled")
		}, StatusWarning, []string{"not enabled at boot"}},
		{"installed, stopped", func() *probetest.Host {
			return unit(systemd(), "auditd.service", "loaded", "inactive", "enabled")
		}, StatusFail, []string{"not running (inactive)"}},
		{"not installed", func() *probetest.Host {
			return unit(systemd(), "auditd.service", "not-found", "inactive", "")
		}, StatusFail, []string{"not installed"}},
		{"root, rules loaded", func() *probetest.Host {
			h := unit(systemd(), "auditd.service", "loaded", "active", "enabled").
				SetCommand(probe.CmdAuditctlList, "-w /etc/passwd -p wa -k identity\n-a always,exit -F arch=b64 -S execve -k exec\n")
			h.IsElevated = true
			return h
		}, StatusPass, []string{"2 audit rules loaded"}},
		{"root, no rules", func() *probetest.Host {
			h := unit(systemd(), "auditd.service", "loaded", "active", "enabled").SetCommand(probe.CmdAuditctlList, "No rules\n")
			h.IsElevated = true
			return h
		}, StatusWarning, []string{"no audit rules loaded"}},
		{"no systemd", func() *probetest.Host { return probetest.Linux() }, StatusUnknown, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			wantStatus(t, run(t, tc.host(), "LNX-AUDIT-001", Options{}), tc.want, tc.contains...)
		})
	}
}
