package checks

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// ---- SVR-STIG-001 ----

// The control asks for a SCAP or Evaluate-STIG scan with no open Category I
// finding. The agent is not a SCAP scanner. It reads a fixed sample of the
// settings the Windows Server STIG requires, the ones a registry value or the
// account policy answers outright, and reports what such a scan would find
// for them. An open sampled setting is a finding; a clean sample is not a
// clean scan, so the best result is "review".
//
// Rule IDs, required values and severities are those of the Microsoft Windows
// Server 2022 STIG, Version 2 Release 11 (19 August 2026). Other Windows
// Server STIGs require the same settings under their own rule numbers.

// States of one sampled setting.
const (
	stigMet          = "met"
	stigOpen         = "open"
	stigUndetermined = "not determined"
)

// stigRegistrySetting is one registry value the STIG requires. A value that
// is absent is open: the STIG treats a setting that is not configured as a
// finding, whatever the operating-system default is.
type stigRegistrySetting struct {
	// rule is the Windows Server 2022 STIG rule ID.
	rule, title string
	// categoryI marks a setting the STIG rates Category I (high severity).
	categoryI bool
	key, name string
	want      uint32
	// absent says what an absent value means, when "not configured" would
	// mislead.
	absent string
}

var stigRegistrySettings = []stigRegistrySetting{
	// Category I.
	{rule: "WN22-CC-000210", title: "AutoPlay off for non-volume devices", categoryI: true, key: probe.RegKeyExplorerMachinePolicy, name: "NoAutoplayfornonVolume", want: 1},
	{rule: "WN22-CC-000220", title: "AutoRun commands prevented", categoryI: true, key: probe.RegKeyExplorerPolicies, name: "NoAutorun", want: 1},
	{rule: "WN22-CC-000230", title: "AutoPlay off for all drives", categoryI: true, key: probe.RegKeyExplorerPolicies, name: "NoDriveTypeAutoRun", want: 255},
	{rule: "WN22-CC-000430", title: "Windows Installer never installs with elevated privileges", categoryI: true, key: probe.RegKeyInstallerPolicy, name: "AlwaysInstallElevated", want: 0},
	{rule: "WN22-CC-000470", title: "WinRM client refuses Basic authentication", categoryI: true, key: probe.RegKeyWinRMClientPolicy, name: "AllowBasic", want: 0},
	{rule: "WN22-CC-000500", title: "WinRM service refuses Basic authentication", categoryI: true, key: probe.RegKeyWinRMServicePolicy, name: "AllowBasic", want: 0},
	{rule: "WN22-SO-000250", title: "Anonymous access to named pipes and shares restricted", categoryI: true, key: probe.RegKeyLanmanServer, name: "RestrictNullSessAccess", want: 1},

	// The rest of the sample.
	{rule: "WN22-CC-000480", title: "WinRM client refuses unencrypted traffic", key: probe.RegKeyWinRMClientPolicy, name: "AllowUnencryptedTraffic", want: 0},
	{rule: "WN22-CC-000510", title: "WinRM service refuses unencrypted traffic", key: probe.RegKeyWinRMServicePolicy, name: "AllowUnencryptedTraffic", want: 0},
	{rule: "WN22-CC-000490", title: "WinRM client refuses Digest authentication", key: probe.RegKeyWinRMClientPolicy, name: "AllowDigest", want: 0},
	{rule: "WN22-CC-000520", title: "WinRM service stores no RunAs credentials", key: probe.RegKeyWinRMServicePolicy, name: "DisableRunAs", want: 1},
	{rule: "WN22-SO-000160", title: "SMB client always signs", key: probe.RegKeyLanmanWorkstation, name: "RequireSecuritySignature", want: 1},
	{rule: "WN22-SO-000180", title: "SMB client sends no unencrypted password", key: probe.RegKeyLanmanWorkstation, name: "EnablePlainTextPassword", want: 0},
	{rule: "WN22-CC-000020", title: "WDigest keeps no plaintext credentials in memory", key: probe.RegKeyWDigest, name: "UseLogonCredential", want: 0},
	{rule: "WN22-CC-000360", title: "Remote Desktop always prompts for a password", key: probe.RegKeyTerminalServicesPolicy, name: "fPromptForPassword", want: 1},
	{rule: "WN22-CC-000380", title: "Remote Desktop encryption level High", key: probe.RegKeyTerminalServicesPolicy, name: "MinEncryptionLevel", want: 3},
	{rule: "WN22-CC-000370", title: "Remote Desktop requires secure RPC", key: probe.RegKeyTerminalServicesPolicy, name: "fEncryptRPCTraffic", want: 1},
	{rule: "WN22-CC-000340", title: "Remote Desktop client saves no passwords", key: probe.RegKeyTerminalServicesPolicy, name: "DisablePasswordSaving", want: 1},
	{rule: "WN22-00-000470", title: "Secure Boot on", key: probe.RegKeySecureBootState, name: "UEFISecureBootEnabled", want: 1,
		absent: "not reported (legacy BIOS, or firmware without Secure Boot)"},
}

