// Package app is the agent's command line: enrol, run, checks and version.
package app

import (
	"context"
	"crypto/ed25519"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/checks"
	"github.com/desperatehabit/M365-Assess/agent/internal/portal"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/release"
	"github.com/desperatehabit/M365-Assess/agent/internal/state"
	"github.com/desperatehabit/M365-Assess/agent/internal/version"
)

// Exit codes.
const (
	ExitOK           = 0
	ExitError        = 1
	ExitUsage        = 2
	ExitNotEnrolled  = 3
	ExitUnauthorized = 4
	// ExitUnverified: a release manifest, or a file checked against it,
	// failed verification.
	ExitUnverified = 5
)

// ServiceName is the Windows service and systemd unit name.
const ServiceName = "m365-assess-agent"

// EnrolTokenEnv is the environment variable an enrolment token may be passed
// in, so it need not appear on a command line.
const EnrolTokenEnv = "M365_ASSESS_AGENT_ENROL_TOKEN"

const usage = `m365-assess-agent: read-only posture collector for the M365-Assess portal

Usage:
  m365-assess-agent <command> [flags]

Commands:
  run       Collect posture and check in to the portal. Loops until stopped;
            --once runs a single cycle. --dry-run collects and prints what
            would be sent, and contacts nothing. --upload-evidence also
            uploads a posture extract per check to the Evidence Locker.
  enrol     Exchange an enrolment token for this device's credential.
  update    With --check, verify the signed release manifest and report
            whether an update is available. Nothing is downloaded, installed
            or run.
  checks    List the compiled-in check set and what each check measures.
  version   Print the agent and check-set versions.

Run "m365-assess-agent <command> -h" for the flags of a command.
`

// App holds everything the commands need from outside, so tests can replace
// the machine, the network and the clock.
type App struct {
	Host   probe.Host
	Stdout io.Writer
	Stderr io.Writer
	// Getenv reads an environment variable.
	Getenv func(string) string
	// Hostname and Network report the machine's name and primary address.
	Hostname func() (string, error)
	Network  func() (ip, mac string)
	// NewClient builds the portal client. Dry runs never call it.
	NewClient func(baseURL string, opts portal.Options) (*portal.Client, error)
	// Sleep waits for d or until ctx is done, and reports whether it waited
	// the full duration.
	Sleep func(ctx context.Context, d time.Duration) bool
	// AsService runs fn under the operating system's service manager when the
	// process was started by it. handled is false otherwise.
	AsService func(name string, fn func(ctx context.Context) error) (handled bool, err error)
	// ReleaseKeys returns the Ed25519 public keys trusted to sign a release.
	ReleaseKeys func() ([]ed25519.PublicKey, error)

	log *slog.Logger
	// logToFile is set once --log-file has been opened.
	logToFile bool
}

// New returns an App wired to the real machine.
func New(stdout, stderr io.Writer) *App {
	return &App{
		Host:      probe.NewHost(),
		Stdout:    stdout,
		Stderr:    stderr,
		Getenv:    os.Getenv,
		Hostname:  os.Hostname,
		Network:   primaryNetwork,
		NewClient: portal.New,
		Sleep:     sleepContext,
		AsService: runAsService,
		ReleaseKeys: func() ([]ed25519.PublicKey, error) {
			return release.TrustedKeys(version.ReleaseSigningKeys)
		},
	}
}

