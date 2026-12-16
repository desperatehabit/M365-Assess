package checks

import (
	"context"
	"regexp"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// RemoteControl holds non-secret local remote-control endpoint identifiers
// discovered on the host (MeshCentral MeshAgent and/or RustDesk). Any tool not
// installed leaves its fields empty.
type RemoteControl struct {
	MeshNodeID  string
	MeshGroupID string
	RustDeskID  string
}

var (
	reSafeMeshID   = regexp.MustCompile(`^[A-Za-z0-9/_:@.$-]{4,160}$`)
	reSafeRustDesk = regexp.MustCompile(`^[A-Za-z0-9_-]{4,64}$`)
)

func cleanMeshID(raw string) string {
	s := strings.Trim(strings.TrimSpace(raw), `"'`)
	if s == "" || !reSafeMeshID.MatchString(s) {
		return ""
	}
	return s
}

func cleanRustDeskID(raw string) string {
	s := strings.Trim(strings.TrimSpace(raw), `"'`)
	if s == "" || !reSafeRustDesk.MatchString(s) {
		return ""
	}
	return s
}

// DiscoverRemoteControl reads local non-secret MeshAgent and RustDesk
// identifiers from allowlisted host locations. Discovery never fails a
// check-in: absent tools or unreadable entries simply leave fields empty.
func DiscoverRemoteControl(ctx context.Context, h probe.Host) RemoteControl {
	switch h.OS() {
	case probe.OSWindows:
		return discoverRemoteControlWindows(h)
	case probe.OSLinux:
		return discoverRemoteControlLinux(ctx, h)
	case probe.OSMacOS:
		return discoverRemoteControlMacOS(ctx, h)
	default:
		return RemoteControl{}
	}
}

func discoverRemoteControlWindows(h probe.Host) RemoteControl {
	var rc RemoteControl
	if nodeID, err := h.RegString(probe.RegKeyMeshAgent2, "NodeId"); err == nil {
		rc.MeshNodeID = cleanMeshID(nodeID)
	}
	if meshID, err := h.RegString(probe.RegKeyMeshAgent2, "MeshId"); err == nil {
		rc.MeshGroupID = cleanMeshID(meshID)
	}
	return rc
}

func discoverRemoteControlLinux(ctx context.Context, h probe.Host) RemoteControl {
	var rc RemoteControl
	if out, err := h.Run(ctx, probe.CmdLinuxMeshAgentNodeID); err == nil && out.ExitCode == 0 {
		for _, line := range strings.Split(out.Stdout, "\n") {
			if id := cleanMeshID(line); id != "" {
				rc.MeshNodeID = id
				break
			}
		}
	}
	if data, err := h.ReadFile(probe.PathMeshAgentMsh); err == nil {
		for _, line := range strings.Split(string(data), "\n") {
			k, v, ok := strings.Cut(strings.TrimSpace(line), "=")
			if ok && strings.EqualFold(strings.TrimSpace(k), "MeshID") {
				rc.MeshGroupID = cleanMeshID(v)
				break
			}
		}
	}
	if out, err := h.Run(ctx, probe.CmdLinuxRustDeskID); err == nil && out.ExitCode == 0 {
		for _, line := range strings.Split(out.Stdout, "\n") {
			if id := cleanRustDeskID(line); id != "" {
				rc.RustDeskID = id
				break
			}
		}
	}
	return rc
}

func discoverRemoteControlMacOS(ctx context.Context, h probe.Host) RemoteControl {
	var rc RemoteControl
	if out, err := h.Run(ctx, probe.CmdMacMeshAgentNodeID); err == nil && out.ExitCode == 0 {
		for _, line := range strings.Split(out.Stdout, "\n") {
			if id := cleanMeshID(line); id != "" {
				rc.MeshNodeID = id
				break
			}
		}
	}
	return rc
}
