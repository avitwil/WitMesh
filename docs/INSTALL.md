# Installing WitMesh

[עברית](INSTALL.he.md)

WitMesh is installed on the device it works on. One device is enough; more devices are optional and are joined later
from Settings › Devices. No Tailscale app is needed: the Tailscale node is built in, and it is used only when you
join a second device or link a WitBox server.

## Windows

`WitMesh-Setup-<version>.exe` is a setup wizard. There is no zip package and no command line.

- Installs for the current user (`%LOCALAPPDATA%\Programs\WitMesh`), with no administrator rights and with nothing
  downloaded during the install. Everything is inside the wizard: the program's window, the agent, the Tailscale
  component, local speech recognition and its model, two voices (Hebrew and English), and WitMesh Live.
- Hebrew and English. Options: a desktop shortcut, starting with Windows.
- On a computer managed by an organisation (a domain, Entra ID or MDM) a warning is shown, and only an administrator
  who accepted it can continue.
- **The Windows wizard is not digitally signed.** When you run it, Windows shows a blue "Windows protected your PC" window (Microsoft Defender SmartScreen) that names an unknown publisher: press "More info" and then "Run anyway". A browser may also warn that the file is not commonly downloaded. To be sure the file is the released one, compare its SHA-256 with `SHA256SUMS` on the release page.
- Uninstall from "Installed apps". The memory and the settings (`%LOCALAPPDATA%\WitMesh`) stay unless you choose to
  delete them.

After the install WitMesh opens with its own window. Closing the window leaves the agent working; full exit is from
the icon near the clock. First run: name the device, choose its role and the permission mode, then connect a model
account (see [ACCOUNTS.md](ACCOUNTS.md)).

## Android (beta)

**The Android app is a beta.** It passed the full test run on an Android 14 emulator (alone, with a computer over the built-in Tailscale, and with a WitBox server), but these were not yet checked on a real phone: speech recognition in a voice conversation, the ChatGPT plan sign-in with a real account, signing in to a real Tailscale account, the root level of the root edition, and the 64-bit ARM build itself (the emulator runs the x86 build of the same code). Expect rough edges, and please report what you find.

Android 8 or newer, a phone with a 64-bit ARM processor. Direct download only; the app is not on Google Play.
The agent runs on the phone itself and keeps working when your computer is off.

There are three editions. They are the same app; they differ in how far the agent can reach.

| Edition | File | What it adds | How it is installed |
|---|---|---|---|
| Regular | `WitMesh-<version>.apk` | Conversation and voice, files, opening apps, notifications, the agent's own browser, memory, scheduled tasks, other devices | Open the file on the phone |
| ADB | `WitMesh-adb-<version>.apk` | Acting on the screen inside other apps, and the phone's own data: SMS, call log, dialling, contacts, other apps' notifications, calendar, location | From a computer, with `adb install` |
| root | `WitMesh-root-<version>.apk` | On top of ADB: commands as root | From a computer, on a phone its owner rooted |

Only one edition is installed at a time (they share one app id and one signature, so one can replace another and the
data stays).

### Regular

1. Download `WitMesh-<version>.apk` on the phone and open it. Android asks once to allow installing from that source.
2. Open WitMesh, name the phone, choose the permission mode, and connect a model account.
3. In Settings › This phone switch on what you want: access to the phone's files, notifications, the microphone,
   working when the screen is off.

### ADB

This edition is installed from a computer because Android restricts the accessibility service and SMS permissions
for apps installed from a downloaded file.

1. On the phone: Settings › About phone, tap "Build number" seven times, then switch on "USB debugging" in
   Developer options. Connect the phone by USB and approve the computer.
2. On the computer: `adb install WitMesh-adb-<version>.apk`
3. In WitMesh: Settings › Permissions, choose "The screen and the phone's data" as the phone level. Android asks for
   your fingerprint.
4. Settings › This phone: switch on "The screen service" (this opens Android's accessibility settings), and each phone
   tool you want. Every tool is off until you switch it on; switching one on asks for the fingerprint, and Android asks
   for its own permission.

### root

For a phone whose owner rooted it (Magisk, KernelSU or similar). WitMesh does not root a phone.

1. Install as in the ADB edition: `adb install WitMesh-root-<version>.apk`
2. Allow WitMesh in the phone's root manager when it asks.
3. In Settings › Permissions the level "root: dangerous mode" becomes available. At that level commands run as root
   without asking each time. Choose it only if you understand what that means.

### Notes for every edition

- Changing permissions on a phone is confirmed by fingerprint (or the face unlock the phone trusts as much). Set one
  up, with a screen lock, in Android's settings first.
- Voice conversations need Android 13 or newer and use the speech recognition and voice installed on the phone.
- Claude Code and the other vendors' computer programs do not run on a phone. They are offered only through a linked
  WitBox server (Settings › WitBox).
- Updating: install the newer file of the same edition over the old one.

## Linux

Needs Node.js 22 or newer. From a copy of this repository:

```
sh net/build.sh           # once: the Tailscale component (needs Go); one device works without it
sh install/install.sh     # installs for the current user, no root: ~/.local/share/witmesh-app and ~/.local/bin/witmesh
witmesh start             # starts the agent
witmesh open              # opens the interface (a local address only)
```

`install/install.sh --service` also starts WitMesh with your session. When the Electron runtime is present in
`vendor/electron/linux`, WitMesh is added to the applications menu with a window of its own (`witmesh-app`). A machine
with no screen works with `witmesh start`.

Voice on Linux needs `whisper-cli` and a whisper model; see [VOICE.md](VOICE.md).

## Joining a second device

On the device that is already set up: Settings › Devices, switch on the network and sign in to Tailscale when asked
(the sign-in is Tailscale's own page). Do the same on the new device with the same Tailscale account, ask to join, and
approve the request on the first device. From then on, changing permissions needs an authenticator code and a yes on
another device.
