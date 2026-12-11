package checks

import (
	"context"
	"sort"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe"
)

// ---- WIN-DNS-001 ----

// Values of the Defender EnableNetworkProtection preference.
const (
	networkProtectionBlock = 1
	networkProtectionAudit = 2
)

// networkProtection is the part of the Defender preferences and status that
// says whether Network Protection can block. A property Defender does not
// report decodes as nil.
type networkProtection struct {
	Mode               *int    `json:"networkProtection"`
	RunningMode        *string `json:"runningMode"`
	RealTimeProtection *bool   `json:"realTimeProtection"`
}

type serviceState struct {
	Name   string `json:"name"`
	Status string `json:"status"`
}

// dnsFilterProducts names the product behind each service the probe asks
// about, keyed by lower-case service name. A product is recognised by its
// service and nothing else, so a client not listed here is not seen.
var dnsFilterProducts = map[string]string{
	"dnsfilter agent":   "DNSFilter",
	"umbrella_rc":       "Cisco Umbrella",
	"csc_umbrellaagent": "Cisco Umbrella",
	"acumbrellaagent":   "Cisco Umbrella",
	"cloudflarewarp":    "Cloudflare WARP",
}

type webComponent struct {
	status Status
	label  string
	// needsElevation is set when a source was refused for lack of privilege.
	needsElevation bool
}

// parseDNSFilterClients sorts the reported services into products that are
// running and products that are installed but stopped.
func parseDNSFilterClients(services []serviceState) (running, stopped []string) {
	seenRunning, seenStopped := map[string]bool{}, map[string]bool{}
	for _, svc := range services {
		product, ok := dnsFilterProducts[strings.ToLower(strings.TrimSpace(svc.Name))]
		if !ok {
			continue
		}
		if strings.EqualFold(svc.Status, "Running") {
			seenRunning[product] = true
		} else {
			seenStopped[product] = true
		}
	}
	for product := range seenRunning {
		running = append(running, product)
	}
	for product := range seenStopped {
		if !seenRunning[product] {
			stopped = append(stopped, product)
		}
	}
	sort.Strings(running)
	sort.Strings(stopped)
	return running, stopped
}

// dnsFilteringState grades the DNS filtering half of the control: Network
// Protection in block mode with Defender Antivirus active, or a recognised
// DNS filtering client running.
func dnsFilteringState(ctx context.Context, h probe.Host, raw map[string]any) webComponent {
	np, npErr, err := runPS[networkProtection](ctx, h, probe.CmdWinNetworkProtection)
	npRead := npErr == nil && err == nil && np.Mode != nil
	// No Defender WMI provider means no Defender, so no Network Protection.
	npKnown := npRead || npErr.notPresent()
	mode := 0
	defenderActive := false
	if npRead {
		mode = *np.Mode
		// Network Protection does nothing while Defender Antivirus is
		// passive beside another product, or with real-time protection off.
		defenderActive = isTrue(np.RealTimeProtection) && !strings.Contains(strings.ToLower(stringOr(np.RunningMode, "")), "passive")
		raw["networkProtection"] = map[string]any{"mode": mode, "defenderAntivirusActive": defenderActive}
	}

	clients, clientsErr, err := runPS[psItems[serviceState]](ctx, h, probe.CmdWinDNSFilterClients)
	clientsKnown := clientsErr == nil && err == nil
	var running, stopped []string
	if clientsKnown {
		running, stopped = parseDNSFilterClients(clients.Items)
		raw["dnsFilterClientsRunning"] = append([]string{}, running...)
		raw["dnsFilterClientsStopped"] = append([]string{}, stopped...)
	}

	switch {
	case mode == networkProtectionBlock && defenderActive:
		label := "Microsoft Defender Network Protection on (block mode)"
		if len(running) > 0 {
			label += "; DNS filtering client running: " + strings.Join(running, ", ")
		}
		return webComponent{status: StatusPass, label: label}
	case len(running) > 0:
		return webComponent{status: StatusPass, label: "DNS filtering client running: " + strings.Join(running, ", ")}
	case !npKnown || !clientsKnown:
		// The source that was not read could be the one doing the filtering.
		return webComponent{
			status:         StatusUnknown,
			label:          "DNS filtering state not determined",
			needsElevation: npErr.accessDenied() || clientsErr.accessDenied(),
		}
	case mode == networkProtectionAudit && defenderActive:
		return webComponent{status: StatusWarning, label: "Microsoft Defender Network Protection in audit mode: it logs but does not block; no DNS filtering client running"}
	}

	label := "No DNS filtering found: Microsoft Defender Network Protection off"
	if mode == networkProtectionBlock || mode == networkProtectionAudit {
		label = "No DNS filtering found: Microsoft Defender Network Protection is configured but Defender Antivirus is not the active antivirus"
	}
	label += " and no DNSFilter, Cisco Umbrella or Cloudflare WARP client running"
	if len(stopped) > 0 {
		label += " (" + strings.Join(stopped, ", ") + " installed but stopped)"
	}
	return webComponent{status: StatusFail, label: label}
}

