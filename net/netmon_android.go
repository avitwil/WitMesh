//go:build android

package main

import (
	"errors"
	"net"

	"tailscale.com/net/netmon"
)

// Android 11+ refuses apps the NETLINK_ROUTE socket Go's net.Interfaces needs (golang/go#40569), and without an
// interface list tsnet's monitor reports "no network" and never connects. netmon.RegisterInterfaceGetter is
// Tailscale's hook for exactly this: the list comes from the app (network.go). The default route cannot be read
// either (/proc/net/route is closed), hence UpdateLastKnownDefaultRouteInterface / UpdateLastKnownDefaultGateway.
func init() {
	netmon.RegisterInterfaceGetter(func() ([]netmon.Interface, error) {
		list, ok := snapshot()
		if !ok {
			return nil, errors.New("witmesh: the app has not reported the network interfaces yet")
		}
		out := make([]netmon.Interface, len(list))
		for i := range list {
			addrs := list[i].addrs
			if addrs == nil {
				addrs = []net.Addr{} // non-nil: netmon must not fall back to net.Interface.Addrs (netlink again)
			}
			out[i] = netmon.Interface{Interface: &list[i].Interface, AltAddrs: addrs}
		}
		return out, nil
	})
}

func applyDefaultRoute(ifName, gateway string) {
	netmon.UpdateLastKnownDefaultRouteInterface(ifName)
	netmon.UpdateLastKnownDefaultGateway(gateway)
}
