package checks

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

var linuxChecks = []Check{
	{
		ID: "LNX-SSH-001", FactKind: "ssh-hardening", Severity: "High",
		Setting: "Linux Server SSH Hardening (Root Login, Password Authentication, Algorithms)",
		OS:      probe.OSLinux, Kind: KindServer, Privilege: PrivilegePartial,
		Measures:         "PermitRootLogin and PasswordAuthentication: from `sshd -T` when root, otherwise from the global section of sshd_config and its Include files. When root, also whether the ciphers, MACs and key exchange algorithms `sshd -T` reports include CBC or RC4 ciphers, MD5, truncated or RIPEMD-160 MACs, or SHA-1 Diffie-Hellman key exchange.",
		NotAssessed:      "Match blocks, AllowUsers/AllowGroups, host key and public key algorithms, SHA-1 and 64-bit UMAC MACs, the algorithms when the agent is not root, and whether port 22 is reachable from the Internet.",
		RecommendedValue: "PermitRootLogin no; PasswordAuthentication no; no CBC or RC4 cipher, MD5 or truncated MAC, or SHA-1 key exchange offered",
		Run:              checkSSH,
	},
	{
		ID: "LNX-PATCH-001", FactKind: "os-patch", Severity: "High",
		Setting: "Linux Server Automatic Security Updates",
		OS:      probe.OSLinux, Kind: KindServer, Privilege: PrivilegeNone,
		Measures:         "Whether unattended-upgrades (apt) or dnf-automatic (dnf) is set to install updates and its timer is active; on apt systems, the count of pending upgrades in the existing package lists.",
		NotAssessed:      "Patching run by another tool (Ansible, an RMM), whether the distribution release is still supported, and reboot scheduling.",
		RecommendedValue: "Automatic installation of security updates enabled and its timer active",
		Run:              checkLinuxPatch,
	},
	{
		ID: "LNX-FW-001", FactKind: "firewall", Severity: "High",
		Setting: "Linux Server Host Firewall",
		OS:      probe.OSLinux, Kind: KindServer, Privilege: PrivilegePartial,
		Measures:         "Whether ufw, firewalld or nftables is active; the ufw default inbound policy; when root, whether the loaded nftables ruleset has an input chain.",
		NotAssessed:      "Individual rules and open ports, and firewalld zone targets.",
		RecommendedValue: "ufw, firewalld or nftables active with inbound traffic denied by default",
		Run:              checkLinuxFirewall,
	},
	{
		ID: "LNX-AUDIT-001", FactKind: "custom", Severity: "Medium",
		Setting: "Linux Server Audit Daemon and sudo Policy",
		OS:      probe.OSLinux, Kind: KindServer, Privilege: PrivilegePartial,
		Measures:         "Whether auditd is installed, running and enabled at boot; when root, whether any audit rules are loaded; and whether /etc/sudoers or a file it includes grants every command without a password (NOPASSWD: ALL, or Defaults !authenticate). Whether rsyslog or systemd-journal-upload forwards logs to another host is recorded as evidence and not graded.",
		NotAssessed:      "What the audit rules cover, sudo rules that reach every command through an alias, sudo I/O logging, and log forwarding by any other product.",
		RecommendedValue: "auditd running, enabled at boot, with audit rules loaded; no NOPASSWD: ALL rule in sudoers",
		Run:              checkAuditd,
	},
	{
		ID: "LNX-SERVICES-001", FactKind: "custom", Severity: "Medium",
		Setting: "Linux Server Listening Network Services",
		OS:      probe.OSLinux, Kind: KindServer, Privilege: PrivilegeNone,
		Measures:         "Listening TCP and UDP sockets from `ss`, by address and port. Ports that conventionally carry a legacy cleartext service (Telnet, FTP, TFTP, rexec, rlogin) or a rarely needed one (rpcbind, X11, rsync daemon and similar) are flagged when they listen beyond loopback.",
		NotAssessed:      "Which process owns each socket, whether each remaining listener is needed, and whether a firewall blocks the port.",
		RecommendedValue: "No legacy cleartext or rarely needed service listening beyond loopback",
		Run:              checkListeningServices,
	},
}

// ---- systemd ----

// unitState is what `systemctl show` reports for one unit.
type unitState struct {
	Load, Active, Sub, UnitFile string
	// Known is false when systemd is not running or systemctl is missing.
	Known bool
}

func (u unitState) installed() bool { return u.Known && u.Load != "" && u.Load != "not-found" }
func (u unitState) active() bool    { return u.installed() && u.Active == "active" }
func (u unitState) enabled() bool {
	switch u.UnitFile {
	case "enabled", "enabled-runtime", "static", "alias", "indirect", "generated":
		return true
	}
	return false
}

