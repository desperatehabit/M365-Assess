package checks

import (
	"context"
	"fmt"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// ---- SVR-BACKUP-001 ----

// The control asks for daily backups. One missed night is a warning; a week
// without a successful backup is a failure.
const (
	backupWarnAgeDays = 2
	backupFailAgeDays = 7
)

// psTimeLayout is the UTC timestamp format the PowerShell probes print.
const psTimeLayout = "2006-01-02T15:04:05Z"

type serverBackup struct {
	Installed   bool   `json:"installed"`
	Versions    int    `json:"versions"`
	LastSuccess string `json:"lastSuccess"`
	LastBackup  string `json:"lastBackup"`
	LastResult  int64  `json:"lastResult"`
	NextBackup  string `json:"nextBackup"`
}

type shadowCopy struct {
	Created string `json:"created"`
}

// ageInDays is the whole number of days from t to now, never negative.
func ageInDays(now, t time.Time) int {
	age := int(now.Sub(t).Hours() / 24)
	if age < 0 {
		return 0
	}
	return age
}

// shadowCopyNote reads the volume shadow copies and returns a phrase for the
// summary. Shadow copies are evidence only: a product that backs up through
// VSS removes its snapshot when it finishes, so their absence means nothing.
func shadowCopyNote(ctx context.Context, h probe.Host, raw map[string]any) string {
	doc, perr, err := runPS[psItems[shadowCopy]](ctx, h, probe.CmdWinShadowCopies)
	if perr != nil || err != nil {
		raw["shadowCopiesRead"] = false
		return ""
	}
	raw["shadowCopiesRead"] = true
	raw["shadowCopies"] = len(doc.Items)
	var newest time.Time
	for _, sc := range doc.Items {
		if created, err := time.Parse(psTimeLayout, sc.Created); err == nil && created.After(newest) {
			newest = created
		}
	}
	if newest.IsZero() {
		return "no volume shadow copies"
	}
	raw["newestShadowCopy"] = newest.Format(psTimeLayout)
	return fmt.Sprintf("newest volume shadow copy %s", newest.Format("2006-01-02"))
}

func checkServerBackup(ctx context.Context, h probe.Host, _ Options) Outcome {
	doc, perr, err := runPS[serverBackup](ctx, h, probe.CmdWinServerBackup)
	if perr != nil || err != nil {
		// Get-WBSummary answers administrators and Backup Operators only, and
		// does not always say so in a way that reads as "access denied".
		if perr != nil && !h.Elevated() {
			return needsElevation("Windows Server Backup status")
		}
		return probeFailed("Windows Server Backup status", perr, err)
	}

	raw := map[string]any{"windowsServerBackupInstalled": doc.Installed}
	shadow := shadowCopyNote(ctx, h, raw)
	const operatorEvidence = "an offsite immutable copy and a restore test still need operator evidence"
	finish := func(status Status, current string) Outcome {
		return Outcome{Status: status, Summary: joinNonEmpty("; ", current, shadow), CurrentValue: current, Raw: raw}
	}

	if !doc.Installed {
		return finish(StatusReview, "Windows Server Backup is not installed; backups taken by another product are not visible to the agent")
	}
	raw["backupVersions"] = doc.Versions
	if doc.LastBackup != "" {
		raw["lastBackup"] = doc.LastBackup
		raw["lastBackupResult"] = doc.LastResult
	}
	if doc.NextBackup != "" {
		raw["nextScheduledBackup"] = doc.NextBackup
	}

	lastSuccess, err := time.Parse(psTimeLayout, doc.LastSuccess)
	if err != nil {
		if doc.LastBackup == "" && doc.Versions == 0 {
			return finish(StatusReview, "Windows Server Backup is installed but has never run; backups taken by another product are not visible to the agent")
		}
		return finish(StatusFail, "Windows Server Backup has run but has no successful backup")
	}
	raw["lastSuccessfulBackup"] = doc.LastSuccess
	age := ageInDays(h.Now().UTC(), lastSuccess)
	raw["lastSuccessAgeDays"] = age
	when := fmt.Sprintf("%s (%s ago)", lastSuccess.Format("2006-01-02"), plural(age, "day", "days"))

	lastBackup, lastErr := time.Parse(psTimeLayout, doc.LastBackup)
	switch {
	case age > backupFailAgeDays:
		return finish(StatusFail, fmt.Sprintf("Windows Server Backup last succeeded %s; older than the %d-day limit", when, backupFailAgeDays))
	case age > backupWarnAgeDays:
		return finish(StatusWarning, fmt.Sprintf("Windows Server Backup last succeeded %s; daily backups are expected", when))
	case lastErr == nil && lastBackup.After(lastSuccess) && doc.LastResult != 0:
		return finish(StatusWarning, fmt.Sprintf("Windows Server Backup last succeeded %s, but the most recent run on %s did not succeed", when, lastBackup.Format("2006-01-02")))
	default:
		return finish(StatusReview, fmt.Sprintf("Windows Server Backup last succeeded %s; %s", when, operatorEvidence))
	}
}
