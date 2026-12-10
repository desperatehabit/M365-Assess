package checks

import (
	"context"
	"fmt"
	"net"
	"sort"
	"strconv"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// ---- LNX-SERVICES-001 ----

// Listener scopes.
const (
	scopeLoopback = "loopback"
	scopeExposed  = "exposed"
)

// maxListenersReported caps the listener list kept as evidence.
const maxListenersReported = 200

// maxPortsInSummary caps the ports named in the one-line summary.
const maxPortsInSummary = 12

// listener is one listening socket.
type listener struct {
	Protocol string `json:"protocol"`
	Address  string `json:"address"`
	Port     int    `json:"port"`
	// Scope is scopeLoopback when only this machine can reach the socket.
	Scope string `json:"scope"`
	// Service names a legacy service that conventionally uses the port.
	Service string `json:"service,omitempty"`
}

// legacyService is a service identified by the port it conventionally uses.
// The agent does not read which process owns a socket, so the name is what
// the port usually means, not proof of what is listening.
type legacyService struct {
	// protocol is "tcp", "udp", or "" for both.
	protocol string
	low      int
	high     int
	name     string
	// cleartext services carry logins or data unencrypted and fail the
	// check. The others are rarely needed on a server and are a warning.
	cleartext bool
}

var legacyServices = []legacyService{
	{"tcp", 21, 21, "FTP", true},
	{"tcp", 23, 23, "Telnet", true},
	{"udp", 69, 69, "TFTP", true},
	{"tcp", 512, 512, "rexec", true},
	{"tcp", 513, 513, "rlogin", true},
	// rsh and syslog-over-TCP share port 514; the port alone cannot say which.
	{"tcp", 514, 514, "rsh or syslog over TCP", false},
	{"", 7, 7, "echo", false},
	{"", 9, 9, "discard", false},
	{"", 13, 13, "daytime", false},
	{"", 19, 19, "chargen", false},
	{"", 37, 37, "time", false},
	{"tcp", 79, 79, "finger", false},
	{"", 111, 111, "rpcbind", false},
	{"udp", 177, 177, "XDMCP", false},
	{"tcp", 873, 873, "rsync daemon", false},
	{"tcp", 6000, 6063, "X11", false},
}

func legacyServiceFor(protocol string, port int) (legacyService, bool) {
	for _, s := range legacyServices {
		if (s.protocol == "" || s.protocol == protocol) && port >= s.low && port <= s.high {
			return s, true
		}
	}
	return legacyService{}, false
}

// listenerScope classifies a local address as printed by ss: "0.0.0.0", "*",
// "[::]", "127.0.0.53%lo", "[fe80::1]%eth0". Anything that is not provably a
// loopback address counts as exposed.
func listenerScope(address string) string {
	host := address
	if i := strings.IndexByte(host, '%'); i >= 0 {
		host = host[:i]
	}
	host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
	if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
		return scopeLoopback
	}
	return scopeExposed
}

// parseListeners reads `ss -H -l -n -t -u`: one socket per line, with the
// local address and port in the fifth column.
func parseListeners(output string) []listener {
	var out []listener
	for _, line := range strings.Split(output, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 5 {
			continue
		}
		protocol := strings.ToLower(fields[0])
		if protocol != "tcp" && protocol != "udp" {
			continue
		}
		local := fields[4]
		split := strings.LastIndexByte(local, ':')
		if split <= 0 {
			continue
		}
		port, err := strconv.Atoi(local[split+1:])
		if err != nil || port <= 0 || port > 65535 {
			continue
		}
		l := listener{Protocol: protocol, Address: local[:split], Port: port, Scope: listenerScope(local[:split])}
		if s, ok := legacyServiceFor(protocol, port); ok {
			l.Service = s.name
		}
		out = append(out, l)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Protocol != b.Protocol {
			return a.Protocol < b.Protocol
		}
		if a.Port != b.Port {
			return a.Port < b.Port
		}
		return a.Address < b.Address
	})
	return out
}

func portLabel(protocol string, port int) string {
	return fmt.Sprintf("%s/%d", protocol, port)
}

func checkListeningServices(ctx context.Context, h probe.Host, _ Options) Outcome {
	out, err := h.Run(ctx, probe.CmdSsListening)
	if err != nil {
		return probeFailed("Listening sockets", nil, err)
	}
	if out.ExitCode != 0 {
		return unknown("Listening sockets could not be read", map[string]any{"exitCode": out.ExitCode})
	}
	listeners := parseListeners(out.Stdout)

	var (
		exposedPorts = []string{}
		cleartext    = []string{}
		rarelyNeeded = []string{}
		seen         = map[string]bool{}
		loopbackOnly int
	)
	for _, l := range listeners {
		if l.Scope != scopeExposed {
			loopbackOnly++
			continue
		}
		label := portLabel(l.Protocol, l.Port)
		if seen[label] {
			// The same port on IPv4 and IPv6, or on several addresses.
			continue
		}
		seen[label] = true
		exposedPorts = append(exposedPorts, label)
		if s, ok := legacyServiceFor(l.Protocol, l.Port); ok {
			named := fmt.Sprintf("%s (%s)", s.name, label)
			if s.cleartext {
				cleartext = append(cleartext, named)
			} else {
				rarelyNeeded = append(rarelyNeeded, named)
			}
		}
	}

	reported := listeners
	if len(reported) > maxListenersReported {
		reported = reported[:maxListenersReported]
	}
	raw := map[string]any{
		"listeners":            reported,
		"listenerCount":        len(listeners),
		"exposedPorts":         exposedPorts,
		"loopbackOnlySockets":  loopbackOnly,
		"cleartextServices":    cleartext,
		"rarelyNeededServices": rarelyNeeded,
	}

	open := "no service listens beyond loopback"
	if n := len(exposedPorts); n > 0 {
		shown := exposedPorts
		more := ""
		if n > maxPortsInSummary {
			shown = shown[:maxPortsInSummary]
			more = fmt.Sprintf(" and %d more", n-maxPortsInSummary)
		}
		open = plural(n, "port open", "ports open") + " beyond loopback: " + strings.Join(shown, ", ") + more
	}

	var (
		status  Status
		current string
	)
	switch {
	case len(cleartext) > 0:
		status = StatusFail
		current = "Legacy cleartext service listening beyond loopback: " + strings.Join(cleartext, ", ")
		if len(rarelyNeeded) > 0 {
			current += "; also " + strings.Join(rarelyNeeded, ", ")
		}
	case len(rarelyNeeded) > 0:
		status = StatusWarning
		current = "Rarely needed service listening beyond loopback: " + strings.Join(rarelyNeeded, ", ")
	default:
		status = StatusPass
		current = "No legacy cleartext service listening; " + open
	}
	summary := current
	if status != StatusPass {
		summary += "; " + open
	}
	return Outcome{Status: status, Summary: summary, CurrentValue: current, Raw: raw}
}
