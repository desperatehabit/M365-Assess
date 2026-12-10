package checks

import (
	"errors"
	"fmt"
	"path"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// maxSshdIncludeDepth stops a configuration that includes itself.
const maxSshdIncludeDepth = 8

// sshdConfig is the global (outside any Match block) part of an sshd
// configuration, keyed by lower-case keyword.
type sshdConfig struct {
	values map[string]string
	// settled marks a keyword whose value was met before any Include had to
	// be skipped. sshd keeps the first value it meets, so such a value
	// stands; one met later could have been set first by the unread file.
	settled map[string]bool
	// skipped lists Include targets that could not be read, with the reason.
	skipped []string
}

// splitSshdLine splits "Keyword value", "Keyword=value" or "Keyword = value"
// into a lower-case keyword and its argument string.
func splitSshdLine(line string) (keyword, args string) {
	line = strings.TrimSpace(line)
	if line == "" || strings.HasPrefix(line, "#") {
		return "", ""
	}
	end := strings.IndexAny(line, " \t=")
	if end < 0 {
		return strings.ToLower(line), ""
	}
	keyword = strings.ToLower(line[:end])
	args = strings.TrimLeft(line[end:], " \t")
	args = strings.TrimPrefix(args, "=")
	return keyword, strings.TrimSpace(args)
}

// firstSshdArg returns the first argument, without surrounding quotes.
func firstSshdArg(args string) string {
	fields := strings.Fields(args)
	if len(fields) == 0 {
		return ""
	}
	return strings.ToLower(strings.Trim(fields[0], `"`))
}

// parseSshdConfig reads sshd_config the way sshd does for global settings:
// the first value given for a keyword wins, Include files are read in place in
// lexical order, and a Match line ends the global section of that file.
func parseSshdConfig(h probe.Host, file string) (*sshdConfig, error) {
	cfg := &sshdConfig{values: map[string]string{}, settled: map[string]bool{}}
	if err := cfg.load(h, file, 0); err != nil {
		return nil, err
	}
	return cfg, nil
}

func (c *sshdConfig) load(h probe.Host, file string, depth int) error {
	data, err := h.ReadFile(file)
	if err != nil {
		return err
	}
	for _, line := range strings.Split(string(data), "\n") {
		keyword, args := splitSshdLine(line)
		switch keyword {
		case "":
			continue
		case "match":
			// Everything after a Match line in this file is conditional.
			return nil
		case "include":
			if depth >= maxSshdIncludeDepth {
				c.skipped = append(c.skipped, args+" (include depth limit)")
				continue
			}
			for _, pattern := range strings.Fields(args) {
				c.include(h, strings.Trim(pattern, `"`), depth)
			}
		default:
			if _, seen := c.values[keyword]; !seen {
				c.values[keyword] = firstSshdArg(args)
				c.settled[keyword] = len(c.skipped) == 0
			}
		}
	}
	return nil
}

func (c *sshdConfig) include(h probe.Host, pattern string, depth int) {
	if !strings.HasPrefix(pattern, "/") {
		pattern = path.Join("/etc/ssh", pattern)
	}
	var files []string
	if strings.ContainsAny(pattern, "*?[") {
		matches, err := h.Glob(pattern)
		if err != nil {
			c.skipped = append(c.skipped, fmt.Sprintf("%s (%s)", pattern, skipReason(err)))
			return
		}
		files = matches
	} else {
		files = []string{pattern}
	}
	for _, f := range files {
		if err := c.load(h, f, depth+1); err != nil && !errors.Is(err, probe.ErrNotFound) {
			c.skipped = append(c.skipped, fmt.Sprintf("%s (%s)", f, skipReason(err)))
		}
	}
}

func skipReason(err error) string {
	switch {
	case errors.Is(err, probe.ErrNotAllowed):
		return "outside /etc/ssh, not read"
	case errors.Is(err, probe.ErrPermission):
		return "permission denied"
	default:
		return "unreadable"
	}
}

// parseSshdEffective reads the output of `sshd -T`: one "keyword value" pair
// per line, every keyword present with its effective value.
func parseSshdEffective(output string) map[string]string {
	values := map[string]string{}
	for _, line := range strings.Split(output, "\n") {
		keyword, args := splitSshdLine(line)
		if keyword == "" {
			continue
		}
		if _, seen := values[keyword]; !seen {
			values[keyword] = firstSshdArg(args)
		}
	}
	return values
}
