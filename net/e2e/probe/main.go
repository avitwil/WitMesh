// probe — a bare Tailscale node used by the end-to-end test: it joins with an auth key and makes one GET, so the test
// can see what a device that is NOT running WitMesh's own sidecar gets from a WitMesh device. Prints the HTTP status.
package main

import (
	"context"
	"flag"
	"fmt"
	"net/http"
	"os"
	"time"

	"tailscale.com/tsnet"
)

func main() {
	dir := flag.String("dir", "", "")
	control := flag.String("control-url", "", "")
	target := flag.String("url", "", "")
	flag.Parse()
	ts := &tsnet.Server{Dir: *dir, Hostname: "probe", ControlURL: *control, AuthKey: os.Getenv("PROBE_AUTHKEY"), Logf: func(string, ...any) {}}
	defer ts.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	if _, err := ts.Up(ctx); err != nil {
		fmt.Println("up-failed", err)
		os.Exit(2)
	}
	c := &http.Client{Transport: &http.Transport{DialContext: ts.Dial}, Timeout: 20 * time.Second}
	res, err := c.Get(*target)
	if err != nil {
		fmt.Println("error", err)
		os.Exit(1)
	}
	fmt.Println(res.StatusCode)
}
