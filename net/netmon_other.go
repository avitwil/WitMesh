//go:build !android

package main

// Off Android tsnet reads the interfaces itself.
func applyDefaultRoute(ifName, gateway string) {}
