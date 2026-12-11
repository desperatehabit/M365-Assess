package checks

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
)

// All fixtures here are invented. No value comes from a real machine.

// stigRequired pins what the check samples, independently of the table in
// stig.go: rule ID, severity, registry value and required data as published
// in the Microsoft Windows Server 2022 STIG, Version 2 Release 11.
var stigRequired = []struct {
	rule      string
	categoryI bool
	key, name string
	want      uint32
}{
	{"WN22-CC-000210", true, `SOFTWARE\Policies\Microsoft\Windows\Explorer`, "NoAutoplayfornonVolume", 1},
	{"WN22-CC-000220", true, `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer`, "NoAutorun", 1},
	{"WN22-CC-000230", true, `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer`, "NoDriveTypeAutoRun", 255},
	{"WN22-CC-000430", true, `SOFTWARE\Policies\Microsoft\Windows\Installer`, "AlwaysInstallElevated", 0},
	{"WN22-CC-000470", true, `SOFTWARE\Policies\Microsoft\Windows\WinRM\Client`, "AllowBasic", 0},
	{"WN22-CC-000500", true, `SOFTWARE\Policies\Microsoft\Windows\WinRM\Service`, "AllowBasic", 0},
	{"WN22-SO-000250", true, `SYSTEM\CurrentControlSet\Services\LanmanServer\Parameters`, "RestrictNullSessAccess", 1},
	{"WN22-CC-000480", false, `SOFTWARE\Policies\Microsoft\Windows\WinRM\Client`, "AllowUnencryptedTraffic", 0},
	{"WN22-CC-000510", false, `SOFTWARE\Policies\Microsoft\Windows\WinRM\Service`, "AllowUnencryptedTraffic", 0},
	{"WN22-CC-000490", false, `SOFTWARE\Policies\Microsoft\Windows\WinRM\Client`, "AllowDigest", 0},
	{"WN22-CC-000520", false, `SOFTWARE\Policies\Microsoft\Windows\WinRM\Service`, "DisableRunAs", 1},
	{"WN22-SO-000160", false, `SYSTEM\CurrentControlSet\Services\LanmanWorkstation\Parameters`, "RequireSecuritySignature", 1},
	{"WN22-SO-000180", false, `SYSTEM\CurrentControlSet\Services\LanmanWorkstation\Parameters`, "EnablePlainTextPassword", 0},
	{"WN22-CC-000020", false, `SYSTEM\CurrentControlSet\Control\SecurityProviders\WDigest`, "UseLogonCredential", 0},
	{"WN22-CC-000360", false, `SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services`, "fPromptForPassword", 1},
	{"WN22-CC-000380", false, `SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services`, "MinEncryptionLevel", 3},
	{"WN22-CC-000370", false, `SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services`, "fEncryptRPCTraffic", 1},
	{"WN22-CC-000340", false, `SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services`, "DisablePasswordSaving", 1},
	{"WN22-00-000470", false, `SYSTEM\CurrentControlSet\Control\SecureBoot\State`, "UEFISecureBootEnabled", 1},
}

// sampledSettings is every setting SVR-STIG-001 samples on a member server:
// the registry values, seven account policy settings and Credential Guard.
var sampledSettings = len(stigRequired) + 7 + 1

func TestStigSampleMatchesThePublishedRules(t *testing.T) {
	if len(stigRegistrySettings) != len(stigRequired) {
		t.Fatalf("the check samples %d registry settings, want %d", len(stigRegistrySettings), len(stigRequired))
	}
	byRule := map[string]stigRegistrySetting{}
	for _, s := range stigRegistrySettings {
		if _, dup := byRule[s.rule]; dup {
			t.Errorf("%s is sampled twice", s.rule)
		}
		byRule[s.rule] = s
		if strings.TrimSpace(s.title) == "" {
			t.Errorf("%s has no title", s.rule)
		}
	}
	for _, want := range stigRequired {
		got, ok := byRule[want.rule]
		if !ok {
			t.Errorf("%s is not sampled", want.rule)
			continue
		}
		if !strings.EqualFold(got.key, want.key) || got.name != want.name || got.want != want.want || got.categoryI != want.categoryI {
			t.Errorf("%s = {%s, %s, %d, categoryI %v}, want {%s, %s, %d, categoryI %v}",
				want.rule, got.key, got.name, got.want, got.categoryI, want.key, want.name, want.want, want.categoryI)
		}
	}
}

