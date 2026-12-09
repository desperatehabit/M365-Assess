package app

import (
	"net"
	"sort"
	"strings"
)

// virtualInterfacePrefixes are interface names that belong to tunnels,
// containers and virtual switches. Their addresses do not identify the
// machine, so they are passed over when a physical interface exists.
var virtualInterfacePrefixes = []string{
	"lo", "docker", "veth", "br-", "virbr", "vethernet", "tun", "tap", "wg", "tailscale", "zt", "vmnet", "vboxnet", "loopback",
}

func isVirtualInterface(name string) bool {
	n := strings.ToLower(name)
	for _, prefix := range virtualInterfacePrefixes {
		if strings.HasPrefix(n, prefix) {
			return true
		}
	}
	return false
}

type candidate struct {
	index   int
	virtual bool
	ip      string
	mac     string
}

// primaryNetwork picks the machine's primary IPv4 address and the hardware
// address of its interface from the local interface table. It sends nothing:
// the choice does not depend on reaching the portal, so it is the same in a
// dry run and stays stable between check-ins.
func primaryNetwork() (ip, mac string) {
	interfaces, err := net.Interfaces()
	if err != nil {
		return "", ""
	}
	var candidates []candidate
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 || len(iface.HardwareAddr) == 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok {
				continue
			}
			v4 := ipNet.IP.To4()
			if v4 == nil || !v4.IsGlobalUnicast() || v4.IsLinkLocalUnicast() {
				continue
			}
			candidates = append(candidates, candidate{
				index:   iface.Index,
				virtual: isVirtualInterface(iface.Name),
				ip:      v4.String(),
				mac:     strings.ToUpper(iface.HardwareAddr.String()),
			})
			break
		}
	}
	if len(candidates) == 0 {
		return "", ""
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].virtual != candidates[j].virtual {
			return !candidates[i].virtual
		}
		return candidates[i].index < candidates[j].index
	})
	return candidates[0].ip, candidates[0].mac
}
