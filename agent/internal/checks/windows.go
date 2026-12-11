package checks

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// Grading thresholds. Each is a deliberate choice; see agent/README.md.
const (
	// maxLockSeconds is the longest acceptable machine inactivity limit.
	maxLockSeconds = 900
	// maxSignatureAgeDays is how stale antivirus definitions may be.
	maxSignatureAgeDays = 7
	// patchCycleDays is the longest gap between two monthly Windows quality
	// updates (second Tuesday to second Tuesday).
	patchCycleDays = 35
	// Deployment windows from the control text: 14 days for workstations and
	// up to 30 for servers. A machine patched inside its window can therefore
	// show a newest update as old as patchCycleDays plus the window.
	workstationPatchWindowDays = 14
	serverPatchWindowDays      = 30
)

var windowsChecks = []Check{
	{
		ID: "WIN-DISK-001", FactKind: "disk-encryption", Severity: "High",
		Setting: "Windows Endpoint Full-Disk Encryption (BitLocker)",
		OS:      probe.OSWindows, Kind: KindWorkstation, Privilege: PrivilegeRequired,
		Measures:         "BitLocker protection status of the operating-system volume and every fixed data volume.",
		NotAssessed:      "Recovery-key escrow.",
		RecommendedValue: "BitLocker protection on for the OS volume and all fixed data volumes",
		Run:              checkBitLocker,
	},
	{
		ID: "WIN-ADMIN-001", FactKind: "local-admins", Severity: "High",
		Setting: "Windows Endpoint Local Administrators Membership",
		OS:      probe.OSWindows, Kind: KindWorkstation, Privilege: PrivilegeNone,
		Measures:         "Members of the built-in Administrators group, classified as expected, unexpected user, broad group, or group needing review; and whether a Windows LAPS policy, or a legacy Microsoft LAPS policy, is in force to rotate the local administrator password.",
		NotAssessed:      "Membership of nested groups, whether the built-in Administrator account is enabled, and whether LAPS has rotated the password or escrowed it.",
		RecommendedValue: "Only the built-in Administrator, Domain Admins, Entra ID role principals and operator-approved accounts; the local administrator password rotated by Windows LAPS",
		Run:              checkLocalAdmins,
	},
	{
		ID: "WIN-EDR-001", FactKind: "av-edr", Severity: "High",
		Setting: "Windows Endpoint Anti-Malware Real-Time Protection",
		OS:      probe.OSWindows, Kind: KindWorkstation, Privilege: PrivilegeNone,
		Measures:         "Microsoft Defender Antivirus real-time protection, tamper protection and definition age, or an enabled third-party antivirus registered with Windows Security Center.",
		NotAssessed:      "EDR sensors that do not register as antivirus, and whether the sensor reports to its console.",
		RecommendedValue: "Real-time protection on, tamper protection on, definitions no older than 7 days",
		Run:              checkAntiMalware,
	},
	{
		ID: "WIN-PATCH-001", FactKind: "os-patch", Severity: "High",
		Setting: "Windows Endpoint Update Recency",
		OS:      probe.OSWindows, Kind: KindWorkstation, Privilege: PrivilegeNone,
		Measures:         "Install date of the newest Windows update, and whether a restart is pending to finish installing updates.",
		NotAssessed:      "Third-party application patching and update-ring policy.",
		RecommendedValue: fmt.Sprintf("Newest Windows update installed within %d days, no restart pending", patchCycleDays+workstationPatchWindowDays),
		Run: func(ctx context.Context, h probe.Host, _ Options) Outcome {
			return checkWindowsPatch(ctx, h, patchCycleDays+workstationPatchWindowDays)
		},
	},
	{
		ID: "WIN-FIREWALL-001", FactKind: "firewall", Severity: "High",
		Setting: "Windows Endpoint Defender Firewall Profiles",
		OS:      probe.OSWindows, Kind: KindWorkstation, Privilege: PrivilegeNone,
		Measures:         "Effective Defender Firewall state and default inbound action for the Domain, Private and Public profiles.",
		NotAssessed:      "Individual allow rules, and whether users can change the firewall.",
		RecommendedValue: "Firewall on with default inbound Block for Domain, Private and Public profiles",
		Run: func(ctx context.Context, h probe.Host, _ Options) Outcome {
			return checkWindowsFirewall(ctx, h)
		},
	},
	{
		ID: "WIN-LOCK-001", FactKind: "custom", Severity: "Medium",
		Setting: "Windows Endpoint Inactivity Lock Timeout",
		OS:      probe.OSWindows, Kind: KindWorkstation, Privilege: PrivilegeNone,
		Measures:         "The machine inactivity limit set by Group Policy or by Intune device lock policy.",
		NotAssessed:      "Per-user screen saver policy, which is not visible to a machine-level agent.",
		RecommendedValue: "Machine inactivity limit of 900 seconds (15 minutes) or less",
		Run:              checkInactivityLock,
	},
	{
		ID: "WIN-USB-001", FactKind: "custom", Severity: "Medium",
		Setting: "Windows Endpoint Removable Storage Restrictions",
		OS:      probe.OSWindows, Kind: KindWorkstation, Privilege: PrivilegeNone,
		Measures:         "Machine policy that restricts removable storage (Group Policy or Intune deny rules, BitLocker To Go required for write access, removable-device installation blocked, the USB storage driver disabled, or Microsoft Defender Device Control with a default of deny), and whether AutoPlay is turned off for removable drives.",
		NotAssessed:      "The content of Defender Device Control rules, per-user policy, restrictions enforced by a third-party device-control product, and approved exceptions.",
		RecommendedValue: "Write access to removable storage blocked or limited to BitLocker-protected drives; AutoPlay off for removable drives",
		Run:              checkRemovableStorage,
	},
	{
		ID: "WIN-DNS-001", FactKind: "custom", Severity: "Medium",
		Setting: "Windows Endpoint DNS Filtering and Browser Web Protection",
		OS:      probe.OSWindows, Kind: KindWorkstation, Privilege: PrivilegeNone,
		Measures:         "Whether Microsoft Defender Network Protection blocks, or a DNSFilter, Cisco Umbrella or Cloudflare WARP client is running; and whether machine policy enforces SmartScreen for Windows, and SmartScreen for Microsoft Edge or Safe Browsing for Google Chrome.",
		NotAssessed:      "DNS filtering applied at the network edge or by a client not on that list, the filtering policy itself, per-user browser policy, other browsers, and browser extension restrictions.",
		RecommendedValue: "Network Protection in block mode or a DNS filtering client running; SmartScreen enforced by policy for Windows and for the managed browser",
		Run:              checkWebProtection,
	},
	{
		ID: "SVR-PATCH-001", FactKind: "os-patch", Severity: "High",
		Setting: "Windows Server Update Recency",
		OS:      probe.OSWindows, Kind: KindServer, Privilege: PrivilegeNone,
		Measures:         "Install date of the newest Windows update, and whether a restart is pending to finish installing updates.",
		NotAssessed:      "Whether the Windows Server release is still inside its support lifecycle.",
		RecommendedValue: fmt.Sprintf("Newest Windows update installed within %d days, no restart pending", patchCycleDays+serverPatchWindowDays),
		Run: func(ctx context.Context, h probe.Host, _ Options) Outcome {
			return checkWindowsPatch(ctx, h, patchCycleDays+serverPatchWindowDays)
		},
	},
	{
		ID: "SVR-HARDEN-001", FactKind: "custom", Severity: "High",
		Setting: "Windows Server Baseline Hardening (SMB, TLS 1.0/1.1, Firewall, Remote Desktop)",
		OS:      probe.OSWindows, Kind: KindServer, Privilege: PrivilegePartial,
		Measures:         "SMBv1 server protocol disabled, SMB signing required by the SMB server, TLS 1.0 and TLS 1.1 disabled for the Schannel server role, Defender Firewall on for every profile, and Network Level Authentication required wherever Remote Desktop accepts connections.",
		NotAssessed:      "Whether Remote Desktop is reachable from outside the management network, SMB signing on the client side, and installed roles and services.",
		RecommendedValue: "SMBv1 disabled; SMB signing required; TLS 1.0 and 1.1 disabled; firewall on for all profiles; Remote Desktop off or requiring Network Level Authentication",
		Run:              checkServerHardening,
	},
	{
		ID: "SVR-LOGGING-001", FactKind: "custom", Severity: "Medium",
		Setting: "Windows Server Security and PowerShell Logging",
		OS:      probe.OSWindows, Kind: KindServer, Privilege: PrivilegeNone,
		Measures:         "Windows Event Log service running and PowerShell script block logging enabled by policy. The Security log maximum size is recorded as evidence and not graded.",
		NotAssessed:      "Forwarding to a central log collector, retention, audit policy and time synchronisation.",
		RecommendedValue: "Event Log service running; PowerShell script block logging enabled",
		Run:              checkServerLogging,
	},
	{
		ID: "SVR-BACKUP-001", FactKind: "custom", Severity: "High",
		Setting: "Windows Server Backup Recency",
		OS:      probe.OSWindows, Kind: KindServer, Privilege: PrivilegePartial,
		Measures:         "Whether Windows Server Backup is installed, when it last ran and last succeeded, and the age of the newest volume shadow copy.",
		NotAssessed:      "Backups taken by any other product, whether a copy is offsite, immutable or air-gapped, backup console credentials, and restore tests. This check never passes on its own, because the control rests on that operator evidence.",
		RecommendedValue: "Daily backups succeeding, with an offsite immutable copy and a restore test within 90 days",
		Run:              checkServerBackup,
	},
	{
		ID: "SVR-STIG-001", FactKind: "custom", Severity: "High",
		Setting: "Windows Server STIG Setting Sample",
		OS:      probe.OSWindows, Kind: KindServer, Privilege: PrivilegePartial,
		Measures:         "A fixed sample of settings the Windows Server STIG requires, read from the registry and the local account policy: AutoPlay and AutoRun, Windows Installer elevation, WinRM authentication and encryption, anonymous access to shares, SMB client signing, WDigest, Remote Desktop session security, Secure Boot, password and account lockout policy, and Credential Guard on domain members. Seven of the sampled settings are Category I in the STIG.",
		NotAssessed:      "Every STIG rule outside the sample, including user rights assignments, audit policy, LSA settings (anonymous enumeration, LAN Manager authentication level), password complexity and any compensating control. This check never passes on its own, because the control asks for a SCAP or Evaluate-STIG scan with no open Category I finding.",
		RecommendedValue: "Every sampled setting at its STIG value, and a SCAP or Evaluate-STIG scan showing no open Category I finding",
		Run:              checkServerSTIG,
	},
}

