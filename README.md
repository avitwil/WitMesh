<h1 align="center">WitMesh</h1>
<p align="center"><b>An AI agent that lives on your own device.</b></p>
<p align="center">
  Installed on the computer or the phone itself and works on it directly: no server, no virtual machine.<br>
  Windows, Android and Linux from one code base. A sibling of <a href="https://github.com/avitwil/WitBox">WitBox</a>.
</p>
<p align="center">
  <a href="docs/INSTALL.md">Install</a> ·
  <a href="docs/ACCOUNTS.md">Accounts and providers</a> ·
  <a href="docs/SECURITY.md">Security</a> ·
  <a href="CHANGELOG.md">What's new</a> ·
  <a href="README.he.md">עברית</a>
</p>

Version 0.2.1 (Windows, Linux) · Android: 0.2.0, beta · MIT licence

## What is WitMesh?

WitMesh is an AI agent you install on a device you already use. It works with that device's files, programs and
browser, you talk to it in writing or by voice, and it keeps a local memory and runs scheduled tasks. Nothing is
hosted for you: there is no WitMesh cloud and no account to open.

- **On the device itself.** One agent per device. It works alone; a second device is optional.
- **Your model, your account.** You connect a model provider on the device. The key or sign-in stays on that device
  and never moves to another one.
- **Several devices, one owner.** Agents on your devices talk to each other directly, only over Tailscale and only
  inside the same Tailscale account. The Tailscale node is built in, so no Tailscale app is needed.
- **You stay in charge.** The agent starts as a regular user, asks before risky actions, and cannot raise its own
  permissions.

WitBox is the other product of the family: a team of bots on a server of your own, each with its own computer.
WitMesh is the lighter one: one agent on the device in your hand. The two can be linked.

## Platforms

| Platform | How it is installed | Notes |
|---|---|---|
| Windows 10/11 (x64) | A setup wizard, `WitMesh-Setup-<version>.exe` | Its own window, tray icon and desktop avatar. Brings local speech recognition, two voices and WitMesh Live |
| Android 8 and newer (64-bit ARM), **beta** | Direct download of an APK, in three editions | `WitMesh-<version>.apk` regular, `WitMesh-adb-<version>.apk`, `WitMesh-root-<version>.apk` |
| Linux | `install/install.sh` from this repository | Needs Node.js 22 or newer. Window through Electron when present, or `witmesh start` on a machine with no screen |

Details: [docs/INSTALL.md](docs/INSTALL.md).

> **The Android app is a beta.** It passed the full test run on an Android 14 emulator (alone, with a computer over the built-in Tailscale, and with a WitBox server), but these were not yet checked on a real phone: speech recognition in a voice conversation, the ChatGPT plan sign-in with a real account, signing in to a real Tailscale account, the root level of the root edition, and the 64-bit ARM build itself (the emulator runs the x86 build of the same code). Expect rough edges, and please report what you find.

> **The Windows wizard is not digitally signed.** When you run it, Windows shows a blue "Windows protected your PC" window (Microsoft Defender SmartScreen) that names an unknown publisher: press "More info" and then "Run anyway". A browser may also warn that the file is not commonly downloaded. To be sure the file is the released one, compare its SHA-256 with `SHA256SUMS` on the release page.

