package probe

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
)

// maxCommandOutput caps how much of a command's stdout the agent keeps.
const maxCommandOutput = 1 << 20

// limitedBuffer keeps the first max bytes written and discards the rest, so a
// misbehaving command cannot exhaust memory.
type limitedBuffer struct {
	buf bytes.Buffer
	max int
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if room := b.max - b.buf.Len(); room > 0 {
		if len(p) > room {
			b.buf.Write(p[:room])
		} else {
			b.buf.Write(p)
		}
	}
	return len(p), nil
}

// runAllowed executes one allowlisted command. resolve maps the command's bare
// executable name to an absolute path in a fixed system directory; env is the
// complete environment for the child. The command gets no stdin.
func runAllowed(ctx context.Context, hostOS string, id CommandID, resolve func(exe string) (string, error), env []string, prepare func(*exec.Cmd)) (Output, error) {
	cmd, ok := Lookup(id)
	if !ok {
		return Output{}, fmt.Errorf("%w: command %q", ErrNotAllowed, id)
	}
	if cmd.OS != hostOS {
		return Output{}, fmt.Errorf("%w: command %q", ErrUnsupported, id)
	}
	exePath, err := resolve(cmd.Exe)
	if err != nil {
		return Output{}, err
	}

	ctx, cancel := context.WithTimeout(ctx, cmd.Timeout)
	defer cancel()

	c := exec.CommandContext(ctx, exePath, cmd.Args...)
	c.Env = env
	c.Stdin = nil
	stdout := &limitedBuffer{max: maxCommandOutput}
	c.Stdout = stdout
	c.Stderr = nil
	if prepare != nil {
		prepare(c)
	}

	runErr := c.Run()
	out := Output{Stdout: stdout.buf.String()}
	if runErr == nil {
		return out, nil
	}
	if ctx.Err() != nil {
		return out, fmt.Errorf("probe: command %q timed out or was cancelled: %w", id, ctx.Err())
	}
	var exitErr *exec.ExitError
	if errors.As(runErr, &exitErr) {
		out.ExitCode = exitErr.ExitCode()
		return out, nil
	}
	return out, fmt.Errorf("probe: command %q did not run: %w", id, runErr)
}
