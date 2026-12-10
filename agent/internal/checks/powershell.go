package checks

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// utf8BOM is the byte order mark some PowerShell hosts put before output.
const utf8BOM = string(rune(0xFEFF))

// psError is the error document an allowlisted PowerShell script prints when
// its one statement throws.
type psError struct {
	Message string `json:"error"`
	Code    string `json:"code"`
}

// accessDenied reports whether the provider refused the read for lack of
// privilege.
func (e *psError) accessDenied() bool {
	if e == nil {
		return false
	}
	m := strings.ToLower(e.Message)
	return strings.EqualFold(e.Code, "AccessDenied") ||
		strings.Contains(m, "access denied") || strings.Contains(m, "access is denied")
}

// notPresent reports whether the WMI namespace or class does not exist on this
// machine, which means the feature it describes is not installed.
func (e *psError) notPresent() bool {
	if e == nil {
		return false
	}
	switch strings.ToLower(e.Code) {
	case "invalidnamespace", "invalidclass":
		return true
	}
	m := strings.ToLower(e.Message)
	return strings.Contains(m, "invalid namespace") || strings.Contains(m, "invalid class")
}

// psItems is the document a list-producing script prints.
type psItems[T any] struct {
	Items []T `json:"items"`
}

// runPS runs one allowlisted PowerShell command and decodes its JSON output
// into T. A script-level failure comes back as *psError; err is set only when
// the command did not run or printed something that is not the expected JSON.
func runPS[T any](ctx context.Context, h probe.Host, id probe.CommandID) (value T, perr *psError, err error) {
	out, err := h.Run(ctx, id)
	if err != nil {
		return value, nil, err
	}
	text := strings.TrimSpace(strings.TrimPrefix(out.Stdout, utf8BOM))
	if text == "" {
		return value, nil, fmt.Errorf("checks: %s printed nothing (exit code %d)", id, out.ExitCode)
	}
	var failure psError
	if json.Unmarshal([]byte(text), &failure) == nil && failure.Message != "" {
		return value, &failure, nil
	}
	if err := json.Unmarshal([]byte(text), &value); err != nil {
		return value, nil, fmt.Errorf("checks: %s printed unexpected output: %w", id, err)
	}
	return value, nil, nil
}

// probeFailed turns a probe that produced no data into an Outcome.
func probeFailed(what string, perr *psError, err error) Outcome {
	switch {
	case perr.accessDenied(), errors.Is(err, probe.ErrPermission):
		return needsElevation(what)
	case perr != nil:
		return unknown(what+" could not be read", map[string]any{"error": perr.Message, "code": perr.Code})
	case errors.Is(err, probe.ErrNotFound):
		return unknown(what+" could not be read: the required system tool is not present", map[string]any{"error": err.Error()})
	case err != nil:
		return unknown(what+" could not be read", map[string]any{"error": err.Error()})
	default:
		return unknown(what+" could not be read", nil)
	}
}

// regDWORD reads a registry DWORD. found is false, with no error, when the
// value or its key does not exist.
func regDWORD(h probe.Host, key, name string) (value uint32, found bool, err error) {
	v, err := h.RegDWORD(key, name)
	if err == nil {
		return v, true, nil
	}
	if errors.Is(err, probe.ErrNotFound) {
		return 0, false, nil
	}
	return 0, false, err
}