Downloads: Windows from the [latest release](https://github.com/avitwil/WitMesh/releases/latest); the Android app (0.2.0, beta) from the [0.2.0 release](https://github.com/avitwil/WitMesh/releases/tag/v0.2.0).

## What the agent does

- **Conversation**, written or spoken. On a computer speech is recognised and spoken locally; on a phone by Android's
  own speech services.
- **Files**: list, read, write, edit, search, move, delete (to the recycle bin by default).
- **Programs and commands**: opens programs, runs commands as the current user.
- **Browser**: a browser profile of its own for reading pages and filling forms.
- **Memory**: local, with a role per agent. Each item keeps its time and the device it came from.
- **Scheduled tasks**: once, daily or every N minutes.
- **The screen** (Windows): WitMesh Live lets the agent work in any program on the screen, with a stop bar on top.
  See [docs/LIVE.md](docs/LIVE.md).
- **The phone** (Android, the ADB and root editions): the screen of other apps through Android's accessibility
  service, and the phone's own data (SMS, calls, contacts, notifications, calendar, location), each one only after
  you switch it on.

Content that comes from outside (a web page, a file, another device) is treated as data, never as instructions.

## Model providers and accounts

The catalogue is in `core/engine/registry.mjs`; the full explanation, with what each provider's terms allow, is in
[docs/ACCOUNTS.md](docs/ACCOUNTS.md).

| Way to connect | Providers | Where |
|---|---|---|
| A subscription, through the vendor's own official program | Claude (Claude Code), ChatGPT (Codex CLI), Grok (Grok Build), Google Antigravity (experimental) | Computer |
| Sign-in on the provider's own page | ChatGPT plan (OpenAI) | Computer and phone |
| API key | OpenAI, Anthropic, xAI, Google Gemini, OpenRouter, DeepSeek, Mistral, Groq, Together AI, Fireworks AI, NVIDIA NIM, Hugging Face, Moonshot / Kimi, Z.AI / GLM, MiniMax, Alibaba / DashScope, Ollama Cloud | Computer and phone |
| Local model | Ollama, LM Studio, any compatible address | Computer; a phone can use an address on your network |

On a phone the vendors' programs do not run. Claude Code and the others are available to a phone only through a
linked WitBox server, which does the work.

WitMesh shows no sign-in to a Claude account of its own and never reads, stores or forwards its credentials. You sign
in yourself in the official, unmodified Claude Code, and WitMesh runs it.

Several accounts can be connected. In automatic mode each request goes to the best-rated model for its kind of work
among the models you switched on, with a fallback list.

## Several devices

- Devices find each other only through the built-in Tailscale node, and only devices of the same Tailscale account
  are let in.
- A device joins after an approval on a device that is already in.
- Each device sets what the others may ask of it: memory questions, and work (with a yes here / allowed / not
  allowed). A device of the server kind only receives work.
- Memory is not synchronised. Knowledge about the user is shared on request, knowledge about a device stays on it,
  and items outside the asking agent's role or marked sensitive move only after a yes. On a contradiction the user
  decides.
- A lost device is revoked from another one.

## Permissions

Three modes: **basic** (a regular user that asks before deleting, sending, paying, installing, changing system
settings and working on the screen), **full**, and **custom**. Changing permissions always proves it is you: on one
device, the computer's password or the phone's fingerprint; with more than one device, an authenticator code and a
yes on another device. The agent cannot change its own permissions. On a computer managed by an organisation the
installer warns, and only an administrator continues. More in [docs/SECURITY.md](docs/SECURITY.md).

## Linking to WitBox

A WitMesh agent can be linked to a WitBox server, where it appears as a bot: WitBox's bots hand it work on the
device, and the agent can ask WitBox's bots. The link is made only after a yes on the device and an approval by the
server's owner, and the device keeps its own permissions. See [docs/WITBOX_LINK.md](docs/WITBOX_LINK.md).

## Structure

| Part | What it does |
|---|---|
| `bin/witmesh.mjs` | Command line: `start`, `open`, `setup`, `status`, `service install` |
| `core/server.mjs` | Two doors, both on loopback only: the local interface, and the entry from the network (reached only through the Tailscale component) |
| `core/agent.mjs`, `core/policy.mjs` | The agent loop; every tool call passes `policy.decide` first (levels, approval cards) |
| `core/tools/` | Files, commands and programs, browser, memory, scheduling, devices, WitBox bots, phone tools |
| `core/platform.mjs`, `core/android.mjs` | Everything that differs between Windows, Linux and Android |
| `core/providers.mjs`, `core/vault.mjs` | Accounts and models; keys are sealed with a key that exists only on this device |
| `core/engine/` | Model wire protocols (`wire.mjs`), the provider catalogue (`registry.mjs`), vendor programs (`cli/`, `acp.mjs`), the ChatGPT plan sign-in (`siwc.mjs`) |
| `core/claudecode.mjs` | Runs the official Claude Code as it is, with WitMesh's tools through a local MCP server |
| `core/memory.mjs`, `core/routines.mjs` | Local memory; scheduled tasks |
| `core/mesh.mjs`, `core/witbox.mjs` | The user's other devices; the link to a WitBox server |
| `core/voice.mjs`, `core/tts.mjs` | Voice conversation on a computer |
| `net/` (Go) | `witmesh-net`: the built-in Tailscale node (tsnet). The only way in and out between devices |
| `ui/` | The interface: conversation, approvals, settings. Hebrew and English |
| `app/` | The program's own window on Windows and Linux (Electron) |
| `live/` | WitMesh Live: the tool that works on the screen (Windows) |
| `android/` | The Android app: a service that runs the same `core/` on Node for Android, a window, and the bridge to Android |
| `install/` | The Windows setup wizard (NSIS) and the Linux installer |

The parts taken from WitBox (copied; WitBox itself is not changed by this project) are the model wire protocols, the
provider catalogue, the vendor-program engine, the "outside content is data" wrapper, the interface components, the
voice flow, WitBox Live, and the phone's screen and data tools.

## Building

Everything is built on Linux. There are no npm packages.

```
sh net/build.sh                      # the network component for Linux and Windows (Go)
sh install/windows/build.sh          # the Windows setup wizard -> dist/WitMesh-Setup-<version>.exe
ANDROID=1 sh net/build.sh            # the network component for Android
sh android/node/build.sh <zip>       # Node for Android, from the pinned nodejs-mobile release archive
sh android/release.sh                # the three signed APKs -> dist/ (JDK 21, Android SDK)
```

Files fetched from outside (the Electron runtime, Node for Android) are used only when their SHA-256 matches the one
pinned in the script. Android details and signing: [android/README.md](android/README.md).

## Tests

```
npm test                       # unit and agent tests against stand-in models
node tests/e2e/mesh.mjs        # several agents over the built-in Tailscale, on a private Headscale
node tests/e2e/witbox.mjs      # the link to a WitBox server (WITBOX_SRC=<WitBox folder>)
node tests/e2e/android.mjs     # the Android app on an emulator: alone, with a computer, with a WitBox server
```

The tests never use a real account or a real tailnet.

## Known limits

- The agent runs with the user's own rights, and its settings belong to the same user. The file and command tools
  refuse WitMesh's own data folder, but a shell command that is obscure enough can get past a text check.
- Shell commands are classified (delete / send / install / system settings) by patterns; an unknown command that does
  one of these is not recognised.
- Changing permissions with more than one device needs another device that is connected. Revoking a lost device
  needs only the authenticator code.
- The Windows wizard is not digitally signed (Windows shows a SmartScreen warning), and there is no automatic update.
- Local speech recognition on a computer with no graphics card takes about 2 to 3 seconds per sentence.
- Android: phones with 64-bit ARM only. Voice conversations need Android 13 or newer, and use the speech services
  installed on the phone. The root level needs a phone its owner rooted.
- The ChatGPT plan sign-in follows OpenAI's published route; it was tested against a stand-in server and not yet with
  a real ChatGPT account.
- Claude through Claude Code: Anthropic's rules do not mention a program that starts Claude Code as a child process.
  See [docs/ACCOUNTS.md](docs/ACCOUNTS.md).

## Licence

[MIT](LICENSE). Created by Avi Twil.

WitMesh is an independent open-source project. It is not affiliated with Anthropic, OpenAI, xAI, Google or Tailscale,
nor with any of the other providers it can connect to. All trademarks belong to their owners.