// readUnit asks systemd for one unit's state.
func readUnit(ctx context.Context, h probe.Host, unit string) unitState {
	if !h.Exists(probe.PathSystemdRuntime) {
		return unitState{}
	}
	out, err := h.Run(ctx, probe.SystemctlShow(unit))
	if err != nil || out.ExitCode != 0 {
		return unitState{}
	}
	state := unitState{Known: true}
	for _, line := range strings.Split(out.Stdout, "\n") {
		key, value, ok := strings.Cut(strings.TrimSpace(line), "=")
		if !ok {
			continue
		}
		switch key {
		case "LoadState":
			state.Load = value
		case "ActiveState":
			state.Active = value
		case "SubState":
			state.Sub = value
		case "UnitFileState":
			state.UnitFile = value
		}
	}
	return state
}

// ---- LNX-SSH-001 ----

func checkSSH(ctx context.Context, h probe.Host, _ Options) Outcome {
	var (
		values  map[string]string
		settled map[string]bool
		source  string
		skipped []string
	)
	if h.Elevated() {
		if out, err := h.Run(ctx, probe.CmdSshdEffectiveConfig); err == nil && out.ExitCode == 0 {
			values, source = parseSshdEffective(out.Stdout), "sshd -T"
		}
	}
	if values == nil {
		cfg, err := parseSshdConfig(h, probe.PathSshdConfig)
		switch {
		case errors.Is(err, probe.ErrNotFound):
			if !h.Exists(probe.PathSshdBinary) {
				current := "OpenSSH server is not installed"
				return Outcome{Status: StatusPass, Summary: current, CurrentValue: current, Raw: map[string]any{"sshdInstalled": false}}
			}
			return unknown("The OpenSSH server is installed but /etc/ssh/sshd_config was not found", nil)
		case errors.Is(err, probe.ErrPermission):
			return needsElevation("The OpenSSH server configuration")
		case err != nil:
			return unknown("The OpenSSH server configuration could not be read", map[string]any{"error": err.Error()})
		}
		values, settled, source, skipped = cfg.values, cfg.settled, "sshd_config", cfg.skipped
	}

	// With an Include file unread, only a value met before it is known: the
	// unread file could set any later keyword, or an absent one, first.
	unsettled := func(keyword string) bool { return len(skipped) > 0 && !settled[keyword] }
	describe := func(keyword, fallback string) (value, label string) {
		if unsettled(keyword) {
			return "", "not determined"
		}
		value = values[keyword]
		if value == "" {
			return fallback, fallback + " (OpenSSH default)"
		}
		return value, value
	}
	root, rootLabel := describe("permitrootlogin", "prohibit-password")
	password, passwordLabel := describe("passwordauthentication", "yes")

	var rootStatus, passwordStatus Status
	switch root {
	case "no":
		rootStatus = StatusPass
	case "prohibit-password", "without-password", "forced-commands-only":
		// Root can still log in with a key.
		rootStatus = StatusWarning
	case "yes":
		rootStatus = StatusFail
	default:
		rootStatus = StatusUnknown
	}
	switch password {
	case "no":
		passwordStatus = StatusPass
	case "yes":
		passwordStatus = StatusFail
	default:
		passwordStatus = StatusUnknown
	}

	status := worst(rootStatus, passwordStatus)
	current := fmt.Sprintf("PermitRootLogin %s; PasswordAuthentication %s", rootLabel, passwordLabel)
	summary := current + " (from " + source + ")"

	// The algorithms sshd offers are known only from its effective
	// configuration, which only root can ask for.
	weak, algorithmsAssessed := []string{}, false
	if source == "sshd -T" {
		weak, algorithmsAssessed = weakSshdAlgorithms(values)
	}
	if len(weak) > 0 {
		status = worst(status, StatusWarning)
		current += "; " + plural(len(weak), "weak algorithm", "weak algorithms") + " offered"
		summary += "; weak algorithms offered: " + strings.Join(weak, ", ")
	}
	orUnknown := func(value string) string {
		if value == "" {
			return "unknown"
		}
		return value
	}
	raw := map[string]any{
		"source":                 source,
		"permitRootLogin":        orUnknown(root),
		"passwordAuthentication": orUnknown(password),
		"algorithmsAssessed":     algorithmsAssessed,
	}
	if algorithmsAssessed {
		raw["weakAlgorithms"] = weak
	}
	for _, extra := range []string{"pubkeyauthentication", "kbdinteractiveauthentication", "permitemptypasswords"} {
		if v := values[extra]; v != "" && !unsettled(extra) {
			raw[extra] = v
		}
	}
	needsElev := false
	if len(skipped) > 0 {
		raw["includesNotRead"] = skipped
		if unsettled("permitrootlogin") || unsettled("passwordauthentication") {
			note := plural(len(skipped), "Include file was", "Include files were") + " not read"
			current += " (" + note + ")"
			summary += "; " + note + " and could set what is not determined"
			if !h.Elevated() {
				// As root the agent reads the effective configuration instead.
				needsElev = true
				summary += "; run the agent as root to read the effective configuration"
			}
		}
	}
	return Outcome{Status: status, Summary: summary, CurrentValue: current, Raw: raw, NeedsElevation: needsElev}
}

