package checks

import (
	"context"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// ---- WIN-USB-001 ----

const (
	// autoRunRemovable is the NoDriveTypeAutoRun bit for removable drives.
	autoRunRemovable = 0x04
	// serviceDisabled is the Start value of a disabled driver or service.
	serviceDisabled = 4
)

// deviceControlStatus is the part of MSFT_MpComputerStatus that describes
// Microsoft Defender Device Control. Older Defender platforms omit both
// properties, which then decode as nil.
type deviceControlStatus struct {
	State   *string `json:"DeviceControlState"`
	Default *string `json:"DeviceControlDefaultEnforcement"`
}

func stringOr(p *string, fallback string) string {
	if p == nil {
		return fallback
	}
	return *p
}

func checkRemovableStorage(ctx context.Context, h probe.Host, _ Options) Outcome {
	raw := map[string]any{}
	var (
		restrictions []string
		reads        int
		failed       int
		firstErr     error
	)
	// policy reads one machine-policy value and records it as evidence. An
	// absent value is an answer (the policy is not set); a read error is not.
	policy := func(key, name, evidence string) (uint32, bool) {
		reads++
		v, found, err := regDWORD(h, key, name)
		if err != nil {
			failed++
			if firstErr == nil {
				firstErr = err
			}
			return 0, false
		}
		if found {
			raw[evidence] = v
		}
		return v, found
	}
	restrict := func(key, name, evidence string, want uint32, label string) {
		if v, found := policy(key, name, evidence); found && v == want {
			restrictions = append(restrictions, label)
		}
	}

	restrict(probe.RegKeyRemovableStorage, "Deny_All", "allRemovableStorageDenyAll", 1, "all removable storage access denied by policy")
	restrict(probe.RegKeyRemovableDisks, "Deny_Write", "removableDisksDenyWrite", 1, "write access to removable disks denied by policy")
	policy(probe.RegKeyRemovableDisks, "Deny_Read", "removableDisksDenyRead")
	restrict(probe.RegKeyMDMStorage, "RemovableDiskDenyWriteAccess", "mdmRemovableDiskDenyWriteAccess", 1, "write access to removable disks denied by Intune policy")
	restrict(probe.RegKeyBitLockerPolicy, "RDVDenyWriteAccess", "bitLockerToGoRequiredForWrite", 1, "write access limited to BitLocker-protected removable drives")
	restrict(probe.RegKeyDeviceInstallRestrict, "DenyRemovableDevices", "denyRemovableDeviceInstallation", 1, "installation of removable devices prevented by policy")
	restrict(probe.RegKeyUSBStorService, "Start", "usbStorageDriverStart", serviceDisabled, "USB mass storage driver disabled")

	autoRun, autoRunFound := policy(probe.RegKeyExplorerPolicies, "NoDriveTypeAutoRun", "noDriveTypeAutoRun")
	policy(probe.RegKeyExplorerPolicies, "NoAutorun", "noAutorun")
	autoPlayOff := autoRunFound && autoRun&autoRunRemovable != 0
	raw["autoPlayOffForRemovableDrives"] = autoPlayOff

	if failed == reads {
		return probeFailed("Removable storage policy", nil, firstErr)
	}

	// Defender Device Control is configured by rules the agent does not read.
	// Only a default of deny says, on its own, that storage is restricted.
	deviceControlOn, deviceControlKnown := false, false
	doc, perr, err := runPS[psItems[deviceControlStatus]](ctx, h, probe.CmdWinDeviceControl)
	switch {
	case perr.notPresent():
		// No Defender WMI provider: Defender, and so Device Control, is absent.
		deviceControlKnown = true
	case perr == nil && err == nil:
		deviceControlKnown = true
		if len(doc.Items) > 0 {
			state := stringOr(doc.Items[0].State, "")
			enforcement := stringOr(doc.Items[0].Default, "")
			raw["defenderDeviceControl"] = map[string]any{"state": state, "defaultEnforcement": enforcement}
			if strings.EqualFold(state, "Enabled") {
				deviceControlOn = true
				if strings.Contains(strings.ToLower(enforcement), "deny") {
					restrictions = append(restrictions, "Microsoft Defender Device Control enabled with default deny")
				}
			}
		}
	}

	autoPlay := "AutoPlay not turned off for removable drives"
	if autoPlayOff {
		autoPlay = "AutoPlay off for removable drives"
	}
	var (
		status  Status
		current string
	)
	switch {
	case len(restrictions) > 0:
		status = StatusPass
		if !autoPlayOff {
			status = StatusWarning
		}
		current = "Removable storage restricted: " + strings.Join(restrictions, "; ") + "; " + autoPlay
	case deviceControlOn:
		status = StatusReview
		current = "Microsoft Defender Device Control is enabled; its rules decide what removable storage is blocked and are not read; " + autoPlay
	case failed > 0 || !deviceControlKnown:
		return unknown("No removable storage restriction was found, but not every policy source could be read", raw)
	default:
		status = StatusFail
		current = "No removable storage restriction in machine policy; " + autoPlay
	}
	return Outcome{Status: status, Summary: current, CurrentValue: current, Raw: raw}
}
