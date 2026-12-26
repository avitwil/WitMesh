// front — test only: stands where `tailscale serve` (or WitBox's own node) stands in front of a WitBox server. It joins
// the test tailnet as the owner, listens there on :80 and hands each request to the server on loopback with the
// caller's tailnet address and login, exactly as the real proxy does. Prints its tailnet address when it is up.
package main

import (
	"context"
	"flag"
	"fmt"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"time"

	"tailscale.com/tsnet"
)

func main() {
	dir := flag.String("dir", "", "")
	control := flag.String("control-url", "", "")
	backend := flag.String("backend", "", "http://127.0.0.1:<port> of the WitBox server")
	name := flag.String("hostname", "witbox", "")
	flag.Parse()
	back, err := url.Parse(*backend)
	if err != nil || *backend == "" {
		fmt.Println("bad backend")
		os.Exit(2)
	}
	ts := &tsnet.Server{Dir: *dir, Hostname: *name, ControlURL: *control, AuthKey: os.Getenv("FRONT_AUTHKEY"), Logf: func(string, ...any) {}}
	defer ts.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	st, err := ts.Up(ctx)
	if err != nil {
		fmt.Println("up-failed", err)
		os.Exit(2)
	}
	lc, _ := ts.LocalClient()
	ln, err := ts.Listen("tcp", ":80")
	if err != nil {
		fmt.Println("listen-failed", err)
		os.Exit(2)
	}
	rp := &httputil.ReverseProxy{FlushInterval: -1, Rewrite: func(pr *httputil.ProxyRequest) {
		pr.SetURL(back)
		pr.Out.Host = pr.In.Host
		for _, h := range []string{"X-Forwarded-For", "Tailscale-User-Login", "Tailscale-User-Name", "X-Forwarded-Proto", "X-Forwarded-Host"} {
			pr.Out.Header.Del(h)
		}
		ip, _, _ := net.SplitHostPort(pr.In.RemoteAddr)
		pr.Out.Header.Set("X-Forwarded-For", ip)
		pr.Out.Header.Set("X-Forwarded-Proto", "https")
		pr.Out.Header.Set("X-Forwarded-Host", pr.In.Host)
		if who, err := lc.WhoIs(pr.In.Context(), pr.In.RemoteAddr); err == nil && who.UserProfile != nil {
			pr.Out.Header.Set("Tailscale-User-Login", who.UserProfile.LoginName)
		}
	}}
	for _, ip := range st.TailscaleIPs {
		if ip.Is4() {
			fmt.Println("up", ip.String())
		}
	}
	http.Serve(ln, rp)
}