func sleepContext(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

// Main runs one command and returns the process exit code.
func (a *App) Main(ctx context.Context, args []string) int {
	if a.log == nil {
		a.log = slog.New(slog.NewTextHandler(a.Stderr, nil))
	}
	if len(args) == 0 {
		fmt.Fprint(a.Stderr, usage)
		return ExitUsage
	}
	switch args[0] {
	case "run":
		return a.cmdRun(ctx, args[1:])
	case "enrol", "enroll":
		return a.cmdEnrol(ctx, args[1:])
	case "update":
		return a.cmdUpdate(ctx, args[1:])
	case "checks":
		return a.cmdChecks(args[1:])
	case "version", "--version", "-version":
		fmt.Fprintf(a.Stdout, "m365-assess-agent %s (check set %s)\n", version.Agent, version.CheckSet)
		return ExitOK
	case "help", "-h", "--help":
		fmt.Fprint(a.Stdout, usage)
		return ExitOK
	default:
		fmt.Fprintf(a.Stderr, "unknown command %q\n\n%s", args[0], usage)
		return ExitUsage
	}
}

// commonFlags are shared by run and enrol.
type commonFlags struct {
	configPath string
	dataDir    string
	logFile    string
	output     string
	kind       string
	dryRun     bool
}

func (c *commonFlags) register(fs *flag.FlagSet) {
	fs.StringVar(&c.configPath, "config", "", "operator configuration file (default "+state.DefaultConfigPath()+", optional)")
	fs.StringVar(&c.dataDir, "data-dir", state.DefaultDir(), "directory holding the agent's enrolment state")
	fs.StringVar(&c.logFile, "log-file", "", "append logs to this file instead of standard error")
	fs.StringVar(&c.output, "output", "text", "report format for --dry-run and --once: text or json")
	fs.StringVar(&c.kind, "kind", "auto", "device kind: auto, workstation or server")
	fs.BoolVar(&c.dryRun, "dry-run", false, "collect and print what would be sent; contact nothing and write nothing")
}

func (c *commonFlags) validate() error {
	switch c.output {
	case "text", "json":
	default:
		return fmt.Errorf("--output must be text or json, not %q", c.output)
	}
	switch c.kind {
	case "auto", checks.KindWorkstation, checks.KindServer:
	default:
		return fmt.Errorf("--kind must be auto, workstation or server, not %q", c.kind)
	}
	return nil
}

// newFlagSet builds a FlagSet that reports errors through the App's stderr.
func (a *App) newFlagSet(name, synopsis string) *flag.FlagSet {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	fs.SetOutput(a.Stderr)
	fs.Usage = func() {
		fmt.Fprintf(a.Stderr, "Usage: m365-assess-agent %s [flags]\n\n%s\n\nFlags:\n", name, synopsis)
		fs.PrintDefaults()
	}
	return fs
}

// parse parses flags and rejects stray positional arguments.
func parse(fs *flag.FlagSet, args []string) (code int, ok bool) {
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return ExitOK, false
		}
		return ExitUsage, false
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(fs.Output(), "unexpected argument %q\n", fs.Arg(0))
		return ExitUsage, false
	}
	return ExitOK, true
}

func (a *App) fail(code int, format string, args ...any) int {
	fmt.Fprintf(a.Stderr, "m365-assess-agent: "+format+"\n", args...)
	// A service has no standard error anyone reads. Once a log file is open,
	// the reason the agent gave up goes there too.
	if a.logToFile {
		a.log.Error(fmt.Sprintf(format, args...), "exitCode", code)
	}
	return code
}

// device assembles the identity the agent reports.
func (a *App) device(ctx context.Context, kindOverride string) portal.Device {
	id := checks.Identify(ctx, a.Host)
	rc := checks.DiscoverRemoteControl(ctx, a.Host)
	kind := id.Kind
	if kindOverride != "" && kindOverride != "auto" {
		kind = kindOverride
	}
	hostname, err := a.Hostname()
	if err != nil || strings.TrimSpace(hostname) == "" {
		hostname = "unknown-host"
	}
	ip, mac := a.Network()
	var rcLink *portal.RemoteControlLink
	if rc.MeshNodeID != "" || rc.MeshGroupID != "" || rc.RustDeskID != "" {
		rcLink = &portal.RemoteControlLink{
			MeshNodeID:  rc.MeshNodeID,
			MeshGroupID: rc.MeshGroupID,
			RustDeskID:  rc.RustDeskID,
		}
	}
	return portal.Device{
		Hostname:      hostname,
		Kind:          kind,
		Platform:      a.Host.OS(),
		OSName:        id.OSName,
		OSVersion:     id.OSVersion,
		Serial:        id.Serial,
		MACAddress:    mac,
		IPAddress:     ip,
		RemoteControl: rcLink,
	}
}

func (a *App) cmdChecks(args []string) int {
	fs := a.newFlagSet("checks", "List the compiled-in check set.")
	output := fs.String("output", "text", "text or json")
	if code, ok := parse(fs, args); !ok {
		return code
	}
	return a.printCheckSet(*output)
}