// Account policy values the STIG requires.
const (
	stigMaxLockoutThreshold  = 3
	stigMinLockoutMinutes    = 15
	stigMinPasswordHistory   = 24
	stigMaxPasswordAgeDays   = 180
	stigMinPasswordAgeDays   = 1
	stigMinPasswordLength    = 14
	credentialGuardTitle     = "Credential Guard running"
	credentialGuardRule      = "WN22-MS-000140"
	domainRoleMemberStation  = 1
	domainRoleMemberServer   = 3
	securityServiceCredGuard = 1
)

// accountPolicySettings are the account policy settings in the sample, in
// the order accountPolicyFindings returns them. None is Category I.
var accountPolicySettings = []struct{ rule, title string }{
	{"WN22-AC-000020", "Account lockout threshold of 3 or fewer attempts"},
	{"WN22-AC-000010", "Account lockout duration of 15 minutes or more"},
	{"WN22-AC-000030", "Lockout counter reset after 15 minutes or more"},
	{"WN22-AC-000040", "Password history of 24 passwords"},
	{"WN22-AC-000050", "Maximum password age of 180 days or less"},
	{"WN22-AC-000060", "Minimum password age of 1 day or more"},
	{"WN22-AC-000070", "Minimum password length of 14 characters"},
}

// stigFinding is the state of one sampled setting.
type stigFinding struct {
	Rule      string `json:"rule"`
	Setting   string `json:"setting"`
	CategoryI bool   `json:"categoryI"`
	State     string `json:"state"`
	Observed  string `json:"observed,omitempty"`
}

func stigState(met bool) string {
	if met {
		return stigMet
	}
	return stigOpen
}

// accountPolicyFindings grades the password and lockout policy against the
// STIG values.
func accountPolicyFindings(p probe.AccountPolicy) []stigFinding {
	never := func(n int, unit, forever string) string {
		if n < 0 {
			return forever
		}
		return fmt.Sprintf("%d %s", n, unit)
	}
	threshold := fmt.Sprintf("%d attempts", p.LockoutThreshold)
	if p.LockoutThreshold == 0 {
		threshold = "accounts never lock"
	}
	observed := []string{
		threshold,
		never(p.LockoutDurationMinutes, "minutes", "until an administrator unlocks"),
		fmt.Sprintf("%d minutes", p.LockoutWindowMinutes),
		fmt.Sprintf("%d passwords", p.PasswordHistory),
		never(p.MaxPasswordAgeDays, "days", "passwords never expire"),
		fmt.Sprintf("%d days", p.MinPasswordAgeDays),
		fmt.Sprintf("%d characters", p.MinPasswordLength),
	}
	met := []bool{
		p.LockoutThreshold >= 1 && p.LockoutThreshold <= stigMaxLockoutThreshold,
		// Locked until an administrator unlocks is the stricter setting.
		p.LockoutDurationMinutes < 0 || p.LockoutDurationMinutes >= stigMinLockoutMinutes,
		p.LockoutWindowMinutes >= stigMinLockoutMinutes,
		p.PasswordHistory >= stigMinPasswordHistory,
		p.MaxPasswordAgeDays >= 1 && p.MaxPasswordAgeDays <= stigMaxPasswordAgeDays,
		p.MinPasswordAgeDays >= stigMinPasswordAgeDays,
		p.MinPasswordLength >= stigMinPasswordLength,
	}
	findings := make([]stigFinding, 0, len(accountPolicySettings))
	for i, setting := range accountPolicySettings {
		findings = append(findings, stigFinding{Rule: setting.rule, Setting: setting.title, State: stigState(met[i]), Observed: observed[i]})
	}
	return findings
}

// deviceGuard is what Windows reports about virtualization-based security,
// with the machine's domain role.
type deviceGuard struct {
	VBSStatus       *int  `json:"vbsStatus"`
	ServicesRunning []int `json:"servicesRunning"`
	// DomainRole is Win32_ComputerSystem.DomainRole: 1 member workstation,
	// 3 member server, 4 and 5 domain controllers, 0 and 2 not joined.
	DomainRole *int `json:"domainRole"`
}

// credentialGuardFinding grades Credential Guard, a Category I rule. The STIG
// requires it on domain members only: applicable is false on a domain
// controller and on a machine that is not joined to a domain. The STIG also
// exempts Exchange servers, which the agent cannot tell apart.
func credentialGuardFinding(doc deviceGuard) (finding stigFinding, applicable bool) {
	finding = stigFinding{Rule: credentialGuardRule, Setting: credentialGuardTitle, CategoryI: true, State: stigUndetermined}
	if doc.DomainRole == nil {
		return finding, true
	}
	if role := *doc.DomainRole; role != domainRoleMemberServer && role != domainRoleMemberStation {
		return finding, false
	}
	running := false
	for _, service := range doc.ServicesRunning {
		running = running || service == securityServiceCredGuard
	}
	finding.State = stigState(running)
	finding.Observed = "not running"
	if running {
		finding.Observed = "running"
	}
	return finding, true
}

