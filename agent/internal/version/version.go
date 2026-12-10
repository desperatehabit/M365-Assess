// Package version holds the agent and check-set versions.
//
// These are independent of the M365-Assess PowerShell module version. The
// agent version changes when the binary changes; the check-set version changes
// when what a check measures, or how it grades, changes.
package version

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

const (
	// Agent is reported to the portal as agentVersion.
	Agent = "0.2.0"
	// CheckSet identifies the compiled-in check set. The portal returns the
	// version it expects at enrolment; a mismatch is logged, never acted on.
	CheckSet = "1.1.0"
)

// ReleaseSigningKeys holds the Ed25519 public keys that may sign an agent
// release: base64, separated by commas. It is empty in a plain build, and a
// build with no key verifies no release. A release build sets it with
//
//	-ldflags "-X github.com/desperatehabit/M365-Assess/agent/internal/version.ReleaseSigningKeys=<key>[,<key>]"
//
// It is a build-time value on purpose: nothing read at run time, from the
// portal or from a file, can add a key the agent trusts.
var ReleaseSigningKeys = ""

// reVersion is MAJOR.MINOR.PATCH with an optional pre-release, as in Semantic
// Versioning 2.0.0, with an optional leading "v". Build metadata is not
// accepted: it has no place in a version that is signed and compared.
var reVersion = regexp.MustCompile(`^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$`)

type parsed struct {
	core       [3]int
	prerelease []string
}

func parse(v string) (parsed, error) {
	m := reVersion.FindStringSubmatch(v)
	if m == nil {
		return parsed{}, fmt.Errorf("version: %q is not MAJOR.MINOR.PATCH", v)
	}
	var p parsed
	for i := range p.core {
		n, err := strconv.Atoi(m[i+1])
		if err != nil {
			return parsed{}, fmt.Errorf("version: %q has a number out of range", v)
		}
		p.core[i] = n
	}
	if m[4] != "" {
		p.prerelease = strings.Split(m[4], ".")
	}
	return p, nil
}

// Valid reports whether v is a version Compare accepts.
func Valid(v string) bool {
	_, err := parse(v)
	return err == nil
}

// Compare orders two versions by Semantic Versioning precedence: -1 when a is
// older than b, 0 when they are equal, 1 when a is newer.
func Compare(a, b string) (int, error) {
	pa, err := parse(a)
	if err != nil {
		return 0, err
	}
	pb, err := parse(b)
	if err != nil {
		return 0, err
	}
	for i := range pa.core {
		if pa.core[i] != pb.core[i] {
			return sign(pa.core[i] - pb.core[i]), nil
		}
	}
	return comparePrerelease(pa.prerelease, pb.prerelease), nil
}

func sign(n int) int {
	switch {
	case n < 0:
		return -1
	case n > 0:
		return 1
	default:
		return 0
	}
}

// comparePrerelease orders pre-release identifiers. A version with none is
// newer than the same version with some.
func comparePrerelease(a, b []string) int {
	switch {
	case len(a) == 0 && len(b) == 0:
		return 0
	case len(a) == 0:
		return 1
	case len(b) == 0:
		return -1
	}
	for i := 0; i < len(a) && i < len(b); i++ {
		if a[i] == b[i] {
			continue
		}
		na, aErr := strconv.Atoi(a[i])
		nb, bErr := strconv.Atoi(b[i])
		switch {
		case aErr == nil && bErr == nil:
			return sign(na - nb)
		case aErr == nil:
			// A numeric identifier sorts before an alphanumeric one.
			return -1
		case bErr == nil:
			return 1
		default:
			return sign(strings.Compare(a[i], b[i]))
		}
	}
	return sign(len(a) - len(b))
}
