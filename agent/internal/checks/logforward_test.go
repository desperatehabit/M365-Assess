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

func TestCountRsyslogForwarding(t *testing.T) {
	cases := []struct {
		name, conf string
		want       int
	}{
		{"empty", "", 0},
		{"local files only", "*.*;auth,authpriv.none\t-/var/log/syslog\nauth,authpriv.*\t/var/log/auth.log\nmail.err\t/var/log/mail.err\n", 0},
		{"legacy TCP forward", "*.* @@logs.example.net:6514\n", 1},
		{"legacy UDP forward to an address", "*.* @192.0.2.50:514\n", 1},
		{"legacy forward with options", "auth,authpriv.* @(z9)logs.example.net\n", 1},
		{"legacy forward to an IPv6 address", "*.* @@[2001:db8::10]:514\n", 1},
		{"legacy forward with a template", "*.* @@logs.example.net:514;RSYSLOG_ForwardFormat\n", 1},
		{"legacy RELP forward", "*.* :omrelp:logs.example.net:2514\n", 1},
		{"action on one line", "*.* action(type=\"omfwd\" target=\"logs.example.net\" port=\"6514\" protocol=\"tcp\")\n", 1},
		{"action spread over several lines", "*.* action(\n    type=\"omfwd\"\n    target=\"logs.example.net\"\n    port=\"6514\"\n)\n", 1},
		{"action type in another case, spaced", "action( Type = \"OMFWD\" Target=\"logs.example.net\" )\n", 1},
		{"RELP, HTTP, Kafka and Elasticsearch outputs", strings.Join([]string{
			"action(type=\"omrelp\" target=\"logs.example.net\" port=\"2514\")",
			"action(type=\"omhttp\" server=\"logs.example.net\")",
			"action(type=\"omkafka\" broker=[\"logs.example.net:9092\"] topic=\"syslog\")",
			"action(type=\"omelasticsearch\" server=\"logs.example.net\")",
		}, "\n"), 4},
		{"local output modules are not forwarding", strings.Join([]string{
			"module(load=\"imuxsock\")",
			"action(type=\"omfile\" file=\"/var/log/messages\")",
			"*.emerg :omusrmsg:*",
			"action(type=\"omjournal\")",
		}, "\n"), 0},
		{"commented-out forward", "# *.* @@logs.example.net:6514\n#action(type=\"omfwd\" target=\"logs.example.net\")\n", 0},
		{"legacy directives are not actions", "$ActionQueueType LinkedList\n$IncludeConfig /etc/rsyslog.d/*.conf\n$ActionResumeRetryCount -1\n", 0},
		{"two forwards among local rules", "*.* /var/log/syslog\n*.* @@logs.example.net:6514\nauth.* @192.0.2.50\n", 2},
		{"windows line endings", "*.* @@logs.example.net:6514\r\n", 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := countRsyslogForwarding(tc.conf); got != tc.want {
				t.Errorf("countRsyslogForwarding = %d, want %d", got, tc.want)
			}
		})
	}
}

func TestLogForwardingIsEvidenceNotAGrade(t *testing.T) {
	const forward = "*.* action(type=\"omfwd\" target=\"logs.example.net\" port=\"6514\" protocol=\"tcp\")\n"
	audited := func() *probetest.Host {
		return unit(systemd(), "auditd.service", "loaded", "active", "enabled")
	}
	cases := []struct {
		name     string
		host     func() *probetest.Host
		contains string
		wantRaw  map[string]any
	}{
		{"nothing forwards", func() *probetest.Host {
			h := audited().SetFile(probe.PathRsyslogConf, "*.* /var/log/syslog\n")
			return unit(h, "rsyslog.service", "loaded", "active", "enabled")
		}, "no rsyslog or journald log forwarding found",
			map[string]any{"logForwardingDetected": false, "rsyslogForwardingActions": 0, "rsyslogActive": true}},
		{"no rsyslog at all", audited, "no rsyslog or journald log forwarding found",
			map[string]any{"logForwardingDetected": false}},
		{"rsyslog forwards from a drop-in file", func() *probetest.Host {
			h := audited().SetFile(probe.PathRsyslogConf, "*.* /var/log/syslog\n").
				SetFile("/etc/rsyslog.d/60-forward.conf", forward).
				SetFile("/etc/rsyslog.d/60-forward.conf.disabled", forward)
			return unit(h, "rsyslog.service", "loaded", "active", "enabled")
		}, "rsyslog forwards logs to another host (1 forwarding action)",
			map[string]any{"logForwardingDetected": true, "rsyslogForwardingActions": 1, "rsyslogActive": true}},
		{"forwarding configured but rsyslog stopped", func() *probetest.Host {
			h := audited().SetFile(probe.PathRsyslogConf, forward+"*.* @@logs.example.net:6514\n")
			return unit(h, "rsyslog.service", "loaded", "inactive", "disabled")
		}, "rsyslog has log forwarding configured but is not running",
			map[string]any{"logForwardingDetected": false, "rsyslogForwardingActions": 2, "rsyslogActive": false}},
		{"forwarding configured, rsyslog state unknown", func() *probetest.Host {
			return audited().SetFile(probe.PathRsyslogConf, forward)
		}, "rsyslog forwards logs to another host", map[string]any{"logForwardingDetected": true, "rsyslogForwardingActions": 1}},
		{"journal upload running", func() *probetest.Host {
			return unit(audited(), "systemd-journal-upload.service", "loaded", "active", "enabled")
		}, "systemd-journal-upload forwards logs to another host",
			map[string]any{"logForwardingDetected": true, "journalUploadActive": true}},
		{"both", func() *probetest.Host {
			h := audited().SetFile(probe.PathRsyslogConf, forward)
			h = unit(h, "rsyslog.service", "loaded", "active", "enabled")
			return unit(h, "systemd-journal-upload.service", "loaded", "active", "enabled")
		}, "rsyslog and systemd-journal-upload forward logs to another host",
			map[string]any{"logForwardingDetected": true, "rsyslogForwardingActions": 1, "rsyslogActive": true, "journalUploadActive": true}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := run(t, tc.host(), "LNX-AUDIT-001", Options{})
			// Whatever the forwarding state, the grade is the auditd grade.
			wantStatus(t, r, StatusPass, "auditd running, enabled at boot")
			if !strings.Contains(r.Summary, tc.contains) {
				t.Errorf("summary %q does not mention %q", r.Summary, tc.contains)
			}
			if strings.Contains(r.CurrentValue, "forward") {
				t.Errorf("current value %q carries the forwarding note; it belongs in the summary only", r.CurrentValue)
			}
			for key, want := range tc.wantRaw {
				if !reflect.DeepEqual(r.Raw[key], want) {
					t.Errorf("raw[%q] = %v, want %v", key, r.Raw[key], want)
				}
			}
			encoded, err := json.Marshal(r.Raw)
			if err != nil {
				t.Fatal(err)
			}
			if reported := string(encoded) + r.Summary; strings.Contains(reported, "example.net") || strings.Contains(reported, "6514") {
				t.Errorf("the result carries the forwarding target: %s", reported)
			}
		})
	}
}