// ---- LNX-PATCH-001 ----

var (
	reAptPeriodicUpgrade = regexp.MustCompile(`(?m)^APT::Periodic::Unattended-Upgrade\s+"([^"]*)";`)
	reAptPeriodicLists   = regexp.MustCompile(`(?m)^APT::Periodic::Update-Package-Lists\s+"([^"]*)";`)
)

func aptSetting(re *regexp.Regexp, dump string) string {
	if m := re.FindStringSubmatch(dump); m != nil {
		return strings.TrimSpace(m[1])
	}
	return ""
}

// aptPending counts the upgrades `apt-get -s upgrade` would install from the
// package lists already on disk. The agent never refreshes those lists.
func aptPending(ctx context.Context, h probe.Host) (total, security int, known bool) {
	out, err := h.Run(ctx, probe.CmdAptSimulateUpgrade)
	if err != nil || out.ExitCode != 0 {
		return 0, 0, false
	}
	for _, line := range strings.Split(out.Stdout, "\n") {
		if !strings.HasPrefix(line, "Inst ") {
			continue
		}
		total++
		if strings.Contains(strings.ToLower(line), "security") {
			security++
		}
	}
	return total, security, true
}

func checkLinuxPatch(ctx context.Context, h probe.Host, _ Options) Outcome {
	raw := map[string]any{}
	if release, err := h.ReadFile(probe.PathKernelRelease); err == nil {
		raw["kernel"] = strings.TrimSpace(string(release))
	}
	rebootRequired := h.Exists(probe.PathRebootRequired)
	raw["rebootRequired"] = rebootRequired

	if dump, err := h.Run(ctx, probe.CmdAptConfigDump); err == nil && dump.ExitCode == 0 {
		return aptPatchOutcome(ctx, h, dump.Stdout, rebootRequired, raw)
	}
	if h.Exists("/etc/dnf/dnf.conf") || h.Exists(probe.PathDnfAutomaticConf) {
		return dnfPatchOutcome(ctx, h, raw)
	}
	return unknown("No supported package manager (apt or dnf) was found", raw)
}

func aptPatchOutcome(ctx context.Context, h probe.Host, dump string, rebootRequired bool, raw map[string]any) Outcome {
	upgrade := aptSetting(reAptPeriodicUpgrade, dump)
	installed := h.Exists(probe.PathUnattendedUpgrade)
	timer := readUnit(ctx, h, "apt-daily-upgrade.timer")
	total, security, pendingKnown := aptPending(ctx, h)

	raw["packageManager"] = "apt"
	raw["unattendedUpgradesInstalled"] = installed
	raw["periodicUnattendedUpgrade"] = upgrade
	raw["periodicUpdatePackageLists"] = aptSetting(reAptPeriodicLists, dump)
	if timer.Known {
		raw["upgradeTimerActive"] = timer.active()
	}
	pendingLabel := ""
	if pendingKnown {
		raw["pendingUpgrades"] = total
		raw["pendingSecurityUpgrades"] = security
		pendingLabel = fmt.Sprintf("%s pending (%d security)", plural(total, "upgrade", "upgrades"), security)
	}

	configured := installed && upgrade != "" && upgrade != "0"
	var (
		status  Status
		current string
	)
	switch {
	case configured && timer.Known && !timer.active():
		status = StatusWarning
		current = "unattended-upgrades is configured but apt-daily-upgrade.timer is not active"
	case configured && rebootRequired:
		status = StatusWarning
		current = "Automatic security updates enabled (unattended-upgrades); a restart is required to finish applying updates"
	case configured:
		status = StatusPass
		current = "Automatic security updates enabled (unattended-upgrades)"
	case pendingKnown && security == 0:
		status = StatusReview
		current = "No automatic security updates configured; no security updates pending, so patching may be run by another tool"
	default:
		status = StatusFail
		current = "No automatic security updates configured"
		if !installed {
			current += " (unattended-upgrades is not installed)"
		}
	}
	return Outcome{Status: status, Summary: joinNonEmpty("; ", current, pendingLabel), CurrentValue: current, Raw: raw}
}

