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

# ---- Android: the same component as a program the app starts (android/). cgo with the NDK's clang, so names are
# resolved by the system resolver; packaged in the APK as lib/<abi>/libwitmeshnet.so (Android runs programs only from
# there). 16 KB pages. ANDROID=1 net/build.sh [abi ...]
if [ "${ANDROID:-}" = 1 ]; then
  NDK_VERSION="${NDK_VERSION:-29.0.14206865}"
  ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
  BIN="$ANDROID_HOME/ndk/$NDK_VERSION/toolchains/llvm/prebuilt/linux-x86_64/bin"
  [ -x "$BIN/clang" ] || { echo "Android NDK $NDK_VERSION not found in $ANDROID_HOME/ndk" >&2; exit 1; }
  OUT="../android/app/src/main/jniLibs"
  for abi in ${ANDROID_ABIS:-arm64-v8a x86_64}; do
    case "$abi" in
      arm64-v8a) arch=arm64; cc=aarch64-linux-android26-clang ;;
      x86_64)    arch=amd64; cc=x86_64-linux-android26-clang ;;
      *) echo "unknown ABI $abi" >&2; exit 1 ;;
    esac
    mkdir -p "$OUT/$abi"
    CGO_ENABLED=1 GOOS=android GOARCH=$arch CC="$BIN/$cc" go build -trimpath -buildvcs=false \
      -ldflags "-s -w -buildid= -extldflags '-Wl,-z,max-page-size=16384 -Wl,--build-id=none'" -o "$OUT/$abi/libwitmeshnet.so" .
    echo "$OUT/$abi/libwitmeshnet.so: $(du -h "$OUT/$abi/libwitmeshnet.so" | cut -f1)"
  done
fi
