# WitMesh changelog

Every version, newest first. [עברית](CHANGELOG.he.md)

## 0.2.1 — January 2027

Windows only. The Android app stays at 0.2.0 (beta); its files are on the [0.2.0 release](https://github.com/avitwil/WitMesh/releases/tag/v0.2.0).

**Security updates of what the Windows wizard brings, and a faster window**

- **Electron 45.8.3** (was 45.8.2): the program's window.
- **Python 3.14.11 for the voices on Windows** (was 3.12.10, which no longer gets ready-made security fixes for Windows). The voice packages are the same ones at the same versions, built for the new Python; the build now checks each of them against a recorded SHA-256.
- Nothing in these two updates changes on Android or Linux.
- **A long answer is written smoothly:** the window draws the text as it arrives at most once per frame, instead of redrawing the whole answer for every piece. A long answer no longer freezes the window while it is written.
- **Long conversations and many of them:** a conversation is read from disk once and then only what was added; the conversation list reads only the start of each file.
- **Text search in files** no longer holds the agent while it runs, stops when the turn is stopped, and skips binary files.
- **Memory search** is faster with a large memory.
- A malformed request to the local door gets a clear error (400) instead of an internal one.

## 0.2.0 — December 2026

**Android, every provider, and the ChatGPT plan sign-in**

- **The Android app is a beta.** It passed the full test run on an Android 14 emulator (alone, with a computer over the built-in Tailscale, and with a WitBox server), but these were not yet checked on a real phone: speech recognition in a voice conversation, the ChatGPT plan sign-in with a real account, signing in to a real Tailscale account, the root level of the root edition, and the 64-bit ARM build itself (the emulator runs the x86 build of the same code). Expect rough edges, and please report what you find.
- **The Windows wizard is not digitally signed.** When you run it, Windows shows a blue "Windows protected your PC" window (Microsoft Defender SmartScreen) that names an unknown publisher: press "More info" and then "Run anyway". A browser may also warn that the file is not commonly downloaded. To be sure the file is the released one, compare its SHA-256 with `SHA256SUMS` on the release page.
- **Android (beta):** WitMesh for the phone, in three editions. Regular installs like any app; ADB adds acting on the screen of other apps and the phone's own data; root is for a phone its owner rooted. The agent runs on the phone itself, on Node 24, and keeps working when the computer is off.
- **Android, the same window:** the conversation, the approvals and the settings are the same as on Windows. Permission changes on a phone are confirmed by fingerprint. The phone's Back button closes what is open.
- **Tailscale built in, on the phone too:** a phone and a computer of the same Tailscale account find each other and hand each other work, with no Tailscale app.
- **Every provider:** the full provider list of WitBox, on Windows and Linux too. Subscriptions run through the vendors' own official programs on the computer: Claude Code, Codex CLI, Grok Build and Antigravity (experimental, after accepting the risk).
- **ChatGPT plan:** "Continue with ChatGPT" signs in on OpenAI's own page, on a computer and on a phone, by OpenAI's route for open-source apps that run on the user's device. Not yet tried with a real account.
- **Several accounts and automatic choice:** connect several accounts; each request goes to the best-rated model for its kind of work, with a fallback list.
- **WitBox from anywhere on your tailnet:** a device links to a WitBox server on another machine through its own built-in Tailscale. A phone can hand work to the server's bots.
- **WitMesh Live:** on Windows the agent works on the screen in any program, with a stop bar.
- **Voice like WitBox:** local speech recognition that stays loaded, answers read sentence by sentence, the voices Jonathan and Shira.
- **Design:** "two voices, one thread", with seven colour schemes.
- **Fix:** an approval asked right after another one could be refused by itself on a phone.
- **Documentation:** installation, accounts and providers, security.

## 0.1.0 — December 2026

**The first version: a local agent for Windows and Linux**

- **The agent:** conversation in writing and by voice, files, programs, browser, local memory and scheduled tasks.
- **Permissions:** basic, full or custom; approval cards; changes confirmed by the computer's password, or by an authenticator code and another device.
- **Several devices:** over a built-in Tailscale node, same account only; memory by role.
- **Windows:** a setup wizard and a window of its own, with a tray icon and a desktop avatar.
- **Providers:** OpenAI and Anthropic by API key, and a Claude account through the official Claude Code.
- **WitBox:** the device side of the link to a WitBox server.
