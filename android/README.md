# WitMesh for Android (beta)

**The Android app is a beta.** It passed the full test run on an Android 14 emulator (alone, with a computer over the built-in Tailscale, and with a WitBox server), but these were not yet checked on a real phone: speech recognition in a voice conversation, the ChatGPT plan sign-in with a real account, signing in to a real Tailscale account, the root level of the root edition, and the 64-bit ARM build itself (the emulator runs the x86 build of the same code). Expect rough edges, and please report what you find.

The Android app runs the same agent as on Windows and Linux: `core/` and `ui/` travel inside the app as one archive,
and a foreground service (`CoreService`) starts them on Node for Android. The window is a WebView on the agent's
local door; `Bridge` is the loopback door through which the agent asks Android for what only an app can do (opening
apps, notifications, the fingerprint prompt, speech, the browser view, the phone tools).

Java only, the Android framework only: the build needs no library from the network.

## Editions

One code base, three product flavours (`app/build.gradle`):

| Flavour | Output | What it adds |
|---|---|---|
| `regular` | `WitMesh-<version>.apk` | Works inside its own space: files, apps it opens, its browser, voice |
| `adb` | `WitMesh-adb-<version>.apk` | `src/control`: the accessibility service (the screen of other apps) and the phone's own data |
| `root` | `WitMesh-root-<version>.apk` | On top of `adb`: commands as root on a phone its owner rooted |

How each one is installed: [../docs/INSTALL.md](../docs/INSTALL.md).

## Building

Needs: JDK 21, the Android SDK (platform 35, build-tools 35.0.0) and NDK 29.0.14206865, Go for the network component.

```
ANDROID=1 sh ../net/build.sh                 # the Tailscale component -> app/src/main/jniLibs/<abi>/libwitmeshnet.so
sh node/build.sh <nodejs-mobile zip>         # Node 24 for Android -> jniLibs/<abi>/libnode.so and the launcher
./gradlew --offline -PwitmeshAbis=x86_64,arm64-v8a :app:assembleAdbDebug      # a debug build, also for the emulator
sh release.sh                                # the three signed release APKs for phones -> ../dist/
```

Node for Android comes from the nodejs-mobile project's release `v24.24.0-0`
(https://github.com/digidem/nodejs-mobile/releases). `node/build.sh` takes the archive's path and refuses any file
whose SHA-256 is not the one pinned in the script. The binaries it produces (`jniLibs/`) are not kept in git.

## Signing

A release must carry the same signature every time, or Android refuses to install it over an older copy.
`release.sh` reads `android/keystore.properties`:

```
storeFile=/absolute/path/to/your.jks
storePassword=...
keyAlias=...
keyPassword=...
```

That file and the keystore are never in git (see `.gitignore`). Keep a backup of both: a lost key means users must
uninstall before they can update. Without the file, Gradle signs with the debug key and `release.sh` stops.

## Testing

```
node ../tests/android.test.mjs      # the Android layer of core/ against a stand-in bridge (part of npm test)
node ../tests/e2e/android.mjs       # the real app on a running emulator (or a phone on USB with a debug build)
```

The end-to-end test installs the debug APK, and checks the phone alone, the fingerprint and the higher level, the
phone with a computer over the built-in Tailscale (a private Headscale on the test machine, never a real tailnet),
and the phone with a WitBox server. `EDITION=adb|regular|root`, `ONLY=alone,finger,mesh,witbox`. Only debug builds
read the test settings; a release build ignores them.

What an emulator cannot show and has to be tried on a real phone: speech recognition, the root level, a real
Tailscale sign-in, and behaviour under the phone maker's battery rules.