// ---- WIN-DISK-001 ----

type bitLockerVolume struct {
	DriveLetter      *string `json:"DriveLetter"`
	VolumeType       *int    `json:"VolumeType"`
	ProtectionStatus *int    `json:"ProtectionStatus"`
	ConversionStatus *int    `json:"ConversionStatus"`
	EncryptionMethod *int    `json:"EncryptionMethod"`
}

var encryptionMethods = map[int]string{
	0: "none", 1: "AES 128 with diffuser", 2: "AES 256 with diffuser", 3: "AES 128", 4: "AES 256",
	5: "hardware encryption", 6: "XTS-AES 128", 7: "XTS-AES 256",
}

func intOr(p *int, fallback int) int {
	if p == nil {
		return fallback
	}
	return *p
}

func checkBitLocker(ctx context.Context, h probe.Host, _ Options) Outcome {
	doc, perr, err := runPS[psItems[bitLockerVolume]](ctx, h, probe.CmdWinBitLocker)
	if perr.notPresent() {
		return Outcome{
			Status:       StatusFail,
			Summary:      "BitLocker is not available on this device (the BitLocker WMI provider is not installed)",
			CurrentValue: "BitLocker not installed",
			Raw:          map[string]any{"provider": "absent"},
		}
	}
	if perr != nil || err != nil {
		return probeFailed("BitLocker status", perr, err)
	}

	type volumeState struct {
		Drive  string `json:"drive"`
		Role   string `json:"role"`
		State  string `json:"state"`
		Method string `json:"method,omitempty"`
	}
	var (
		volumes  []volumeState
		statuses []Status
		parts    []string
		hasOS    bool
	)
	for _, v := range doc.Items {
		drive := "(no drive letter)"
		if v.DriveLetter != nil && *v.DriveLetter != "" {
			drive = *v.DriveLetter
		}
		// VolumeType: 0 operating system, 1 fixed data, 2 portable. Older
		// builds omit it; treat C: as the operating-system volume there.
		role := "data"
		switch {
		case v.VolumeType != nil && *v.VolumeType == 0, v.VolumeType == nil && strings.EqualFold(drive, "C:"):
			role = "os"
		case v.VolumeType != nil && *v.VolumeType == 2:
			continue
		}

		protection := intOr(v.ProtectionStatus, 0)
		conversion := intOr(v.ConversionStatus, 0)
		var state string
		var status Status
		switch {
		case protection == 1:
			state, status = "protected", StatusPass
		case protection == 2:
			// Locked data volume: encrypted, and not unlocked on this boot.
			state, status = "locked", StatusPass
		case conversion == 1:
			state, status = "protection suspended", StatusWarning
		case conversion == 2 || conversion == 4:
			state, status = "encryption in progress", StatusWarning
		default:
			state = "not encrypted"
			status = StatusWarning
			if role == "os" {
				status = StatusFail
			}
		}
		if role == "os" {
			hasOS = true
		}
		method := encryptionMethods[intOr(v.EncryptionMethod, 0)]
		if state == "not encrypted" {
			method = ""
		}
		volumes = append(volumes, volumeState{Drive: drive, Role: role, State: state, Method: method})
		statuses = append(statuses, status)
		label := drive + " " + state
		if method != "" {
			label += " (" + method + ")"
		}
		parts = append(parts, label)
	}

	raw := map[string]any{"volumes": volumes}
	if len(volumes) == 0 || !hasOS {
		return Outcome{
			Status:       StatusUnknown,
			Summary:      "BitLocker reported no operating-system volume",
			CurrentValue: "No operating-system volume reported",
			Raw:          raw,
		}
	}
	status := worst(statuses...)
	current := strings.Join(parts, "; ")
	summary := "BitLocker: " + current
	return Outcome{Status: status, Summary: summary, CurrentValue: current, Raw: raw}
}