var stigCompliantPolicy = probe.AccountPolicy{
	MinPasswordLength: 14, PasswordHistory: 24, MaxPasswordAgeDays: 60, MinPasswordAgeDays: 1,
	LockoutThreshold: 3, LockoutDurationMinutes: 15, LockoutWindowMinutes: 15,
}

func TestAccountPolicyFindings(t *testing.T) {
	cases := []struct {
		name     string
		mutate   func(p *probe.AccountPolicy)
		wantOpen []string
		observed map[string]string
	}{
		{"compliant", func(*probe.AccountPolicy) {}, nil, map[string]string{
			"WN22-AC-000020": "3 attempts", "WN22-AC-000010": "15 minutes", "WN22-AC-000030": "15 minutes",
			"WN22-AC-000040": "24 passwords", "WN22-AC-000050": "60 days", "WN22-AC-000060": "1 days", "WN22-AC-000070": "14 characters",
		}},
		{"maximum password age at the limit", func(p *probe.AccountPolicy) { p.MaxPasswordAgeDays = 180 }, nil, nil},
		{"maximum password age past the limit", func(p *probe.AccountPolicy) { p.MaxPasswordAgeDays = 181 }, []string{"WN22-AC-000050"}, nil},
		{"passwords never expire", func(p *probe.AccountPolicy) { p.MaxPasswordAgeDays = -1 }, []string{"WN22-AC-000050"},
			map[string]string{"WN22-AC-000050": "passwords never expire"}},
		{"accounts never lock", func(p *probe.AccountPolicy) { p.LockoutThreshold = 0 }, []string{"WN22-AC-000020"},
			map[string]string{"WN22-AC-000020": "accounts never lock"}},
		{"one bad logon locks the account", func(p *probe.AccountPolicy) { p.LockoutThreshold = 1 }, nil, nil},
		{"four bad logons allowed", func(p *probe.AccountPolicy) { p.LockoutThreshold = 4 }, []string{"WN22-AC-000020"}, nil},
		{"lockout too short", func(p *probe.AccountPolicy) { p.LockoutDurationMinutes = 14 }, []string{"WN22-AC-000010"}, nil},
		{"locked until an administrator unlocks", func(p *probe.AccountPolicy) { p.LockoutDurationMinutes = -1 }, nil,
			map[string]string{"WN22-AC-000010": "until an administrator unlocks"}},
		{"counter reset too soon", func(p *probe.AccountPolicy) { p.LockoutWindowMinutes = 14 }, []string{"WN22-AC-000030"}, nil},
		{"short password history", func(p *probe.AccountPolicy) { p.PasswordHistory = 23 }, []string{"WN22-AC-000040"}, nil},
		{"password can be changed again at once", func(p *probe.AccountPolicy) { p.MinPasswordAgeDays = 0 }, []string{"WN22-AC-000060"}, nil},
		{"short passwords", func(p *probe.AccountPolicy) { p.MinPasswordLength = 13 }, []string{"WN22-AC-000070"}, nil},
		{"windows defaults", func(p *probe.AccountPolicy) {
			*p = probe.AccountPolicy{MaxPasswordAgeDays: 42, LockoutDurationMinutes: 30, LockoutWindowMinutes: 30}
		}, []string{"WN22-AC-000020", "WN22-AC-000040", "WN22-AC-000060", "WN22-AC-000070"}, nil},
	}
	wantOrder := []string{"WN22-AC-000020", "WN22-AC-000010", "WN22-AC-000030", "WN22-AC-000040", "WN22-AC-000050", "WN22-AC-000060", "WN22-AC-000070"}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			policy := stigCompliantPolicy
			tc.mutate(&policy)
			findings := accountPolicyFindings(policy)
			if len(findings) != len(wantOrder) {
				t.Fatalf("got %d findings, want %d", len(findings), len(wantOrder))
			}
			var open []string
			for i, f := range findings {
				if f.Rule != wantOrder[i] {
					t.Errorf("finding %d is %s, want %s", i, f.Rule, wantOrder[i])
				}
				if f.CategoryI {
					t.Errorf("%s is marked Category I; no account policy rule is", f.Rule)
				}
				if f.Setting == "" || f.Observed == "" {
					t.Errorf("%s: empty setting or observed value", f.Rule)
				}
				switch f.State {
				case stigOpen:
					open = append(open, f.Rule)
				case stigMet:
				default:
					t.Errorf("%s: state %q", f.Rule, f.State)
				}
				if want, ok := tc.observed[f.Rule]; ok && f.Observed != want {
					t.Errorf("%s observed %q, want %q", f.Rule, f.Observed, want)
				}
			}
			if strings.Join(open, ",") != strings.Join(tc.wantOpen, ",") {
				t.Errorf("open = %v, want %v", open, tc.wantOpen)
			}
		})
	}
}