// iniValue returns the value of key in section of an INI document.
func iniValue(document, section, key string) string {
	current := ""
	for _, line := range strings.Split(document, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, ";") {
			continue
		}
		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			current = strings.ToLower(strings.TrimSpace(line[1 : len(line)-1]))
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if ok && current == section && strings.EqualFold(strings.TrimSpace(k), key) {
			return strings.ToLower(strings.TrimSpace(v))
		}
	}
	return ""
}

func truthy(v string) bool {
	switch v {
	case "yes", "true", "1", "on":
		return true
	}
	return false
}

func dnfPatchOutcome(ctx context.Context, h probe.Host, raw map[string]any) Outcome {
	install := readUnit(ctx, h, "dnf-automatic-install.timer")
	generic := readUnit(ctx, h, "dnf-automatic.timer")
	download := readUnit(ctx, h, "dnf-automatic-download.timer")
	notify := readUnit(ctx, h, "dnf-automatic-notifyonly.timer")
	raw["packageManager"] = "dnf"
	if !install.Known && !generic.Known {
		return unknown("systemd is not available, so the dnf-automatic timers could not be read", raw)
	}

	applyUpdates := false
	if conf, err := h.ReadFile(probe.PathDnfAutomaticConf); err == nil {
		applyUpdates = truthy(iniValue(string(conf), "commands", "apply_updates"))
		raw["applyUpdates"] = applyUpdates
		if upgradeType := iniValue(string(conf), "commands", "upgrade_type"); upgradeType != "" {
			raw["upgradeType"] = upgradeType
		}
	}
	raw["installTimerActive"] = install.active()
	raw["automaticTimerActive"] = generic.active()

	var (
		status  Status
		current string
	)
	switch {
	case install.active(), generic.active() && applyUpdates:
		status, current = StatusPass, "Automatic updates enabled (dnf-automatic installs updates)"
	case generic.active(), download.active(), notify.active():
		status, current = StatusWarning, "dnf-automatic runs but only downloads or reports updates; it does not install them"
	case !install.installed() && !generic.installed():
		status, current = StatusFail, "No automatic updates configured (dnf-automatic is not installed)"
	default:
		status, current = StatusFail, "No automatic updates configured (no dnf-automatic timer is active)"
	}
	return Outcome{Status: status, Summary: current, CurrentValue: current, Raw: raw}
}

// ---- LNX-FW-001 ----

var (
	reShellAssignment = regexp.MustCompile(`(?m)^\s*([A-Z_]+)\s*=\s*"?([^"\n#]*)"?`)
	reNftInputHook    = regexp.MustCompile(`hook\s+input\b[^;]*;(?:\s*policy\s+(\w+))?`)
)

// shellValue reads KEY=value from a shell-style defaults file.
func shellValue(document, key string) string {
	for _, m := range reShellAssignment.FindAllStringSubmatch(document, -1) {
		if m[1] == key {
			return strings.ToLower(strings.TrimSpace(m[2]))
		}
	}
	return ""
}

func checkLinuxFirewall(ctx context.Context, h probe.Host, _ Options) Outcome {
	raw := map[string]any{}

	ufwConfigured := false
	ufwConfKnown := false
	if conf, err := h.ReadFile(probe.PathUfwConf); err == nil {
		ufwConfKnown = true
		ufwConfigured = shellValue(string(conf), "ENABLED") == "yes"
	}
	ufwUnit := readUnit(ctx, h, "ufw.service")
	ufwOn := ufwConfigured && (!ufwUnit.Known || ufwUnit.active())
	firewalld := readUnit(ctx, h, "firewalld.service")
	nftables := readUnit(ctx, h, "nftables.service")
	raw["ufwEnabled"] = ufwOn
	raw["firewalldActive"] = firewalld.active()
	raw["nftablesServiceActive"] = nftables.active()

	rulesetKnown, hasInputChain, inputDrop := false, false, false
	if h.Elevated() {
		if out, err := h.Run(ctx, probe.CmdNftListRuleset); err == nil && out.ExitCode == 0 {
			rulesetKnown = true
			for _, m := range reNftInputHook.FindAllStringSubmatch(out.Stdout, -1) {
				hasInputChain = true
				if m[1] == "drop" {
					inputDrop = true
				}
			}
			raw["nftInputChain"] = hasInputChain
			raw["nftInputPolicyDrop"] = inputDrop
		}
	}

	var (
		status  Status
		current string
	)
	switch {
	case ufwOn:
		policy := ""
		if defaults, err := h.ReadFile(probe.PathUfwDefaults); err == nil {
			policy = shellValue(string(defaults), "DEFAULT_INPUT_POLICY")
		}
		raw["ufwDefaultInputPolicy"] = policy
		switch policy {
		case "accept":
			status, current = StatusWarning, "ufw active, but its default inbound policy is ACCEPT"
		case "":
			status, current = StatusPass, "ufw active"
		default:
			status, current = StatusPass, "ufw active, default inbound policy "+strings.ToUpper(policy)
		}
	case firewalld.active():
		status, current = StatusPass, "firewalld active"
	case nftables.active() && rulesetKnown && !hasInputChain:
		status, current = StatusWarning, "nftables service active, but the loaded ruleset has no input chain"
	case nftables.active():
		status, current = StatusPass, "nftables service active"
	case rulesetKnown && hasInputChain && inputDrop:
		status, current = StatusPass, "nftables ruleset with a default-drop input chain is loaded (no firewall service manages it)"
	case !ufwConfKnown && !ufwUnit.Known && !firewalld.Known && !nftables.Known && !rulesetKnown:
		return unknown("Firewall state could not be read: systemd is not available and no ufw configuration was found", raw)
	default:
		status, current = StatusFail, "No active host firewall (ufw, firewalld or nftables)"
	}
	return Outcome{Status: status, Summary: current, CurrentValue: current, Raw: raw}
}