// ---- WIN-ADMIN-001 ----

var (
	reDomainRID  = regexp.MustCompile(`^S-1-5-21-\d+-\d+-\d+-(\d+)$`)
	broadSIDs    = map[string]string{"S-1-1-0": "Everyone", "S-1-5-11": "Authenticated Users", "S-1-5-4": "INTERACTIVE", "S-1-5-32-545": "Users", "S-1-5-32-546": "Guests", "S-1-5-7": "Anonymous"}
	broadRIDs    = map[string]string{"501": "Guest", "513": "Domain Users", "514": "Domain Guests", "515": "Domain Computers"}
	expectedRIDs = map[string]string{"500": "built-in Administrator", "512": "Domain Admins", "519": "Enterprise Admins"}
)

// classifyAdmin sorts one Administrators member into a class and says why.
func classifyAdmin(m probe.GroupMember, allowed map[string]bool) (class, reason string) {
	sid := strings.ToUpper(m.SID)
	name := strings.ToLower(m.Name)
	bare := name
	if i := strings.LastIndex(bare, `\`); i >= 0 {
		bare = bare[i+1:]
	}
	if allowed[strings.ToLower(m.SID)] || (name != "" && (allowed[name] || allowed[bare])) {
		return "expected", "operator-approved"
	}
	if label, ok := broadSIDs[sid]; ok {
		return "broad", label
	}
	if match := reDomainRID.FindStringSubmatch(sid); match != nil {
		if label, ok := broadRIDs[match[1]]; ok {
			return "broad", label
		}
		if label, ok := expectedRIDs[match[1]]; ok {
			return "expected", label
		}
	}
	if strings.HasPrefix(sid, "S-1-12-1-") && m.Type != probe.MemberUser {
		// Entra ID role and group principals do not resolve to a name on the
		// device, so they cannot be told apart from one another.
		return "expected", "Entra ID principal"
	}
	switch m.Type {
	case probe.MemberUser:
		return "user", "user account"
	case probe.MemberGroup, probe.MemberWellKnown, probe.MemberComputer:
		return "group", "membership not expanded"
	default:
		return "orphan", "SID does not resolve"
	}
}

func checkLocalAdmins(_ context.Context, h probe.Host, opt Options) Outcome {
	members, err := h.LocalAdministrators()
	if err != nil {
		return probeFailed("Local Administrators membership", nil, err)
	}
	if len(members) == 0 {
		// The built-in Administrator cannot be removed from the group, so an
		// empty list means the lookup returned nothing, not that nobody is an
		// administrator.
		return unknown("The local Administrators group returned no members", nil)
	}
	allowed := make(map[string]bool, len(opt.AllowedLocalAdmins))
	for _, a := range opt.AllowedLocalAdmins {
		if a = strings.ToLower(strings.TrimSpace(a)); a != "" {
			allowed[a] = true
		}
	}

	type memberReport struct {
		Name   string `json:"name"`
		SID    string `json:"sid"`
		Type   string `json:"type"`
		Class  string `json:"class"`
		Reason string `json:"reason"`
	}
	byClass := map[string][]string{}
	report := make([]memberReport, 0, len(members))
	for _, m := range members {
		class, reason := classifyAdmin(m, allowed)
		display := m.Name
		if display == "" {
			display = m.SID
		}
		byClass[class] = append(byClass[class], display)
		report = append(report, memberReport{Name: m.Name, SID: m.SID, Type: m.Type, Class: class, Reason: reason})
	}
	for _, names := range byClass {
		sort.Strings(names)
	}

	status := StatusPass
	var findings []string
	if n := len(byClass["broad"]); n > 0 {
		status = worst(status, StatusFail)
		findings = append(findings, plural(n, "broad group", "broad groups")+" ("+strings.Join(byClass["broad"], ", ")+")")
	}
	if n := len(byClass["user"]); n > 0 {
		status = worst(status, StatusFail)
		findings = append(findings, plural(n, "unexpected user account", "unexpected user accounts")+" ("+strings.Join(byClass["user"], ", ")+")")
	}
	if n := len(byClass["group"]); n > 0 {
		status = worst(status, StatusWarning)
		findings = append(findings, plural(n, "group to review", "groups to review")+" ("+strings.Join(byClass["group"], ", ")+")")
	}
	if n := len(byClass["orphan"]); n > 0 {
		status = worst(status, StatusWarning)
		findings = append(findings, plural(n, "unresolved SID", "unresolved SIDs"))
	}

	current := plural(len(members), "member", "members")
	if len(findings) == 0 {
		current += ", all expected"
	} else {
		current += ": " + strings.Join(findings, "; ")
	}
	raw := map[string]any{"members": report}
	lapsStatus, lapsLabel := lapsState(h, raw)
	current += "; " + lapsLabel
	return Outcome{
		Status:       worst(status, lapsStatus),
		Summary:      "Local Administrators: " + current,
		CurrentValue: current,
		Raw:          raw,
	}
}

// ---- WIN-EDR-001 ----

type defenderStatus struct {
	AMServiceEnabled          *bool   `json:"AMServiceEnabled"`
	AntivirusEnabled          *bool   `json:"AntivirusEnabled"`
	RealTimeProtectionEnabled *bool   `json:"RealTimeProtectionEnabled"`
	IsTamperProtected         *bool   `json:"IsTamperProtected"`
	AntivirusSignatureAge     *int    `json:"AntivirusSignatureAge"`
	AMRunningMode             *string `json:"AMRunningMode"`
}

type avProduct struct {
	DisplayName  string `json:"displayName"`
	ProductState int    `json:"productState"`
}

func isTrue(p *bool) bool { return p != nil && *p }

func isDefenderProduct(name string) bool {
	n := strings.ToLower(name)
	return strings.Contains(n, "windows defender") || strings.Contains(n, "microsoft defender")
}

func checkAntiMalware(ctx context.Context, h probe.Host, _ Options) Outcome {
	defDoc, defPerr, defErr := runPS[psItems[defenderStatus]](ctx, h, probe.CmdWinDefender)
	prodDoc, prodPerr, prodErr := runPS[psItems[avProduct]](ctx, h, probe.CmdWinAVProducts)
	haveDefender := defPerr == nil && defErr == nil && len(defDoc.Items) > 0
	haveProducts := prodPerr == nil && prodErr == nil

	raw := map[string]any{}
	type productReport struct {
		Name     string `json:"name"`
		Enabled  bool   `json:"enabled"`
		UpToDate bool   `json:"upToDate"`
	}
	var thirdPartyOn, thirdPartyCurrent []string
	if haveProducts {
		products := make([]productReport, 0, len(prodDoc.Items))
		for _, p := range prodDoc.Items {
			// productState bit 0x1000: real-time scanning on. Bit 0x10:
			// definitions out of date.
			r := productReport{Name: p.DisplayName, Enabled: p.ProductState&0x1000 != 0, UpToDate: p.ProductState&0x10 == 0}
			products = append(products, r)
			if r.Enabled && !isDefenderProduct(r.Name) {
				thirdPartyOn = append(thirdPartyOn, r.Name)
				if r.UpToDate {
					thirdPartyCurrent = append(thirdPartyCurrent, r.Name)
				}
			}
		}
		raw["securityCenterProducts"] = products
	}

	if haveDefender {
		d := defDoc.Items[0]
		mode := ""
		if d.AMRunningMode != nil {
			mode = *d.AMRunningMode
		}
		age := intOr(d.AntivirusSignatureAge, -1)
		raw["defender"] = map[string]any{
			"serviceEnabled":     isTrue(d.AMServiceEnabled),
			"antivirusEnabled":   isTrue(d.AntivirusEnabled),
			"realTimeProtection": isTrue(d.RealTimeProtectionEnabled),
			"tamperProtection":   isTrue(d.IsTamperProtected),
			"signatureAgeDays":   age,
			"runningMode":        mode,
		}
		if isTrue(d.AntivirusEnabled) && isTrue(d.RealTimeProtectionEnabled) {
			status := StatusPass
			var notes []string
			if age > maxSignatureAgeDays {
				status = worst(status, StatusWarning)
				notes = append(notes, fmt.Sprintf("definitions %d days old", age))
			} else if age >= 0 {
				notes = append(notes, fmt.Sprintf("definitions %d days old", age))
			}
			if !isTrue(d.IsTamperProtected) {
				status = worst(status, StatusWarning)
				notes = append(notes, "tamper protection off")
			} else {
				notes = append(notes, "tamper protection on")
			}
			current := "Microsoft Defender Antivirus real-time protection on; " + strings.Join(notes, "; ")
			return Outcome{Status: status, Summary: current, CurrentValue: current, Raw: raw}
		}
	}

	if len(thirdPartyOn) > 0 {
		sort.Strings(thirdPartyOn)
		status := StatusPass
		current := "Third-party antivirus active: " + strings.Join(thirdPartyOn, ", ")
		if len(thirdPartyCurrent) == 0 {
			status = StatusWarning
			current += " (definitions out of date)"
		}
		return Outcome{Status: status, Summary: current, CurrentValue: current, Raw: raw}
	}

	if !haveDefender && !haveProducts {
		if defPerr.accessDenied() || prodPerr.accessDenied() {
			return needsElevation("Anti-malware status")
		}
		return unknown("Anti-malware status could not be read from Microsoft Defender or Windows Security Center", raw)
	}
	current := "No antivirus with real-time protection on"
	if haveDefender {
		current = "Microsoft Defender Antivirus real-time protection off and no third-party antivirus active"
	}
	return Outcome{Status: StatusFail, Summary: current, CurrentValue: current, Raw: raw}
}

// ---- WIN-PATCH-001 / SVR-PATCH-001 ----

type hotfix struct {
	ID          string `json:"id"`
	Description string `json:"description"`
	InstalledOn string `json:"installedOn"`
}

func checkWindowsPatch(ctx context.Context, h probe.Host, maxAgeDays int) Outcome {
	doc, perr, err := runPS[psItems[hotfix]](ctx, h, probe.CmdWinHotfixes)
	if perr != nil || err != nil {
		return probeFailed("Installed Windows updates", perr, err)
	}
	var (
		newest   time.Time
		newestID string
		dated    int
	)
	for _, fix := range doc.Items {
		installed, err := time.Parse("2006-01-02", fix.InstalledOn)
		if err != nil {
			continue
		}
		dated++
		if installed.After(newest) {
			newest, newestID = installed, fix.ID
		}
	}
	raw := map[string]any{"updatesListed": len(doc.Items), "maxAgeDays": maxAgeDays}
	if dated == 0 {
		return unknown("Windows reported no installed update with an install date", raw)
	}

	rebootPending, rebootErr := h.RegKeyExists(probe.RegKeyWURebootRequired)
	today := h.Now().UTC().Truncate(24 * time.Hour)
	age := int(today.Sub(newest).Hours() / 24)
	if age < 0 {
		age = 0
	}
	raw["newestUpdate"] = newestID
	raw["newestInstalledOn"] = newest.Format("2006-01-02")
	raw["ageDays"] = age
	if rebootErr == nil {
		raw["restartPending"] = rebootPending
	}

	current := fmt.Sprintf("Newest update %s installed %s (%s ago)", newestID, newest.Format("2006-01-02"), plural(age, "day", "days"))
	status := StatusPass
	switch {
	case age > maxAgeDays:
		status = StatusFail
		current += fmt.Sprintf("; older than the %d-day limit", maxAgeDays)
	case rebootPending:
		status = StatusWarning
		current += "; restart pending to finish installing updates"
	}
	return Outcome{Status: status, Summary: current, CurrentValue: current, Raw: raw}
}

// ---- WIN-FIREWALL-001 ----

type firewallProfile struct {
	Name    string `json:"name"`
	Enabled int    `json:"enabled"`
	Inbound int    `json:"inbound"`
}

// inboundAllow is the NetSecurity Action value for Allow.
const inboundAllow = 2

func checkWindowsFirewall(ctx context.Context, h probe.Host) Outcome {
	doc, perr, err := runPS[psItems[firewallProfile]](ctx, h, probe.CmdWinFirewall)
	if perr != nil || err != nil {
		return probeFailed("Defender Firewall state", perr, err)
	}
	seen := map[string]firewallProfile{}
	for _, p := range doc.Items {
		seen[strings.ToLower(p.Name)] = p
	}
	type profileReport struct {
		Name    string `json:"name"`
		Enabled bool   `json:"enabled"`
		Inbound string `json:"defaultInbound"`
	}
	var (
		reports  []profileReport
		parts    []string
		statuses []Status
	)
	for _, want := range []string{"Domain", "Private", "Public"} {
		p, ok := seen[strings.ToLower(want)]
		if !ok {
			statuses = append(statuses, StatusUnknown)
			parts = append(parts, want+" not reported")
			continue
		}
		on := p.Enabled == 1
		inbound := "Block"
		if p.Inbound == inboundAllow {
			inbound = "Allow"
		}
		reports = append(reports, profileReport{Name: want, Enabled: on, Inbound: inbound})
		switch {
		case !on:
			statuses = append(statuses, StatusFail)
			parts = append(parts, want+" off")
		case p.Inbound == inboundAllow:
			statuses = append(statuses, StatusWarning)
			parts = append(parts, want+" on (default inbound Allow)")
		default:
			statuses = append(statuses, StatusPass)
			parts = append(parts, want+" on")
		}
	}
	current := strings.Join(parts, "; ")
	return Outcome{
		Status:       worst(statuses...),
		Summary:      "Defender Firewall: " + current,
		CurrentValue: current,
		Raw:          map[string]any{"profiles": reports},
	}
}

// ---- WIN-LOCK-001 ----

func checkInactivityLock(_ context.Context, h probe.Host, _ Options) Outcome {
	gpoSecs, gpoFound, gpoErr := regDWORD(h, probe.RegKeyPoliciesSystem, "InactivityTimeoutSecs")
	mdmMins, mdmFound, mdmErr := regDWORD(h, probe.RegKeyMDMDeviceLock, "MaxInactivityTimeDeviceLock")
	if gpoErr != nil && mdmErr != nil {
		return probeFailed("Inactivity lock policy", nil, gpoErr)
	}

	raw := map[string]any{}
	effective := uint32(0)
	source := ""
	// A value of 0 means "no limit" in both policies, so it is not a setting.
	if gpoFound {
		raw["machineInactivityLimitSeconds"] = gpoSecs
		if gpoSecs > 0 {
			effective, source = gpoSecs, "Group Policy machine inactivity limit"
		}
	}
	if mdmFound {
		raw["mdmMaxInactivityMinutes"] = mdmMins
		if secs := mdmMins * 60; mdmMins > 0 && (effective == 0 || secs < effective) {
			effective, source = secs, "Intune device lock policy"
		}
	}
	if effective == 0 {
		current := "No machine-level inactivity lock configured"
		return Outcome{
			Status:       StatusFail,
			Summary:      current + " (a per-user screen saver policy, if any, is not visible to the agent)",
			CurrentValue: current,
			Raw:          raw,
		}
	}
	raw["effectiveSeconds"] = effective
	current := fmt.Sprintf("Locks after %d seconds of inactivity (%s)", effective, source)
	status := StatusPass
	if effective > maxLockSeconds {
		status = StatusFail
	}
	return Outcome{Status: status, Summary: current, CurrentValue: current, Raw: raw}
}

// ---- SVR-HARDEN-001 ----

type smbServerConfig struct {
	EnableSMB1     *bool `json:"enableSMB1"`
	RequireSigning *bool `json:"requireSigning"`
}

// smbState is what the SMB server accepts: SMBv1, and unsigned sessions.
type smbState struct {
	smb1, signing           Status
	smb1Label, signingLabel string
	// needsElevation is set when the SMB server configuration was refused
	// for lack of privilege.
	needsElevation bool
}

// smbServerState reads the SMB server configuration. Where the configuration
// is not readable it falls back to the explicit registry values; their
// absence means the operating-system default applies, which the registry
// cannot tell us.
func smbServerState(ctx context.Context, h probe.Host) smbState {
	doc, perr, err := runPS[smbServerConfig](ctx, h, probe.CmdWinSMBServer)
	if perr != nil || err != nil {
		doc = smbServerConfig{}
	}
	// setting returns the configured value, or the explicit registry value
	// when the configuration did not supply one.
	setting := func(configured *bool, registryName string) (on, known bool) {
		if configured != nil {
			return *configured, true
		}
		value, found, regErr := regDWORD(h, probe.RegKeyLanmanServer, registryName)
		return value != 0, regErr == nil && found
	}

	state := smbState{
		smb1: StatusUnknown, smb1Label: "SMBv1 state not determined",
		signing: StatusUnknown, signingLabel: "SMB signing state not determined",
		needsElevation: perr.accessDenied(),
	}
	if on, known := setting(doc.EnableSMB1, "SMB1"); known {
		state.smb1, state.smb1Label = StatusPass, "SMBv1 disabled"
		if on {
			state.smb1, state.smb1Label = StatusFail, "SMBv1 enabled"
		}
	}
	// The control asks for signing on domain controllers and file servers.
	// The agent does not know a server's role, so signing that is not
	// required is a warning rather than a failure.
	if on, known := setting(doc.RequireSigning, "RequireSecuritySignature"); known {
		state.signing, state.signingLabel = StatusWarning, "SMB signing not required"
		if on {
			state.signing, state.signingLabel = StatusPass, "SMB signing required"
		}
	}
	return state
}

// tlsServerState reports whether a legacy TLS version is disabled for the
// Schannel server role. Every released Windows version enables TLS 1.0 and 1.1
// by default, so only an explicit Enabled=0 counts as disabled.
func tlsServerState(h probe.Host, protocol string) (status Status, label string) {
	key := probe.RegKeySchannelProtocols + `\` + protocol + `\Server`
	value, found, err := regDWORD(h, key, "Enabled")
	switch {
	case err != nil:
		return StatusUnknown, protocol + " state not determined"
	case found && value == 0:
		return StatusPass, protocol + " disabled"
	case found:
		return StatusFail, protocol + " enabled"
	default:
		return StatusFail, protocol + " not disabled (operating-system default)"
	}
}

func checkServerHardening(ctx context.Context, h probe.Host, _ Options) Outcome {
	smb := smbServerState(ctx, h)
	tls10Status, tls10Label := tlsServerState(h, "TLS 1.0")
	tls11Status, tls11Label := tlsServerState(h, "TLS 1.1")
	fw := checkWindowsFirewall(ctx, h)
	fwLabel := "Firewall: " + fw.CurrentValue
	raw := map[string]any{}
	rdp := remoteDesktopState(ctx, h, raw)

	status := worst(smb.smb1, smb.signing, tls10Status, tls11Status, fw.Status, rdp.status)
	current := strings.Join([]string{smb.smb1Label, smb.signingLabel, tls10Label, tls11Label, fwLabel, rdp.label}, "; ")
	raw["smb1"] = string(smb.smb1)
	raw["smbSigning"] = string(smb.signing)
	raw["tls10"] = string(tls10Status)
	raw["tls11"] = string(tls11Status)
	raw["firewall"] = string(fw.Status)
	raw["remoteDesktop"] = string(rdp.status)
	if profiles, ok := fw.Raw["profiles"]; ok {
		raw["firewallProfiles"] = profiles
	}
	return Outcome{
		Status:         status,
		Summary:        current,
		CurrentValue:   current,
		Raw:            raw,
		NeedsElevation: status == StatusUnknown && (smb.needsElevation || fw.NeedsElevation || rdp.needsElevation),
	}
}

// ---- SVR-LOGGING-001 ----

type serviceStatus struct {
	Status string `json:"status"`
}

func checkServerLogging(ctx context.Context, h probe.Host, _ Options) Outcome {
	raw := map[string]any{}

	logStatus, logLabel := StatusPass, "Event Log service running"
	svc, perr, err := runPS[serviceStatus](ctx, h, probe.CmdWinEventLog)
	switch {
	case perr != nil || err != nil:
		logStatus, logLabel = StatusUnknown, "Event Log service state not determined"
	case !strings.EqualFold(svc.Status, "Running"):
		logStatus, logLabel = StatusFail, "Event Log service not running ("+svc.Status+")"
	}
	raw["eventLogService"] = svc.Status

	sblStatus, sblLabel := StatusFail, "PowerShell script block logging not enabled"
	value, found, regErr := regDWORD(h, probe.RegKeyScriptBlockLogging, "EnableScriptBlockLogging")
	switch {
	case regErr != nil:
		sblStatus, sblLabel = StatusUnknown, "PowerShell script block logging state not determined"
	case found && value == 1:
		sblStatus, sblLabel = StatusPass, "PowerShell script block logging enabled"
	}
	raw["scriptBlockLogging"] = found && value == 1

	// Evidence only: the size the Security log may grow to before it wraps.
	if kb, ok, err := regDWORD(h, probe.RegKeySecurityLogPolicy, "MaxSize"); err == nil && ok {
		raw["securityLogMaxSizeKB"] = kb
		raw["securityLogMaxSizeSource"] = "policy"
	} else if bytes, ok, err := regDWORD(h, probe.RegKeySecurityLog, "MaxSize"); err == nil && ok {
		raw["securityLogMaxSizeKB"] = bytes / 1024
		raw["securityLogMaxSizeSource"] = "local"
	}

	current := logLabel + "; " + sblLabel
	return Outcome{Status: worst(logStatus, sblStatus), Summary: current, CurrentValue: current, Raw: raw}
}
