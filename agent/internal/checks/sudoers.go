package checks

import (
	"errors"
	"path"
	"regexp"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// ---- LNX-AUDIT-001: sudoers ----

// maxSudoersIncludeDepth stops a sudoers file that includes itself.
const maxSudoersIncludeDepth = 4

// sudoersInclude is one include directive found in a sudoers file.
type sudoersInclude struct {
	// directory is true for includedir, false for include.
	directory bool
	path      string
}

// sudoersRules is what one sudoers file says about password-less sudo. It
// holds counts only: no user, group, host or command name is kept.
type sudoersRules struct {
	// rules is the number of user specifications.
	rules int
	// broadNoPasswd is how many of them let someone run every command
	// without a password (NOPASSWD: ALL).
	broadNoPasswd int
	// noAuthenticate is the number of Defaults lines that turn the password
	// prompt off (!authenticate).
	noAuthenticate int
	includes       []sudoersInclude
}

var (
	reSudoersAlias = regexp.MustCompile(`^(User|Runas|Host|Cmnd|Cmd)_Alias\s`)
	reSudoersTag   = regexp.MustCompile(`^(NOPASSWD|PASSWD|NOEXEC|EXEC|SETENV|NOSETENV|LOG_INPUT|NOLOG_INPUT|LOG_OUTPUT|NOLOG_OUTPUT|MAIL|NOMAIL|FOLLOW|NOFOLLOW|INTERCEPT|NOINTERCEPT)\s*:\s*`)
	// reSudoersComment matches a trailing comment: a "#" after white space
	// that does not start a numeric user or group ID.
	reSudoersComment = regexp.MustCompile(`\s#(?:[^0-9].*)?$`)
	// reSudoersNextHost matches the start of a further host specification on
	// the same line: "user hostA = commands : hostB = commands".
	reSudoersNextHost = regexp.MustCompile(`\s*:\s*[A-Za-z0-9_.!-]+(?:\s*,\s*[A-Za-z0-9_.!-]+)*\s*=`)
)

// sudoersLogicalLines joins lines continued with a trailing backslash.
func sudoersLogicalLines(content string) []string {
	var (
		lines   []string
		pending string
	)
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimRight(line, "\r")
		if strings.HasSuffix(line, `\`) {
			pending += strings.TrimSuffix(line, `\`) + " "
			continue
		}
		lines = append(lines, pending+line)
		pending = ""
	}
	if pending != "" {
		lines = append(lines, pending)
	}
	return lines
}

// splitSudoersCommands splits a command list on the commas that are not
// inside a (runas) list.
func splitSudoersCommands(list string) []string {
	var (
		parts []string
		depth int
		start int
	)
	for i, r := range list {
		switch r {
		case '(':
			depth++
		case ')':
			if depth > 0 {
				depth--
			}
		case ',':
			if depth == 0 {
				parts = append(parts, list[start:i])
				start = i + 1
			}
		}
	}
	return append(parts, list[start:])
}

// broadNoPasswd reports whether the commands of a user specification (the
// text after its first "=") grant every command without a password.
func broadNoPasswd(commands string) bool {
	for _, list := range reSudoersNextHost.Split(commands, -1) {
		if broadNoPasswdList(list) {
			return true
		}
	}
	return false
}

// broadNoPasswdList does the same for the command list of one host. A tag
// such as NOPASSWD: applies to the commands after it until PASSWD: turns it
// off again, which is how sudo reads the list.
func broadNoPasswdList(commands string) bool {
	noPasswd := false
	for _, spec := range splitSudoersCommands(commands) {
		spec = strings.TrimSpace(spec)
		if strings.HasPrefix(spec, "(") {
			if end := strings.IndexByte(spec, ')'); end >= 0 {
				spec = strings.TrimSpace(spec[end+1:])
			}
		}
		for {
			tag := reSudoersTag.FindStringSubmatch(spec)
			if tag == nil {
				break
			}
			switch tag[1] {
			case "NOPASSWD":
				noPasswd = true
			case "PASSWD":
				noPasswd = false
			}
			spec = spec[len(tag[0]):]
		}
		if noPasswd && strings.TrimSpace(spec) == "ALL" {
			return true
		}
	}
	return false
}

// parseSudoers reads one sudoers file. Aliases are not expanded, so a rule
// that reaches every command through a Cmnd_Alias is not counted as broad.
func parseSudoers(content string) sudoersRules {
	var out sudoersRules
	for _, line := range sudoersLogicalLines(content) {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		// Include directives are spelled with "@" or, in older files, "#".
		directive := strings.TrimLeft(line, "#@")
		if directive != line && !strings.HasPrefix(line, "##") {
			if target, ok := strings.CutPrefix(directive, "includedir"); ok && strings.TrimSpace(target) != target {
				out.includes = append(out.includes, sudoersInclude{directory: true, path: strings.Trim(strings.TrimSpace(target), `"`)})
				continue
			}
			if target, ok := strings.CutPrefix(directive, "include"); ok && strings.TrimSpace(target) != target {
				out.includes = append(out.includes, sudoersInclude{path: strings.Trim(strings.TrimSpace(target), `"`)})
				continue
			}
		}
		if strings.HasPrefix(line, "#") {
			// A comment, unless it is a user specification by numeric ID.
			if len(line) < 2 || line[1] < '0' || line[1] > '9' {
				continue
			}
		}
		line = strings.TrimSpace(reSudoersComment.ReplaceAllString(line, ""))
		if strings.HasPrefix(line, "Defaults") {
			if strings.Contains(line, "!authenticate") {
				out.noAuthenticate++
			}
			continue
		}
		if reSudoersAlias.MatchString(line) {
			continue
		}
		_, commands, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		out.rules++
		if broadNoPasswd(commands) {
			out.broadNoPasswd++
		}
	}
	return out
}

