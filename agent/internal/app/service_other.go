//go:build !windows

package app

import "context"

// runAsService is a no-op outside Windows: systemd runs the agent as an
// ordinary foreground process and stops it with SIGTERM.
func runAsService(string, func(ctx context.Context) error) (bool, error) {
	return false, nil
}
