package checks

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// catalogPath is the portal's manual control catalog, relative to this
// package. The agent's facts upgrade these controls from manual to automated,
// so every agent check must name a control that exists there.
var catalogPath = filepath.Join("..", "..", "..", "src", "M365-Assess", "controls", "manual-controls.json")

type catalogControl struct {
	CheckID  string `json:"checkId"`
	Surface  string `json:"surface"`
	Severity string `json:"severity"`
}

func TestChecksMatchTheControlCatalog(t *testing.T) {
	data, err := os.ReadFile(catalogPath)
	if err != nil {
		t.Fatalf("reading the control catalog: %v", err)
	}
	var catalog struct {
		Controls []catalogControl `json:"controls"`
	}
	if err := json.Unmarshal(data, &catalog); err != nil {
		t.Fatalf("the control catalog is not valid JSON: %v", err)
	}
	byID := make(map[string]catalogControl, len(catalog.Controls))
	for _, c := range catalog.Controls {
		byID[c.CheckID] = c
	}

	// Which catalog surface each (operating system, device kind) reports on.
	surfaces := map[string]string{
		probe.OSWindows + "/" + KindWorkstation: "endpoint-windows",
		probe.OSWindows + "/" + KindServer:      "server-windows",
		probe.OSLinux + "/" + KindServer:        "server-linux",
		probe.OSMacOS + "/" + KindWorkstation:   "endpoint-macos",
	}
	for _, c := range All() {
		control, ok := byID[c.ID]
		if !ok {
			t.Errorf("%s is not in manual-controls.json; a fact for it would upgrade nothing", c.ID)
			continue
		}
		if want := surfaces[c.OS+"/"+c.Kind]; control.Surface != want {
			t.Errorf("%s runs on %s %s (surface %s) but the catalog files it under %s", c.ID, c.OS, c.Kind, want, control.Surface)
		}
		if control.Severity != c.Severity {
			t.Errorf("%s severity is %s in the agent and %s in the catalog", c.ID, c.Severity, control.Severity)
		}
	}
}