func TestCredentialGuardFinding(t *testing.T) {
	role := func(n int) *int { return &n }
	cases := []struct {
		name           string
		doc            deviceGuard
		wantState      string
		wantApplicable bool
	}{
		{"member server, credential guard running", deviceGuard{DomainRole: role(3), ServicesRunning: []int{1, 2}}, stigMet, true},
		{"member server, only another service running", deviceGuard{DomainRole: role(3), ServicesRunning: []int{2}}, stigOpen, true},
		{"member server, nothing running", deviceGuard{DomainRole: role(3)}, stigOpen, true},
		{"member workstation, credential guard running", deviceGuard{DomainRole: role(1), ServicesRunning: []int{1}}, stigMet, true},
		{"backup domain controller", deviceGuard{DomainRole: role(4)}, stigUndetermined, false},
		{"primary domain controller", deviceGuard{DomainRole: role(5), ServicesRunning: []int{1}}, stigUndetermined, false},
		{"standalone server", deviceGuard{DomainRole: role(2)}, stigUndetermined, false},
		{"standalone workstation", deviceGuard{DomainRole: role(0)}, stigUndetermined, false},
		{"domain role not reported", deviceGuard{ServicesRunning: []int{1}}, stigUndetermined, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			finding, applicable := credentialGuardFinding(tc.doc)
			if finding.State != tc.wantState || applicable != tc.wantApplicable {
				t.Errorf("state %q applicable %v, want %q %v", finding.State, applicable, tc.wantState, tc.wantApplicable)
			}
			if finding.Rule != "WN22-MS-000140" || !finding.CategoryI {
				t.Errorf("finding = %+v, want rule WN22-MS-000140 marked Category I", finding)
			}
		})
	}
}

const (
	deviceGuardMemberRunning    = `{"vbsStatus":2,"servicesRunning":[1,2],"domainRole":3}`
	deviceGuardMemberNotRunning = `{"vbsStatus":0,"servicesRunning":[0],"domainRole":3}`
	deviceGuardDomainController = `{"vbsStatus":0,"servicesRunning":[0],"domainRole":5}`
)

// stigServer is a member server on which every sampled setting is met.
func stigServer() *probetest.Host {
	h := probetest.Windows().SetCommand(probe.CmdWinDeviceGuard, deviceGuardMemberRunning)
	for _, s := range stigRequired {
		h.SetDWORD(s.key, s.name, s.want)
	}
	policy := stigCompliantPolicy
	h.AccountPolicy = &policy
	return h
}

