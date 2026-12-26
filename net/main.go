// witmesh-net — Tailscale built into WitMesh.
//
// One small static binary beside the agent. It embeds Tailscale's tsnet (a complete node in userspace: no system
// Tailscale, no administrator rights, no network device), and is the agent's only way to or from other devices:
//
//	other device ──tailnet (WireGuard)──> :PORT here ──loopback──> the agent's mesh door
//	the agent ──loopback──> control API here ──tailnet──> :PORT on the other device
//
// It lets a request in only from a device of THE SAME Tailscale user as this node (never a tagged or shared node),
// and tells the agent which node it was; a caller cannot choose those headers. Nothing listens on the computer's real
// network interfaces. Built on the approach of WitBox's witbox-net.
package main

import (
	"crypto/tls"
	"context"
	"crypto/subtle"
	"encoding/json"
	"flag"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/envknob"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tsnet"
)

const prefix = "witmesh"

type self struct {
	Name  string   `json:"name"`
	DNS   string   `json:"dns"`
	IPs   []string `json:"ips"`
	Login string   `json:"login"`
	Node  string   `json:"node"`
}
type status struct {
	State   string `json:"state"` // starting | needs-login | running
	AuthURL string `json:"authUrl,omitempty"`
	Backend string `json:"backend"`
	Self    *self  `json:"self,omitempty"`
}
type peer struct {
	Node   string `json:"node"`
	Name   string `json:"name"`
	Addr   string `json:"addr"`
	OS     string `json:"os"`
	Online bool   `json:"online"`
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func stripOurs(h http.Header) {
	for k := range h {
		if strings.HasPrefix(strings.ToLower(k), "x-wm-") {
			h.Del(k)
		}
	}
}

func first4(ips []netip.Addr) string {
	for _, ip := range ips {
		if ip.Is4() {
			return ip.String()
		}
	}
	if len(ips) > 0 {
		return ips[0].String()
	}
	return ""
}

// sameOwner: a peer that belongs to this node's own user, and is not a tagged node.
func sameOwner(st *ipnstate.Status, p *ipnstate.PeerStatus) bool {
	return st.Self != nil && p.UserID == st.Self.UserID && (p.Tags == nil || p.Tags.Len() == 0) && (st.Self.Tags == nil || st.Self.Tags.Len() == 0)
}

func main() {
	dir := flag.String("dir", "", "state directory (node keys; mode 700)")
	hostname := flag.String("hostname", prefix, "name of this node on the tailnet")
	ctl := flag.String("ctl", "", "loopback address of the control API, e.g. 127.0.0.1:7719")
	backend := flag.String("backend", "", "the agent's mesh door, e.g. http://127.0.0.1:7718")
	port := flag.String("port", "8765", "port on the tailnet")
	controlURL := flag.String("control-url", os.Getenv("WITMESH_NET_CONTROL_URL"), "alternative control server (Headscale, tests)")
	netFile := flag.String("network-file", "", "Android: a file in which the app keeps the device's network interfaces")
	flag.Parse()
	secret := os.Getenv("WITMESH_NET_SECRET")
	if *dir == "" || *ctl == "" || *backend == "" || len(secret) < 16 {
		log.Fatal("witmesh-net: --dir, --ctl, --backend and WITMESH_NET_SECRET are required")
	}
	if h, _, err := net.SplitHostPort(*ctl); err != nil || !net.ParseIP(h).IsLoopback() {
		log.Fatal("witmesh-net: --ctl must be a loopback address")
	}
	back, err := url.Parse(*backend)
	if err != nil || !net.ParseIP(back.Hostname()).IsLoopback() {
		log.Fatal("witmesh-net: --backend must be a loopback address")
	}
	envknob.SetNoLogsNoSupport() // never upload node logs

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()
	go func() { io.Copy(io.Discard, os.Stdin); stop() }() // the agent holds our stdin: when the agent is gone, so are we

	if err := os.MkdirAll(*dir, 0o700); err != nil {
		log.Fatal(err)
	}
	os.Chmod(*dir, 0o700)
	var node *tsnet.Server
	watchNetwork(*netFile, func() *tsnet.Server { return node })
	ts := &tsnet.Server{Dir: filepath.Clean(*dir), Hostname: *hostname, ControlURL: *controlURL, AuthKey: os.Getenv("WITMESH_NET_AUTHKEY"), UserLogf: log.Printf, Logf: func(string, ...any) {}}
	if err := ts.Start(); err != nil {
		log.Fatal(err)
	}
	defer ts.Close()
	node = ts
	lc, err := ts.LocalClient()
	if err != nil {
		log.Fatal(err)
	}

	// ---- the way in, from the tailnet
	ln, err := ts.Listen("tcp", ":"+*port)
	if err != nil {
		log.Fatal(err)
	}
	in := &http.Server{Handler: inbound(lc, back, secret), ReadHeaderTimeout: 30 * time.Second, IdleTimeout: 2 * time.Minute}
	go in.Serve(ln)

	// ---- the agent's control API, on loopback
	cl, err := net.Listen("tcp", *ctl)
	if err != nil {
		log.Fatal(err)
	}
	out := &http.Server{Handler: control(ts, lc, secret, *port), ReadHeaderTimeout: 30 * time.Second}
	go out.Serve(cl)

	<-ctx.Done()
	sh, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	in.Shutdown(sh)
	out.Shutdown(sh)
}

func inbound(lc *local.Client, back *url.URL, secret string) http.Handler {
	rp := &httputil.ReverseProxy{Rewrite: func(r *httputil.ProxyRequest) { r.SetURL(back); r.Out.Host = back.Host }, FlushInterval: -1}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		who, err := lc.WhoIs(r.Context(), r.RemoteAddr)
		if err != nil || who == nil || who.Node == nil || who.UserProfile == nil {
			http.Error(w, "unknown caller", http.StatusForbidden)
			return
		}
		st, err := lc.StatusWithoutPeers(r.Context())
		if err != nil || st.Self == nil || who.Node.IsTagged() || who.UserProfile.ID != st.Self.UserID || (st.Self.Tags != nil && st.Self.Tags.Len() > 0) {
			http.Error(w, "not a device of this account", http.StatusForbidden)
			return
		}
		host, _, _ := net.SplitHostPort(r.RemoteAddr)
		stripOurs(r.Header)
		r.Header.Set("X-Wm-Secret", secret)
		r.Header.Set("X-Wm-Peer-Node", string(who.Node.StableID))
		r.Header.Set("X-Wm-Peer-Name", strings.TrimSuffix(who.Node.Name, "."))
		r.Header.Set("X-Wm-Peer-Addr", host)
		r.Header.Set("X-Wm-Peer-Login", who.UserProfile.LoginName)
		rp.ServeHTTP(w, r)
	})
}

