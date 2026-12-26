package main

// What the Android app knows about the device's network, handed to this component as a file (see android/): the list
// of interfaces, the interface of the default network and its gateway. On every other system tsnet reads these itself
// and this file is not used. The shape and the idea are WitBox's (net/mobile).
import (
	"encoding/json"
	"net"
	"net/netip"
	"os"
	"sync"
	"time"

	"tailscale.com/tsnet"
)

type network struct {
	Ifaces []struct {
		Name      string   `json:"name"`
		Index     int      `json:"index"`
		MTU       int      `json:"mtu"`
		Up        bool     `json:"up"`
		Broadcast bool     `json:"broadcast"`
		Loopback  bool     `json:"loopback"`
		P2P       bool     `json:"p2p"`
		Multicast bool     `json:"multicast"`
		Addrs     []string `json:"addrs"` // "192.168.1.7/24", "fe80::1/64"
	} `json:"ifaces"`
	Default string `json:"default"` // name of the interface of the default network, "" = offline
	Gateway string `json:"gateway"` // its IPv4 gateway, "" when unknown
}

type iface struct {
	net.Interface
	addrs []net.Addr
}

var (
	netMu    sync.Mutex
	netSnap  []iface
	netKnown bool
)

func snapshot() ([]iface, bool) {
	netMu.Lock()
	defer netMu.Unlock()
	return netSnap, netKnown
}

func loadNetwork(file string) bool {
	b, err := os.ReadFile(file)
	if err != nil {
		return false
	}
	var n network
	if json.Unmarshal(b, &n) != nil {
		return false
	}
	var list []iface
	for _, i := range n.Ifaces {
		it := iface{Interface: net.Interface{Index: i.Index, MTU: i.MTU, Name: i.Name}}
		for on, f := range map[net.Flags]bool{net.FlagUp: i.Up, net.FlagRunning: i.Up, net.FlagBroadcast: i.Broadcast, net.FlagLoopback: i.Loopback, net.FlagPointToPoint: i.P2P, net.FlagMulticast: i.Multicast} {
			if f {
				it.Flags |= on
			}
		}
		for _, a := range i.Addrs {
			if p, err := netip.ParsePrefix(a); err == nil {
				it.addrs = append(it.addrs, &net.IPNet{IP: p.Addr().AsSlice(), Mask: net.CIDRMask(p.Bits(), p.Addr().BitLen())})
			}
		}
		list = append(list, it)
	}
	netMu.Lock()
	netSnap, netKnown = list, true
	netMu.Unlock()
	applyDefaultRoute(n.Default, n.Gateway)
	return true
}

// watchNetwork reads the file once before the node starts (ts == nil) and then again whenever the app rewrites it,
// waking the node's network monitor each time: Android gives an app no other way to notice a change of network.
func watchNetwork(file string, ts func() *tsnet.Server) {
	if file == "" {
		return
	}
	var last time.Time
	stamp := func() time.Time {
		if st, err := os.Stat(file); err == nil {
			return st.ModTime()
		}
		return time.Time{}
	}
	last = stamp()
	loadNetwork(file)
	go func() {
		for range time.Tick(2 * time.Second) {
			if t := stamp(); !t.Equal(last) {
				last = t
				if loadNetwork(file) {
					if s := ts(); s != nil {
						if m, ok := s.Sys().NetMon.GetOK(); ok {
							m.InjectEvent()
						}
					}
				}
			}
		}
	}()
}