func TestServerSTIG(t *testing.T) {
	denyRegistry := func(h *probetest.Host) {
		for _, s := range stigRequired {
			h.RegErrors[strings.ToLower(s.key)] = probe.ErrPermission
		}
	}
	clear := func(h *probetest.Host, rule string) {
		for _, s := range stigRequired {
			if s.rule == rule {
				delete(h.DWORDs, probetest.RegName(s.key, s.name))
				return
			}
		}
		panic("no rule " + rule)
	}
	set := func(h *probetest.Host, rule string, value uint32) {
		for _, s := range stigRequired {
			if s.rule == rule {
				h.SetDWORD(s.key, s.name, value)
				return
			}
		}
		panic("no rule " + rule)
	}

	cases := []struct {
		name               string
		mutate             func(h *probetest.Host)
		want               Status
		needsElevation     bool
		wantOpen           int
		wantOpenCategoryI  int
		wantNotDetermined  int
		wantSampled        int
		contains           []string
		wantCredGuardNA    bool
		wantSettingStates  map[string]string
		wantSettingObserve map[string]string
	}{
		{name: "every sampled setting met is still only a review", mutate: func(*probetest.Host) {},
			want: StatusReview, wantSampled: sampledSettings,
			contains: []string{fmt.Sprintf("All %d sampled STIG settings are met", sampledSettings), "SCAP or Evaluate-STIG scan is still needed"}},
		{name: "a domain controller is not asked for credential guard", mutate: func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinDeviceGuard, deviceGuardDomainController)
		}, want: StatusReview, wantSampled: sampledSettings - 1, wantCredGuardNA: true,
			contains: []string{fmt.Sprintf("All %d sampled STIG settings are met", sampledSettings-1)}},

		{name: "one category I setting open", mutate: func(h *probetest.Host) { set(h, "WN22-CC-000430", 1) },
			want: StatusFail, wantSampled: sampledSettings, wantOpen: 1, wantOpenCategoryI: 1,
			contains:           []string{fmt.Sprintf("1 of %d sampled STIG settings open, 1 of them Category I: Windows Installer never installs with elevated privileges", sampledSettings)},
			wantSettingStates:  map[string]string{"WN22-CC-000430": stigOpen, "WN22-CC-000470": stigMet},
			wantSettingObserve: map[string]string{"WN22-CC-000430": "1"}},
		{name: "a setting that is not configured is open", mutate: func(h *probetest.Host) { clear(h, "WN22-CC-000470") },
			want: StatusFail, wantSampled: sampledSettings, wantOpen: 1, wantOpenCategoryI: 1,
			contains:           []string{"WinRM client refuses Basic authentication"},
			wantSettingObserve: map[string]string{"WN22-CC-000470": "not configured"}},
		{name: "credential guard not running on a member server is category I", mutate: func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinDeviceGuard, deviceGuardMemberNotRunning)
		}, want: StatusFail, wantSampled: sampledSettings, wantOpen: 1, wantOpenCategoryI: 1,
			contains:           []string{"Credential Guard running"},
			wantSettingObserve: map[string]string{"WN22-MS-000140": "not running"}},
		{name: "category I and other settings open together", mutate: func(h *probetest.Host) {
			set(h, "WN22-CC-000230", 145)
			set(h, "WN22-CC-000020", 1)
		}, want: StatusFail, wantSampled: sampledSettings, wantOpen: 2, wantOpenCategoryI: 1,
			contains: []string{fmt.Sprintf("2 of %d sampled STIG settings open, 1 of them Category I: AutoPlay off for all drives", sampledSettings)}},
		{name: "an unconfigured server", mutate: func(h *probetest.Host) {
			h.DWORDs = map[string]uint32{}
			h.AccountPolicy = &probe.AccountPolicy{MaxPasswordAgeDays: 42, LockoutDurationMinutes: 30, LockoutWindowMinutes: 30}
			h.SetCommand(probe.CmdWinDeviceGuard, deviceGuardMemberNotRunning)
		}, want: StatusFail, wantSampled: sampledSettings, wantOpen: 19 + 4 + 1, wantOpenCategoryI: 8,
			contains: []string{"8 of them Category I", "; and 3 more"}},

		{name: "only a setting outside category I open", mutate: func(h *probetest.Host) { set(h, "WN22-CC-000020", 1) },
			want: StatusWarning, wantSampled: sampledSettings, wantOpen: 1,
			contains: []string{fmt.Sprintf("1 of %d sampled STIG settings open, none of them Category I: WDigest keeps no plaintext credentials in memory", sampledSettings)}},
		{name: "weak account policy", mutate: func(h *probetest.Host) {
			h.AccountPolicy = &probe.AccountPolicy{
				MinPasswordLength: 8, PasswordHistory: 24, MaxPasswordAgeDays: 60, MinPasswordAgeDays: 1,
				LockoutThreshold: 10, LockoutDurationMinutes: 15, LockoutWindowMinutes: 15,
			}
		}, want: StatusWarning, wantSampled: sampledSettings, wantOpen: 2,
			contains:           []string{"Account lockout threshold of 3 or fewer attempts", "Minimum password length of 14 characters"},
			wantSettingObserve: map[string]string{"WN22-AC-000070": "8 characters", "WN22-AC-000020": "10 attempts"}},
		{name: "secure boot not reported", mutate: func(h *probetest.Host) { clear(h, "WN22-00-000470") },
			want: StatusWarning, wantSampled: sampledSettings, wantOpen: 1,
			contains:           []string{"Secure Boot on"},
			wantSettingObserve: map[string]string{"WN22-00-000470": "not reported (legacy BIOS, or firmware without Secure Boot)"}},
		{name: "encryption level above the required one is still not the required one", mutate: func(h *probetest.Host) {
			set(h, "WN22-CC-000380", 4)
		}, want: StatusWarning, wantSampled: sampledSettings, wantOpen: 1, contains: []string{"Remote Desktop encryption level High"}},
		{name: "open settings and unread settings are both reported", mutate: func(h *probetest.Host) {
			set(h, "WN22-CC-000020", 1)
			h.AccountPolicy = nil
		}, want: StatusWarning, wantSampled: sampledSettings, wantOpen: 1, wantNotDetermined: 7,
			contains: []string{"none of them Category I", "; 7 settings not determined"}},

		{name: "account policy not readable", mutate: func(h *probetest.Host) { h.AccountPolicy = nil },
			want: StatusUnknown, wantSampled: sampledSettings, wantNotDetermined: 7,
			contains: []string{fmt.Sprintf("7 of %d sampled STIG settings could not be read; the others are met", sampledSettings)}},
		{name: "account policy refused to an unprivileged agent", mutate: func(h *probetest.Host) {
			h.AccountPolicy = nil
			h.AccountPolicyError = probe.ErrPermission
		}, want: StatusUnknown, needsElevation: true, wantSampled: sampledSettings, wantNotDetermined: 7},
		{name: "account policy refused to an elevated agent", mutate: func(h *probetest.Host) {
			h.AccountPolicy = nil
			h.AccountPolicyError = probe.ErrPermission
			h.IsElevated = true
		}, want: StatusUnknown, wantSampled: sampledSettings, wantNotDetermined: 7},
		{name: "device guard not readable", mutate: func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinDeviceGuard, psAccessDenied)
		}, want: StatusUnknown, needsElevation: true, wantSampled: sampledSettings, wantNotDetermined: 1,
			wantSettingStates: map[string]string{"WN22-MS-000140": stigUndetermined}},
		{name: "device guard class missing", mutate: func(h *probetest.Host) {
			h.SetCommand(probe.CmdWinDeviceGuard, psInvalidNamespace)
		}, want: StatusUnknown, wantSampled: sampledSettings, wantNotDetermined: 1},
		{name: "one registry key refused", mutate: func(h *probetest.Host) {
			h.RegErrors[strings.ToLower(probe.RegKeyWDigest)] = errors.New("boom")
		}, want: StatusUnknown, wantSampled: sampledSettings, wantNotDetermined: 1,
			wantSettingStates: map[string]string{"WN22-CC-000020": stigUndetermined}},
		{name: "nothing readable", mutate: func(h *probetest.Host) {
			denyRegistry(h)
			h.AccountPolicy = nil
			h.AccountPolicyError = probe.ErrPermission
			h.SetCommand(probe.CmdWinDeviceGuard, psAccessDenied)
		}, want: StatusUnknown, needsElevation: true, wantSampled: sampledSettings, wantNotDetermined: sampledSettings,
			contains: []string{"None of the sampled STIG settings could be read"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := stigServer()
			tc.mutate(h)
			r := run(t, h, "SVR-STIG-001", Options{})
			wantStatus(t, r, tc.want, tc.contains...)
			if r.Status == StatusPass {
				t.Error("SVR-STIG-001 passed; a sample can never show a clean scan")
			}
			if r.NeedsElevation != tc.needsElevation {
				t.Errorf("NeedsElevation = %v, want %v", r.NeedsElevation, tc.needsElevation)
			}
			for key, want := range map[string]int{
				"sampled": tc.wantSampled, "open": tc.wantOpen, "openCategoryI": tc.wantOpenCategoryI, "notDetermined": tc.wantNotDetermined,
			} {
				if got, _ := r.Raw[key].(int); got != want {
					t.Errorf("raw[%q] = %v, want %d", key, r.Raw[key], want)
				}
			}
			if _, na := r.Raw["credentialGuardApplies"]; na != tc.wantCredGuardNA {
				t.Errorf("raw credentialGuardApplies present = %v, want %v", na, tc.wantCredGuardNA)
			}
			findings, ok := r.Raw["settings"].([]stigFinding)
			if !ok || len(findings) != tc.wantSampled {
				t.Fatalf("raw settings = %T with %d entries, want %d findings", r.Raw["settings"], len(findings), tc.wantSampled)
			}
			byRule := map[string]stigFinding{}
			for _, f := range findings {
				if f.Rule == "" || f.Setting == "" {
					t.Errorf("finding without a rule or title: %+v", f)
				}
				byRule[f.Rule] = f
			}
			for rule, want := range tc.wantSettingStates {
				if byRule[rule].State != want {
					t.Errorf("%s state = %q, want %q", rule, byRule[rule].State, want)
				}
			}
			for rule, want := range tc.wantSettingObserve {
				if byRule[rule].Observed != want {
					t.Errorf("%s observed = %q, want %q", rule, byRule[rule].Observed, want)
				}
			}
		})
	}

	t.Run("evidence carries the policy numbers and nothing about accounts", func(t *testing.T) {
		r := run(t, stigServer(), "SVR-STIG-001", Options{})
		policy, ok := r.Raw["accountPolicy"].(map[string]any)
		if !ok {
			t.Fatalf("raw accountPolicy = %T", r.Raw["accountPolicy"])
		}
		for key, want := range map[string]int{
			"lockoutThreshold": 3, "lockoutDurationMinutes": 15, "lockoutWindowMinutes": 15, "passwordHistory": 24,
			"maxPasswordAgeDays": 60, "minPasswordAgeDays": 1, "minPasswordLength": 14,
		} {
			if policy[key] != want {
				t.Errorf("accountPolicy[%q] = %v, want %d", key, policy[key], want)
			}
		}
		if len(policy) != 7 {
			t.Errorf("accountPolicy has %d keys, want 7", len(policy))
		}
		if got := r.Raw["virtualizationBasedSecurityStatus"]; got != 2 {
			t.Errorf("virtualizationBasedSecurityStatus = %v, want 2", got)
		}
	})
}
