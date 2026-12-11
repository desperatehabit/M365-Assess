package checks

import (
	"context"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// Identity is what the agent reports about the machine it runs on.
type Identity struct {
	OSName    string
	OSVersion string
	// Serial is empty when the firmware serial is unreadable or a placeholder.
	Serial string
	// Kind is KindWorkstation or KindServer.
	Kind string
}

type windowsIdentity struct {
	Caption     string `json:"caption"`
	Version     string `json:"version"`
	Build       string `json:"build"`
	ProductType int    `json:"productType"`
	Serial      string `json:"serial"`
}

// placeholderSerials are values firmware reports when no serial was set.
var placeholderSerials = map[string]bool{
	"0": true, "none": true, "default string": true, "to be filled by o.e.m.": true,
	"system serial number": true, "not specified": true, "not applicable": true,
	"unknown": true, "n/a": true, "na": true, "chassis serial number": true, "serial number": true,
}

// cleanSerial returns a firmware serial fit to match devices on, or "".
func cleanSerial(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" || placeholderSerials[strings.ToLower(s)] || isRepeated(s) {
		return ""
	}
	return s
}

// isRepeated reports whether s is one character repeated, such as "00000000".
func isRepeated(s string) bool {
	if len(s) < 2 {
		return false
	}
	for i := 1; i < len(s); i++ {
		if s[i] != s[0] {
			return false
		}
	}
	return true
}

// Identify reads the operating system name and version, the firmware serial
// and the device kind. A probe that fails leaves its fields empty; Identify
// never fails outright, because a check-in with partial identity is still
// useful.
func Identify(ctx context.Context, h probe.Host) Identity {
	switch h.OS() {
	case probe.OSWindows:
		return identifyWindows(ctx, h)
	case probe.OSLinux:
		return identifyLinux(h)
	case probe.OSMacOS:
		return identifyMacOS(ctx, h)
	default:
		return Identity{Kind: KindWorkstation}
	}
}

func identifyWindows(ctx context.Context, h probe.Host) Identity {
	id := Identity{OSName: "Windows", Kind: KindWorkstation}
	doc, perr, err := runPS[windowsIdentity](ctx, h, probe.CmdWinIdentity)
	if perr != nil || err != nil {
		return id
	}
	if name := strings.TrimSpace(strings.TrimPrefix(doc.Caption, "Microsoft ")); name != "" {
		id.OSName = name
	}
	id.OSVersion = strings.TrimSpace(doc.Version)
	id.Serial = cleanSerial(doc.Serial)
	// Win32_OperatingSystem.ProductType: 1 workstation, 2 domain controller,
	// 3 server.
	if doc.ProductType == 2 || doc.ProductType == 3 {
		id.Kind = KindServer
	}
	return id
}

// osReleaseValue reads KEY=value from os-release, with or without quotes.
func osReleaseValue(document, key string) string {
	for _, line := range strings.Split(document, "\n") {
		k, v, ok := strings.Cut(strings.TrimSpace(line), "=")
		if ok && k == key {
			return strings.Trim(strings.TrimSpace(v), `"'`)
		}
	}
	return ""
}

func identifyLinux(h probe.Host) Identity {
	id := Identity{OSName: "Linux", Kind: KindServer}
	release, err := h.ReadFile(probe.PathOSRelease)
	if err != nil {
		release, err = h.ReadFile(probe.PathOSReleaseFallback)
	}
	if err == nil {
		doc := string(release)
		if name := osReleaseValue(doc, "PRETTY_NAME"); name != "" {
			id.OSName = name
		} else if name := osReleaseValue(doc, "NAME"); name != "" {
			id.OSName = name
		}
		id.OSVersion = osReleaseValue(doc, "VERSION_ID")
	}
	if serial, err := h.ReadFile(probe.PathProductSerial); err == nil {
		id.Serial = cleanSerial(string(serial))
	}
	return id
}