// ---- LNX-AUDIT-001 ----

func checkAuditd(ctx context.Context, h probe.Host, _ Options) Outcome {
	unit := readUnit(ctx, h, "auditd.service")
	if !unit.Known {
		return unknown("systemd is not available, so the state of auditd could not be read", nil)
	}
	raw := map[string]any{"installed": unit.installed(), "active": unit.active(), "enabledAtBoot": unit.enabled()}
	if !unit.installed() {
		current := "auditd is not installed"
		return Outcome{Status: StatusFail, Summary: current, CurrentValue: current, Raw: raw}
	}
	if !unit.active() {
		current := fmt.Sprintf("auditd is installed but not running (%s)", unit.Active)
		return Outcome{Status: StatusFail, Summary: current, CurrentValue: current, Raw: raw}
	}

	status := StatusPass
	notes := []string{"auditd running"}
	if unit.enabled() {
		notes = append(notes, "enabled at boot")
	} else {
		status = worst(status, StatusWarning)
		notes = append(notes, "not enabled at boot")
	}
	if h.Elevated() {
		if out, err := h.Run(ctx, probe.CmdAuditctlList); err == nil && out.ExitCode == 0 {
			rules := 0
			for _, line := range strings.Split(out.Stdout, "\n") {
				if strings.HasPrefix(strings.TrimSpace(line), "-") {
					rules++
				}
			}
			raw["rulesLoaded"] = rules
			if rules == 0 {
				status = worst(status, StatusWarning)
				notes = append(notes, "no audit rules loaded")
			} else {
				notes = append(notes, plural(rules, "audit rule loaded", "audit rules loaded"))
			}
		}
	}

	needsElev := false
	sudo := readSudoers(h)
	raw["sudoInstalled"] = sudo.installed
	if sudo.installed {
		raw["sudoersFilesRead"] = sudo.filesRead
		raw["sudoersFilesNotRead"] = sudo.filesNotRead
		passwordless := sudo.broadNoPasswd + sudo.noAuthenticate
		if sudo.filesRead > 0 {
			raw["sudoersRules"] = sudo.rules
			raw["sudoersNoPasswdAllRules"] = sudo.broadNoPasswd
			raw["sudoersNoAuthenticateDefaults"] = sudo.noAuthenticate
		}
		switch {
		case passwordless > 0:
			// Found is found, whatever else could not be read.
			status = worst(status, StatusWarning)
			notes = append(notes, plural(passwordless, "sudoers entry grants", "sudoers entries grant")+" every command without a password")
		case sudo.filesNotRead > 0:
			status = worst(status, StatusUnknown)
			needsElev = sudo.needsElevation && !h.Elevated()
			notes = append(notes, "sudoers not fully read ("+plural(sudo.filesNotRead, "file", "files")+" not read)")
		default:
			notes = append(notes, "no NOPASSWD: ALL rule in sudoers")
		}
	}

	current := strings.Join(notes, ", ")
	summary := current + "; " + logForwardingNote(ctx, h, raw)
	return Outcome{
		Status:         status,
		Summary:        summary,
		CurrentValue:   current,
		Raw:            raw,
		NeedsElevation: needsElev && status == StatusUnknown,
	}
}