// Policy states of one SmartScreen or Safe Browsing setting.
const (
	policyEnforced = "enforced"
	policyOff      = "off"
	policyNotSet   = "not set"
)

// policyState maps a policy value to a state. on reports whether a value
// that is present turns the protection on.
func policyState(found bool, on bool) string {
	switch {
	case !found:
		return policyNotSet
	case on:
		return policyEnforced
	default:
		return policyOff
	}
}

// smartScreenState grades the browser protection half of the control from
// machine policy: SmartScreen for Windows (Group Policy or Intune), SmartScreen
// for Microsoft Edge and Safe Browsing for Google Chrome. Without a policy
// these protections are on by default and a user can turn them off, which is
// why "not set" is a warning and not a pass.
func smartScreenState(h probe.Host, raw map[string]any) webComponent {
	var (
		reads, failed int
		firstErr      error
	)
	read := func(key, name string) (uint32, bool) {
		reads++
		value, found, err := regDWORD(h, key, name)
		if err != nil {
			failed++
			if firstErr == nil {
				firstErr = err
			}
			return 0, false
		}
		return value, found
	}

	gpo, gpoFound := read(probe.RegKeyWindowsSystemPolicy, "EnableSmartScreen")
	mdm, mdmFound := read(probe.RegKeyMDMSmartScreen, "EnableSmartScreenInShell")
	edge, edgeFound := read(probe.RegKeyEdgePolicy, "SmartScreenEnabled")
	chrome, chromeFound := read(probe.RegKeyChromePolicy, "SafeBrowsingProtectionLevel")

	// Group Policy and Intune can both set SmartScreen for Windows. Either
	// one turning it off counts as off.
	windows := policyNotSet
	switch {
	case (gpoFound && gpo == 0) || (mdmFound && mdm == 0):
		windows = policyOff
	case gpoFound || mdmFound:
		windows = policyEnforced
	}
	edgeState := policyState(edgeFound, edge != 0)
	chromeState := policyState(chromeFound, chrome != 0)
	if failed < reads {
		raw["smartScreenPolicy"] = map[string]any{"windows": windows, "microsoftEdge": edgeState, "googleChrome": chromeState}
	}

	var off []string
	for _, item := range []struct{ state, name string }{
		{windows, "Windows"}, {edgeState, "Microsoft Edge"}, {chromeState, "Google Chrome"},
	} {
		if item.state == policyOff {
			off = append(off, item.name)
		}
	}
	switch {
	case len(off) > 0:
		return webComponent{status: StatusFail, label: "SmartScreen or Safe Browsing turned off by policy for " + strings.Join(off, ", ")}
	case failed > 0:
		return webComponent{
			status:         StatusUnknown,
			label:          "SmartScreen policy not determined",
			needsElevation: probeFailed("SmartScreen policy", nil, firstErr).NeedsElevation,
		}
	case windows == policyEnforced && (edgeState == policyEnforced || chromeState == policyEnforced):
		browser := "Microsoft Edge"
		if edgeState != policyEnforced {
			browser = "Google Chrome"
		} else if chromeState == policyEnforced {
			browser = "Microsoft Edge and Google Chrome"
		}
		return webComponent{status: StatusPass, label: "SmartScreen enforced by policy for Windows and " + browser}
	}

	var missing []string
	if windows != policyEnforced {
		missing = append(missing, "Windows")
	}
	if edgeState != policyEnforced && chromeState != policyEnforced {
		missing = append(missing, "a browser")
	}
	return webComponent{
		status: StatusWarning,
		label:  "SmartScreen not enforced by policy for " + strings.Join(missing, " or ") + " (on by default, but a user can turn it off)",
	}
}

func checkWebProtection(ctx context.Context, h probe.Host, _ Options) Outcome {
	raw := map[string]any{}
	dns := dnsFilteringState(ctx, h, raw)
	smartScreen := smartScreenState(h, raw)
	status := worst(dns.status, smartScreen.status)
	current := dns.label + "; " + smartScreen.label
	return Outcome{
		Status:         status,
		Summary:        current,
		CurrentValue:   current,
		Raw:            raw,
		NeedsElevation: status == StatusUnknown && (dns.needsElevation || smartScreen.needsElevation),
	}
}
