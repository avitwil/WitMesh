#!/bin/sh
# Puts Node for Android into the app: libnode.so (from the nodejs-mobile release archive, checked against its pinned
# SHA-256) and the small launcher built here with the NDK. Usage: android/node/build.sh <path to the release zip>
#   Release: https://github.com/digidem/nodejs-mobile/releases/tag/v24.24.0-0  (Node 24 LTS)
set -eu
cd "$(dirname "$0")"
ZIP="${1:?path to nodejs-mobile-android-24.24.0-0.zip}"
WANT=8d563b4b51c3308a5ae97553294c890725b0bd71d7a2d24a2ba77d74115dbbc7
GOT=$(sha256sum "$ZIP" | cut -d' ' -f1)
[ "$GOT" = "$WANT" ] || { echo "the archive is not the pinned release (sha256 $GOT)" >&2; exit 1; }
NDK_VERSION="${NDK_VERSION:-29.0.14206865}"
ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
TC="$ANDROID_HOME/ndk/$NDK_VERSION/toolchains/llvm/prebuilt/linux-x86_64"
[ -x "$TC/bin/clang++" ] || { echo "Android NDK $NDK_VERSION not found" >&2; exit 1; }
rm -rf dist && mkdir dist && unzip -q "$ZIP" -d dist
OUT=../app/src/main/jniLibs
for abi in ${ANDROID_ABIS:-arm64-v8a x86_64}; do
  case "$abi" in arm64-v8a) t=aarch64-linux-android26; s=aarch64-linux-android ;; x86_64) t=x86_64-linux-android26; s=x86_64-linux-android ;; *) echo "unknown ABI $abi" >&2; exit 1 ;; esac
  lib=$(find dist -path "*$abi*" -name libnode.so | head -n1)
  [ -n "$lib" ] || { echo "no libnode.so for $abi in the archive" >&2; exit 1; }
  mkdir -p "$OUT/$abi"
  cp "$lib" "$OUT/$abi/libnode.so"
  # the C++ runtime libnode.so was linked against travels with it
  if "$TC/bin/llvm-readelf" -d "$lib" | grep -q 'libc++_shared.so'; then cp "$TC/sysroot/usr/lib/$s/libc++_shared.so" "$OUT/$abi/"; fi
  "$TC/bin/clang++" --target="$t" -fPIE -pie -O2 -Wl,-z,max-page-size=16384 -Wl,--build-id=none -Wl,-rpath,'$ORIGIN' -o "$OUT/$abi/libwitmeshnode.so" launcher.cpp -L"$OUT/$abi" -lnode
  "$TC/bin/llvm-strip" "$OUT/$abi/libwitmeshnode.so"
  echo "$abi: $(du -h "$OUT/$abi/libnode.so" | cut -f1) libnode.so, launcher built"
done