func control(ts *tsnet.Server, lc *local.Client, secret, port string) http.Handler {
	tr := &http.Transport{DialContext: ts.Dial, ResponseHeaderTimeout: 60 * time.Second, IdleConnTimeout: time.Minute}
	mux := http.NewServeMux()
	mux.HandleFunc("/status", func(w http.ResponseWriter, r *http.Request) {
		st, err := lc.StatusWithoutPeers(r.Context())
		if err != nil {
			writeJSON(w, 200, status{State: "starting"})
			return
		}
		s := status{State: "starting", Backend: st.BackendState, AuthURL: st.AuthURL}
		switch st.BackendState {
		case "Running":
			s.State = "running"
		case "NeedsLogin":
			s.State = "needs-login"
		}
		if st.Self != nil && st.BackendState == "Running" {
			sf := &self{Name: st.Self.HostName, DNS: strings.TrimSuffix(st.Self.DNSName, "."), Node: string(st.Self.ID)}
			for _, ip := range st.Self.TailscaleIPs {
				sf.IPs = append(sf.IPs, ip.String())
			}
			if u, ok := st.User[st.Self.UserID]; ok {
				sf.Login = u.LoginName
			}
			s.Self = sf
		}
		writeJSON(w, 200, s)
	})
	mux.HandleFunc("/peers", func(w http.ResponseWriter, r *http.Request) {
		out := []peer{}
		st, err := lc.Status(r.Context())
		if err == nil {
			for _, p := range st.Peer {
				if sameOwner(st, p) && strings.HasPrefix(strings.ToLower(p.HostName), prefix) {
					out = append(out, peer{Node: string(p.ID), Name: p.HostName, Addr: first4(p.TailscaleIPs), OS: p.OS, Online: p.Online})
				}
			}
		}
		writeJSON(w, 200, out)
	})
	mux.HandleFunc("/logout", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "POST", http.StatusMethodNotAllowed)
			return
		}
		if err := lc.Logout(r.Context()); err != nil {
			writeJSON(w, 500, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
	})
	// /dial/<tailnet address>/<path> — a request to another device of the same owner, and to nowhere else
	mux.HandleFunc("/dial/", func(w http.ResponseWriter, r *http.Request) {
		rest := strings.TrimPrefix(r.URL.Path, "/dial/")
		addr, path, _ := strings.Cut(rest, "/")
		ip, err := netip.ParseAddr(addr)
		if err != nil {
			http.Error(w, "bad address", http.StatusBadRequest)
			return
		}
		st, err := lc.Status(r.Context())
		ok := false
		if err == nil {
			for _, p := range st.Peer {
				if !sameOwner(st, p) {
					continue
				}
				for _, pip := range p.TailscaleIPs {
					if pip == ip {
						ok = true
					}
				}
			}
		}
		if !ok {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "not a device of this account"})
			return
		}
		target := &url.URL{Scheme: "http", Host: net.JoinHostPort(ip.String(), port)}
		rp := &httputil.ReverseProxy{Transport: tr, FlushInterval: -1,
			Rewrite: func(pr *httputil.ProxyRequest) {
				pr.SetURL(target)
				pr.Out.URL.Path, pr.Out.URL.RawPath = "/"+path, ""
				pr.Out.URL.RawQuery = r.URL.RawQuery
				pr.Out.Host = target.Host
				stripOurs(pr.Out.Header)
			},
			ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
				writeJSON(w, http.StatusBadGateway, map[string]string{"error": "the other device did not answer"})
			}}
		rp.ServeHTTP(w, r)
	})
	// /serve/<http|https>/<host[:port]>/<path> — a request to a server of the same owner on the tailnet (the user's WitBox
	// server, by the name or the address it has there), and to nowhere else. The name is not looked up anywhere: it must
	// be the tailnet name or address of one of the owner's own nodes, and the connection goes to that node's address.
	mux.HandleFunc("/serve/", func(w http.ResponseWriter, r *http.Request) {
		parts := strings.SplitN(strings.TrimPrefix(r.URL.Path, "/serve/"), "/", 3)
		if len(parts) < 2 || (parts[0] != "http" && parts[0] != "https") {
			http.Error(w, "bad address", http.StatusBadRequest)
			return
		}
		scheme, hostport, path := parts[0], parts[1], ""
		if len(parts) == 3 {
			path = parts[2]
		}
		host, hport := hostport, ""
		if h, p, err := net.SplitHostPort(hostport); err == nil {
			host, hport = h, p
		}
		if hport == "" {
			hport = map[string]string{"http": "80", "https": "443"}[scheme]
		}
		want := strings.ToLower(strings.TrimSuffix(host, "."))
		var ip netip.Addr
		if st, err := lc.Status(r.Context()); err == nil {
			for _, p := range st.Peer {
				if !sameOwner(st, p) || len(p.TailscaleIPs) == 0 {
					continue
				}
				match := strings.ToLower(strings.TrimSuffix(p.DNSName, ".")) == want
				for _, pip := range p.TailscaleIPs {
					if pip.String() == want {
						match = true
					}
				}
				if match {
					ip = p.TailscaleIPs[0]
					for _, pip := range p.TailscaleIPs {
						if pip.Is4() {
							ip = pip
						}
					}
				}
			}
		}
		if !ip.IsValid() {
			w.Header().Set("X-Wm-Refused", "1")
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "not a device of this account"})
			return
		}
		to := net.JoinHostPort(ip.String(), hport)
		str := &http.Transport{DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) { return ts.Dial(ctx, "tcp", to) },
			TLSClientConfig: &tls.Config{ServerName: host}, ResponseHeaderTimeout: 0, IdleConnTimeout: 30 * time.Second, DisableKeepAlives: true}
		target := &url.URL{Scheme: scheme, Host: hostport}
		rp := &httputil.ReverseProxy{Transport: str, FlushInterval: -1,
			Rewrite: func(pr *httputil.ProxyRequest) {
				pr.SetURL(target)
				pr.Out.URL.Path, pr.Out.URL.RawPath = "/"+path, ""
				pr.Out.URL.RawQuery = r.URL.RawQuery
				pr.Out.Host = target.Host
				stripOurs(pr.Out.Header)
			},
			ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
				w.Header().Set("X-Wm-Refused", "1")
				writeJSON(w, http.StatusBadGateway, map[string]string{"error": "the server did not answer"})
			}}
		rp.ServeHTTP(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Wm-Secret")), []byte(secret)) != 1 {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		mux.ServeHTTP(w, r)
	})
}
