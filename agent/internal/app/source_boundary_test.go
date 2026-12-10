package app

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// TestSourceBoundary pins, by reading the module's own source, where the
// agent is allowed to start a process, write a file or open a socket. A
// change that adds one of these somewhere new fails here and has to be made
// deliberately, by editing this table.
//
// It is a tripwire for review, not a proof: the allowlists in internal/probe
// and their tests are what bound the agent at run time.
func TestSourceBoundary(t *testing.T) {
	rules := []struct {
		what    string
		pattern *regexp.Regexp
		// allowed lists path prefixes (slash-separated, relative to the
		// module root) in which the pattern may appear.
		allowed []string
	}{
		{
			what:    "starts a process",
			pattern: regexp.MustCompile(`"os/exec"|\bexec\.Command|\bos\.StartProcess|\bsyscall\.(Exec|ForkExec|StartProcess)|\bwindows\.CreateProcess`),
			allowed: []string{"internal/probe/exec.go", "internal/probe/host_windows.go", "internal/probe/host_linux.go"},
		},
		{
			what:    "listens for inbound connections",
			pattern: regexp.MustCompile(`\bnet\.Listen|\bListenConfig\b|ListenAndServe|\bhttp\.Serve|\.Serve\(|\bnet\.FileListener`),
			allowed: []string{"internal/ci/"},
		},
		{
			what:    "writes to the file system",
			pattern: regexp.MustCompile(`\bos\.(WriteFile|Create|CreateTemp|OpenFile|Mkdir|MkdirAll|MkdirTemp|Remove|RemoveAll|Rename|Chmod|Chown|Truncate|Symlink|Link)\b`),
			allowed: []string{"internal/state/", "internal/app/output.go", "internal/ci/"},
		},
		{
			what:    "writes to the registry",
			pattern: regexp.MustCompile(`registry\.(CreateKey|DeleteKey|SET_VALUE|CREATE_SUB_KEY|WRITE|ALL_ACCESS)|\.Set(String|DWord|QWord|Binary|Strings|ExpandString)Value\(|\.DeleteValue\(`),
			allowed: nil,
		},
	}

	root := filepath.Join("..", "..")
	if _, err := os.Stat(filepath.Join(root, "go.mod")); err != nil {
		t.Fatalf("module root not found from the test directory: %v", err)
	}
	scanned := 0
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if strings.HasPrefix(rel, "internal/probe/probetest/") {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		scanned++
		for n, line := range strings.Split(string(data), "\n") {
			if strings.HasPrefix(strings.TrimSpace(line), "//") {
				continue
			}
			for _, rule := range rules {
				if !rule.pattern.MatchString(line) {
					continue
				}
				permitted := false
				for _, prefix := range rule.allowed {
					if rel == prefix || (strings.HasSuffix(prefix, "/") && strings.HasPrefix(rel, prefix)) {
						permitted = true
					}
				}
				if !permitted {
					t.Errorf("%s:%d %s outside the places that may: %s", rel, n+1, rule.what, strings.TrimSpace(line))
				}
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if scanned < 15 {
		t.Fatalf("only %d source files scanned; the walk is not seeing the module", scanned)
	}
}
