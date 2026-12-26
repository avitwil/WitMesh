#!/bin/sh
# The three Android editions, signed for release, for phones (64-bit ARM):
#   dist/WitMesh-<version>.apk        regular: installs like any app
#   dist/WitMesh-adb-<version>.apk    adds acting on the screen of other apps and the phone's own data
#   dist/WitMesh-root-<version>.apk   for a phone its owner rooted
# The signing key is not part of the source: android/keystore.properties points at it (storeFile, storePassword,
# keyAlias, keyPassword). Without that file this script stops: a release must carry the same signature every time, or
# Android refuses to update the app over an older copy.
set -eu
here=$(cd "$(dirname "$0")" && pwd); root=$(dirname "$here")
[ -f "$here/keystore.properties" ] || { echo "android/keystore.properties is missing (see android/README.md: Signing)" >&2; exit 1; }
version=$(node -p "require('$root/package.json').version")
: "${JAVA_HOME:=/usr/lib/jvm/java-21-openjdk-amd64}"; : "${ANDROID_HOME:=$HOME/Android/Sdk}"; export JAVA_HOME ANDROID_HOME
cd "$here"
./gradlew --offline -q -PwitmeshAbis="${ABIS:-arm64-v8a}" :app:assembleRegularRelease :app:assembleAdbRelease :app:assembleRootRelease
mkdir -p "$root/dist"
for e in regular adb root; do
  src="$here/app/build/outputs/apk/$e/release/app-$e-release.apk"
  [ "$e" = regular ] && name="WitMesh-$version.apk" || name="WitMesh-$e-$version.apk"
  cp "$src" "$root/dist/$name"
  "$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --print-certs "$root/dist/$name" | sed -n 1p
  echo "$name  $(du -h "$root/dist/$name" | cut -f1)  sha256 $(sha256sum "$root/dist/$name" | cut -d' ' -f1)"
done
