#!/bin/sh
# Builds the network component for Linux and Windows (static, no CGO). Uses the private Go toolchain WitBox set up
# (~/.cache/witbox-go) when there is no Go on the PATH. Output: net/bin/witmesh-net-<os>-<arch>[.exe]
set -eu
cd "$(dirname "$0")"
if ! command -v go >/dev/null 2>&1; then
  H="${WITBOX_GO_HOME:-$HOME/.cache/witbox-go}"
  export GOROOT="$H/go" GOPATH="$H/gopath" GOCACHE="$H/gocache" GOMODCACHE="$H/gomodcache" PATH="$H/go/bin:$PATH"
fi
export GOTOOLCHAIN=local CGO_ENABLED=0 GOFLAGS=-mod=mod
mkdir -p bin
for t in "linux amd64" "windows amd64" ${EXTRA_TARGETS:-}; do
  set -- $t; ext=""; [ "$1" = windows ] && ext=.exe
  GOOS="$1" GOARCH="$2" go build -trimpath -buildvcs=false -ldflags "-s -w -buildid=" -o "bin/witmesh-net-$1-$2$ext" .
  echo "bin/witmesh-net-$1-$2$ext: $(du -h "bin/witmesh-net-$1-$2$ext" | cut -f1)"
done
