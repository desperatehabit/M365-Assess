package checks

import (
	"context"
	"regexp"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// ---- LNX-AUDIT-001: log forwarding ----

var (
	// reRsyslogLegacyForward matches a legacy forwarding action at the end of
	// a rule: "@host" (UDP) or "@@host" (TCP), optionally with options in
	// parentheses and a template after a semicolon.
	reRsyslogLegacyForward = regexp.MustCompile(`\s@@?\(?[A-Za-z0-9\[][^\s;]*\s*(?:;.*)?$`)
	// reRsyslogLegacyRelp matches the legacy RELP action ":omrelp:host:port".
	reRsyslogLegacyRelp = regexp.MustCompile(`\s:omrelp:\S+`)
	// reRsyslogActionForward matches a RainerScript action whose output
	// module sends to another host.
	reRsyslogActionForward = regexp.MustCompile(`(?i)\btype\s*=\s*"(omfwd|omrelp|omhttp|omkafka|omelasticsearch)"`)
)

// countRsyslogForwarding counts the actions in one rsyslog configuration
// file that send messages to another host. It returns a count and nothing
// else: targets, and any credential an output module is given, stay on the
// machine.
func countRsyslogForwarding(conf string) int {
	count := 0
	var script strings.Builder
	for _, line := range strings.Split(conf, "\n") {
		line = strings.TrimRight(line, "\r")
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		script.WriteString(line)
		script.WriteString("\n")
		// Legacy directives ("$ActionQueueType ...") configure an action but
		// are not one.
		if strings.HasPrefix(trimmed, "$") {
			continue
		}
		if reRsyslogLegacyForward.MatchString(line) || reRsyslogLegacyRelp.MatchString(line) {
			count++
		}
	}
	return count + len(reRsyslogActionForward.FindAllString(script.String(), -1))
}

// logForwardingNote records, as evidence, whether rsyslog or
// systemd-journal-upload sends logs to another host, and returns a phrase for
// the summary. It is not graded: a log shipper from another product (a SIEM
// agent, Fluent Bit, Vector) is not visible to the agent, so finding nothing
// here does not show that logs stay on the machine.
func logForwardingNote(ctx context.Context, h probe.Host, raw map[string]any) string {
	actions, read := 0, false
	if conf, err := h.ReadFile(probe.PathRsyslogConf); err == nil {
		read = true
		actions += countRsyslogForwarding(string(conf))
	}
	if files, err := h.Glob(probe.PathRsyslogDir + "/*.conf"); err == nil {
		for _, file := range files {
			if conf, err := h.ReadFile(file); err == nil {
				read = true
				actions += countRsyslogForwarding(string(conf))
			}
		}
	}
	rsyslog := readUnit(ctx, h, "rsyslog.service")
	journalUpload := readUnit(ctx, h, "systemd-journal-upload.service")
	if read {
		raw["rsyslogForwardingActions"] = actions
	}
	if rsyslog.Known {
		raw["rsyslogActive"] = rsyslog.active()
	}
	if journalUpload.Known {
		raw["journalUploadActive"] = journalUpload.active()
	}

	rsyslogForwards := actions > 0 && (!rsyslog.Known || rsyslog.active())
	raw["logForwardingDetected"] = rsyslogForwards || journalUpload.active()
	switch {
	case rsyslogForwards && journalUpload.active():
		return "rsyslog and systemd-journal-upload forward logs to another host"
	case rsyslogForwards:
		return "rsyslog forwards logs to another host (" + plural(actions, "forwarding action", "forwarding actions") + ")"
	case journalUpload.active():
		return "systemd-journal-upload forwards logs to another host"
	case actions > 0:
		return "rsyslog has log forwarding configured but is not running"
	default:
		return "no rsyslog or journald log forwarding found (a log shipper from another product is not visible to the agent)"
	}
}
