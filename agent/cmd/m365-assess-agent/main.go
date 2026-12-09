// Command m365-assess-agent is the M365-Assess portal's first-party posture
// collector. It reads a fixed set of security settings from the machine it
// runs on and reports them to the portal over outbound HTTPS. It changes
// nothing on the machine and accepts no commands. See docs/adr/ADR-0020 and
// agent/README.md.
package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"github.com/desperatehabit/M365-Assess/agent/internal/app"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := app.New(os.Stdout, os.Stderr).Main(ctx, os.Args[1:])
	stop()
	os.Exit(code)
}
