package checks

import (
	"context"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
)

func TestDiscoverRemoteControlWindows(t *testing.T) {
	h := probetest.Windows().
		SetString(probe.RegKeyMeshAgent2, "NodeId", "node//abc123@XYZ$99").
		SetString(probe.RegKeyMeshAgent2, "MeshId", "mesh//group01")

	got := DiscoverRemoteControl(context.Background(), h)
	if got.MeshNodeID != "node//abc123@XYZ$99" {
		t.Errorf("MeshNodeID = %q, want %q", got.MeshNodeID, "node//abc123@XYZ$99")
	}
	if got.MeshGroupID != "mesh//group01" {
		t.Errorf("MeshGroupID = %q, want %q", got.MeshGroupID, "mesh//group01")
	}
}

func TestDiscoverRemoteControlLinux(t *testing.T) {
	h := probetest.Linux().
		SetCommand(probe.CmdLinuxMeshAgentNodeID, "node//linuxNode@123\n").
		SetCommand(probe.CmdLinuxRustDeskID, "123456789\n").
		SetFile(probe.PathMeshAgentMsh, "MeshName=Workstations\nMeshID=0xEDBE1BE99\n")

	got := DiscoverRemoteControl(context.Background(), h)
	if got.MeshNodeID != "node//linuxNode@123" {
		t.Errorf("MeshNodeID = %q, want %q", got.MeshNodeID, "node//linuxNode@123")
	}
	if got.MeshGroupID != "0xEDBE1BE99" {
		t.Errorf("MeshGroupID = %q, want %q", got.MeshGroupID, "0xEDBE1BE99")
	}
	if got.RustDeskID != "123456789" {
		t.Errorf("RustDeskID = %q, want %q", got.RustDeskID, "123456789")
	}
}

func TestDiscoverRemoteControlMacOS(t *testing.T) {
	h := probetest.MacOS().
		SetCommand(probe.CmdMacMeshAgentNodeID, "node//macNode$42\n")

	got := DiscoverRemoteControl(context.Background(), h)
	if got.MeshNodeID != "node//macNode$42" {
		t.Errorf("MeshNodeID = %q, want %q", got.MeshNodeID, "node//macNode$42")
	}
}

func TestDiscoverRemoteControlRejectsUnsafeValues(t *testing.T) {
	h := probetest.Windows().
		SetString(probe.RegKeyMeshAgent2, "NodeId", "bad value; rm -rf /")
	got := DiscoverRemoteControl(context.Background(), h)
	if got.MeshNodeID != "" {
		t.Errorf("expected unsafe NodeId to be rejected, got %q", got.MeshNodeID)
	}
}