// sudoersFindings is what the sudoers configuration as a whole says.
type sudoersFindings struct {
	// installed is false when /etc/sudoers does not exist.
	installed bool
	// filesRead and filesNotRead count the files sudo would read. Any file
	// not read leaves the answer open.
	filesRead    int
	filesNotRead int
	// needsElevation is set when a file was refused for lack of privilege.
	needsElevation bool
	rules          int
	broadNoPasswd  int
	noAuthenticate int
}

// readSudoers reads /etc/sudoers and the files it includes.
func readSudoers(h probe.Host) sudoersFindings {
	var out sudoersFindings
	if _, err := h.ReadFile(probe.PathSudoers); errors.Is(err, probe.ErrNotFound) {
		return out
	}
	out.installed = true
	out.load(h, probe.PathSudoers, 0, map[string]bool{})
	return out
}

func (f *sudoersFindings) notRead(err error) {
	f.filesNotRead++
	f.needsElevation = f.needsElevation || errors.Is(err, probe.ErrPermission)
}

func (f *sudoersFindings) load(h probe.Host, file string, depth int, seen map[string]bool) {
	if seen[file] {
		return
	}
	seen[file] = true
	data, err := h.ReadFile(file)
	if err != nil {
		f.notRead(err)
		return
	}
	f.filesRead++
	parsed := parseSudoers(string(data))
	f.rules += parsed.rules
	f.broadNoPasswd += parsed.broadNoPasswd
	f.noAuthenticate += parsed.noAuthenticate

	for _, include := range parsed.includes {
		target := include.path
		// "%h" stands for the host name, which the agent does not expand.
		if target == "" || strings.Contains(target, "%") || depth >= maxSudoersIncludeDepth {
			f.filesNotRead++
			continue
		}
		if !strings.HasPrefix(target, "/") {
			target = path.Join(path.Dir(file), target)
		}
		target = path.Clean(target)
		if !include.directory {
			f.load(h, target, depth+1, seen)
			continue
		}
		matches, err := h.Glob(target + "/*")
		if err != nil {
			f.notRead(err)
			continue
		}
		for _, match := range matches {
			// sudo skips files whose name ends in "~" or contains a ".".
			if base := path.Base(match); strings.HasSuffix(base, "~") || strings.Contains(base, ".") {
				continue
			}
			f.load(h, match, depth+1, seen)
		}
	}
}