// maxStigTitlesInSummary caps the settings named in the one-line summary;
// every finding is in the evidence.
const maxStigTitlesInSummary = 5

func checkServerSTIG(ctx context.Context, h probe.Host, _ Options) Outcome {
	raw := map[string]any{}
	accessDenied := false
	findings := make([]stigFinding, 0, len(stigRegistrySettings)+len(accountPolicySettings)+1)

	for _, setting := range stigRegistrySettings {
		finding := stigFinding{Rule: setting.rule, Setting: setting.title, CategoryI: setting.categoryI}
		value, found, err := regDWORD(h, setting.key, setting.name)
		switch {
		case err != nil:
			finding.State = stigUndetermined
			accessDenied = accessDenied || errors.Is(err, probe.ErrPermission)
		case !found:
			finding.State = stigOpen
			finding.Observed = "not configured"
			if setting.absent != "" {
				finding.Observed = setting.absent
			}
		default:
			finding.State = stigState(value == setting.want)
			finding.Observed = strconv.FormatUint(uint64(value), 10)
		}
		findings = append(findings, finding)
	}

	if policy, err := h.LocalAccountPolicy(); err == nil {
		findings = append(findings, accountPolicyFindings(policy)...)
		raw["accountPolicy"] = map[string]any{
			"lockoutThreshold":       policy.LockoutThreshold,
			"lockoutDurationMinutes": policy.LockoutDurationMinutes,
			"lockoutWindowMinutes":   policy.LockoutWindowMinutes,
			"passwordHistory":        policy.PasswordHistory,
			"maxPasswordAgeDays":     policy.MaxPasswordAgeDays,
			"minPasswordAgeDays":     policy.MinPasswordAgeDays,
			"minPasswordLength":      policy.MinPasswordLength,
		}
	} else {
		accessDenied = accessDenied || errors.Is(err, probe.ErrPermission)
		for _, setting := range accountPolicySettings {
			findings = append(findings, stigFinding{Rule: setting.rule, Setting: setting.title, State: stigUndetermined})
		}
	}

	guard, perr, err := runPS[deviceGuard](ctx, h, probe.CmdWinDeviceGuard)
	if perr != nil || err != nil {
		guard = deviceGuard{}
		accessDenied = accessDenied || perr.accessDenied()
	}
	if finding, applicable := credentialGuardFinding(guard); applicable {
		findings = append(findings, finding)
	} else {
		raw["credentialGuardApplies"] = false
	}
	if guard.VBSStatus != nil {
		raw["virtualizationBasedSecurityStatus"] = *guard.VBSStatus
	}

	var openCategoryI, openOther []string
	undetermined := 0
	for _, f := range findings {
		switch {
		case f.State == stigUndetermined:
			undetermined++
		case f.State == stigOpen && f.CategoryI:
			openCategoryI = append(openCategoryI, f.Setting)
		case f.State == stigOpen:
			openOther = append(openOther, f.Setting)
		}
	}
	total := len(findings)
	open := len(openCategoryI) + len(openOther)
	raw["settings"] = findings
	raw["sampled"] = total
	raw["open"] = open
	raw["openCategoryI"] = len(openCategoryI)
	raw["notDetermined"] = undetermined

	if undetermined == total {
		out := unknown("None of the sampled STIG settings could be read", raw)
		out.NeedsElevation = accessDenied && !h.Elevated()
		return out
	}

	named := func(titles []string) string {
		if len(titles) > maxStigTitlesInSummary {
			return strings.Join(titles[:maxStigTitlesInSummary], "; ") + fmt.Sprintf("; and %d more", len(titles)-maxStigTitlesInSummary)
		}
		return strings.Join(titles, "; ")
	}
	unread := ""
	if undetermined > 0 {
		unread = fmt.Sprintf("; %s not determined", plural(undetermined, "setting", "settings"))
	}
	var (
		status  Status
		current string
	)
	switch {
	case len(openCategoryI) > 0:
		status = StatusFail
		current = fmt.Sprintf("%d of %d sampled STIG settings open, %d of them Category I: %s%s",
			open, total, len(openCategoryI), named(openCategoryI), unread)
	case open > 0:
		status = StatusWarning
		current = fmt.Sprintf("%d of %d sampled STIG settings open, none of them Category I: %s%s", open, total, named(openOther), unread)
	case undetermined > 0:
		status = StatusUnknown
		current = fmt.Sprintf("%d of %d sampled STIG settings could not be read; the others are met", undetermined, total)
	default:
		status = StatusReview
		current = fmt.Sprintf("All %d sampled STIG settings are met; a SCAP or Evaluate-STIG scan is still needed to show no open Category I finding", total)
	}
	return Outcome{
		Status:         status,
		Summary:        current,
		CurrentValue:   current,
		Raw:            raw,
		NeedsElevation: status == StatusUnknown && accessDenied && !h.Elevated(),
	}
}
