package checks

import (
	"context"
	"errors"
	"regexp"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

var macChecks = []Check{
	{
		ID: "MAC-BASE-001", FactKind: "custom", Severity: "High",
		Setting: "macOS Endpoint Baseline (FileVault, Firewall, Gatekeeper, MDM Enrolment)",
		OS:      probe.OSMacOS, Kind: KindWorkstation, Privilege: PrivilegeNone,
		Measures:         "Whether FileVault is on (`fdesetup status`), the Application Firewall is on (`socketfilterfw --getglobalstate`), Gatekeeper assessments are enabled (`spctl --status`) and the Mac is enrolled in an MDM service (`profiles status -type enrollment`).",
		NotAssessed:      "Recovery-key escrow, automatic security updates, the EDR sensor, firewall stealth mode and per-application rules, and which MDM service the Mac is enrolled in.",
		RecommendedValue: "FileVault on; Application Firewall on; Gatekeeper enabled; enrolled in an MDM service",
		Run:              checkMacBaseline,
	},
}

// ---- MAC-BASE-001 ----

// Each parser below reads the output of one Apple tool and returns a status,
// a short value for the summary, and ok. ok is false when the output is not
// one of the forms the parser knows; the check then reports that setting as
// not determined instead of guessing. The raw output is never kept: it can
// name a user account or an MDM server.

// parseFileVaultStatus reads `fdesetup status`: "FileVault is On." or
// "FileVault is Off.", with a second line while a conversion is running.
func parseFileVaultStatus(output string) (status Status, value string, ok bool) {
	text := strings.ToLower(output)
	switch {
	case strings.Contains(text, "decryption in progress"):
		return StatusFail, "being turned off (decryption in progress)", true
	case strings.Contains(text, "encryption in progress"):
		return StatusWarning, "encryption in progress", true
	case strings.Contains(text, "filevault is on"):
		return StatusPass, "on", true
	case strings.Contains(text, "filevault is off"):
		return StatusFail, "off", true
	}
	return StatusUnknown, "", false
}

var reFirewallState = regexp.MustCompile(`\(\s*State\s*=\s*(\d+)\s*\)`)

// parseFirewallState reads `socketfilterfw --getglobalstate`:
// "Firewall is enabled. (State = 1)" or "Firewall is disabled. (State = 0)".
// State 2 is on with every incoming connection blocked.
func parseFirewallState(output string) (status Status, value string, ok bool) {
	if m := reFirewallState.FindStringSubmatch(output); m != nil {
		switch m[1] {
		case "0":
			return StatusFail, "off", true
		case "1":
			return StatusPass, "on", true
		case "2":
			return StatusPass, "on (blocking all incoming connections)", true
		}
		return StatusUnknown, "", false
	}
	text := strings.ToLower(output)
	switch {
	case strings.Contains(text, "firewall is disabled"):
		return StatusFail, "off", true
	case strings.Contains(text, "firewall is enabled"):
		return StatusPass, "on", true
	}
	return StatusUnknown, "", false
}

// parseGatekeeperStatus reads `spctl --status`: "assessments enabled" or
// "assessments disabled".
func parseGatekeeperStatus(output string) (status Status, value string, ok bool) {
	text := strings.ToLower(output)
	switch {
	case strings.Contains(text, "assessments enabled"):
		return StatusPass, "enabled", true
	case strings.Contains(text, "assessments disabled"):
		return StatusFail, "disabled", true
	}
	return StatusUnknown, "", false
}

// parseMDMEnrolment reads `profiles status -type enrollment`, which prints
// "MDM enrollment: Yes (User Approved)" or "MDM enrollment: No".
func parseMDMEnrolment(output string) (status Status, value string, ok bool) {
	for _, line := range strings.Split(output, "\n") {
		key, answer, found := strings.Cut(line, ":")
		if !found || !strings.EqualFold(strings.TrimSpace(key), "MDM enrollment") {
			continue
		}
		answer = strings.ToLower(strings.TrimSpace(answer))
		switch {
		case strings.HasPrefix(answer, "yes") && strings.Contains(answer, "user approved"):
			return StatusPass, "enrolled (user approved)", true
		case strings.HasPrefix(answer, "yes"):
			return StatusPass, "enrolled", true
		case strings.HasPrefix(answer, "no"):
			return StatusFail, "not enrolled", true
		}
		return StatusUnknown, "", false
	}
	return StatusUnknown, "", false
}

// macProbe is one of the four settings MAC-BASE-001 reads.
type macProbe struct {
	id probe.CommandID
	// name is used in the summary, key in the evidence.
	name, key string
	parse     func(output string) (Status, string, bool)
}

var macBaselineProbes = []macProbe{
	{probe.CmdMacFileVault, "FileVault", "fileVault", parseFileVaultStatus},
	{probe.CmdMacFirewall, "Application Firewall", "applicationFirewall", parseFirewallState},
	{probe.CmdMacGatekeeper, "Gatekeeper", "gatekeeper", parseGatekeeperStatus},
	{probe.CmdMacMDMEnrolment, "MDM", "mdmEnrolment", parseMDMEnrolment},
}

func checkMacBaseline(ctx context.Context, h probe.Host, _ Options) Outcome {
	raw := map[string]any{}
	var (
		statuses      []Status
		parts         []string
		notUnderstood []string
	)
	for _, p := range macBaselineProbes {
		out, err := h.Run(ctx, p.id)
		if err != nil {
			statuses = append(statuses, StatusUnknown)
			parts = append(parts, p.name+" not determined")
			raw[p.key] = "not determined"
			if errors.Is(err, probe.ErrNotFound) {
				raw[p.key] = "not determined (tool not present)"
			}
			continue
		}
		// Some of these tools exit non-zero to report "off", so the exit
		// code is not an error here; only the text decides.
		status, value, ok := p.parse(out.Stdout)
		if !ok {
			statuses = append(statuses, StatusUnknown)
			parts = append(parts, p.name+" not determined")
			raw[p.key] = "not determined"
			notUnderstood = append(notUnderstood, string(p.id))
			continue
		}
		statuses = append(statuses, status)
		parts = append(parts, p.name+" "+value)
		raw[p.key] = value
	}
	if len(notUnderstood) > 0 {
		raw["error"] = "checks: " + strings.Join(notUnderstood, ", ") + " printed unexpected output"
	}
	current := strings.Join(parts, "; ")
	return Outcome{Status: worst(statuses...), Summary: current, CurrentValue: current, Raw: raw}
}

// ---- identity ----

var reIORegSerial = regexp.MustCompile(`"IOPlatformSerialNumber"\s*=\s*"([^"]*)"`)

// parseSwVers reads `sw_vers`: "ProductName:", "ProductVersion:" and
// "BuildVersion:" lines.
func parseSwVers(output string) (name, version string) {
	for _, line := range strings.Split(output, "\n") {
		key, value, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		switch strings.TrimSpace(key) {
		case "ProductName":
			name = strings.TrimSpace(value)
		case "ProductVersion":
			version = strings.TrimSpace(value)
		}
	}
	return name, version
}

// parseIORegSerial reads the hardware serial number from
// `ioreg -rd1 -c IOPlatformExpertDevice`.
func parseIORegSerial(output string) string {
	if m := reIORegSerial.FindStringSubmatch(output); m != nil {
		return m[1]
	}
	return ""
}

func identifyMacOS(ctx context.Context, h probe.Host) Identity {
	id := Identity{OSName: "macOS", Kind: KindWorkstation}
	if out, err := h.Run(ctx, probe.CmdMacOSVersion); err == nil && out.ExitCode == 0 {
		name, version := parseSwVers(out.Stdout)
		if name != "" {
			id.OSName = name
		}
		id.OSVersion = version
	}
	if out, err := h.Run(ctx, probe.CmdMacSerial); err == nil && out.ExitCode == 0 {
		id.Serial = cleanSerial(parseIORegSerial(out.Stdout))
	}
	return id
}
