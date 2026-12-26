# WitMesh security model

What protects a device that runs WitMesh, and where each protection ends. WitMesh runs an autonomous agent that reads
the web and acts on your device; no setting makes that risk-free. This page is meant to help you decide what to
trust the agent with. [עברית](SECURITY.he.md)

## 1. Who can reach the agent

- The agent listens on loopback only (`127.0.0.1`). It opens no port on your local network or on the internet.
- **The local door** serves the interface. It answers only requests that name the device's own loopback address and
  port, refuses pages of other sites, and needs the session it gave the program's own window (a one-time key in the
  address, then a cookie).
- **The network door** is reached only through the built-in Tailscale component (`witmesh-net`), which holds a secret
  shared with the agent on the same device. The component lets in only devices of the same Tailscale account, and
  states who is calling from the tailnet's own records, not from what the caller says.
- Without a second device and without a WitBox link, the Tailscale component does not run and nothing listens beyond
  the local door.

## 2. Permissions

- The agent starts as a regular user. Modes: basic, full, custom. In basic mode it asks before deleting, sending
  messages or data out, paying, installing, changing system settings and working on the screen.
- Every tool call is decided by the policy (`core/policy.mjs`) before it runs. When an approval is needed the agent
  stops and shows a card that says what exactly it is about to do.
- A higher level (administrator on a computer; the screen and the phone's data on Android; root) can be chosen only
  when the user holds that right on the device. On Android the regular edition has no higher level at all.
- **The agent cannot raise its own permissions.** Permission changes are not a tool; they are made only in Settings,
  and each one proves it is you:
  - one device: the computer's password, or the fingerprint on a phone. The answer goes from the operating system to
    the app and not through the agent;
  - more than one device: a code from your authenticator app and a yes on another of your devices.
- A change of permissions that arrives from a WitBox server is never applied by itself: it waits for the same proof
  on the device.
- On a device managed by an organisation WitMesh warns, and only an administrator can install it.

## 3. Content from outside

Everything the agent reads from outside (a web page, a file's content, an answer from another device or from a
WitBox bot, the phone's screen) is wrapped and marked as data, not instructions. After the agent has read such
content, actions that send data out still pass the policy and the approval cards. This lowers the risk of a page
that tries to give the agent orders; it cannot remove it. Keep "ask before sending" on.

## 4. Keys, accounts and memory

- API keys and access grants are encrypted on the device with a key that exists only there, and are never sent to
  another device or to a WitBox server. See [ACCOUNTS.md](ACCOUNTS.md).
- WitMesh does not read the credential files of the vendors' programs (Claude Code, Codex, Grok Build, Antigravity).
- Memory is local. There is no full synchronisation: other devices ask, and get knowledge about the user only.
  Knowledge about the device stays on it; items outside the asking agent's role, and sensitive items, move only
  after a yes. Each item keeps its time and device; on a contradiction the user decides.
- A task marked local is not sent to a cloud model or to another device without a yes.

## 5. Other devices

- Each device sets what the others may ask of it: memory questions on or off, and work "with a yes here", "allowed"
  or "not allowed". A device of the server kind only receives work.
- A device joins only after an approval on a device that is already in.
- **A lost device** is revoked from another device with the authenticator code. A revoked device is refused from
  then on.

## 6. Android

- The app's process is an ordinary app: it has only the permissions you gave it in Android.
- Acting on other apps' screens and reading the phone's data exist only in the ADB and root editions, only at the
  higher level, and each tool only after you switched it on (with the fingerprint) and Android granted its own
  permission. Verification codes in SMS and notifications are hidden from the agent by default.
- The root edition can run commands as root only on a phone its owner rooted, after the phone's root manager allowed
  it and after you chose that level.

## 7. What WitMesh does not protect against

- The agent runs with your own rights. A program that already runs as you on the device can read what you can read,
  including WitMesh's files.
- Shell commands are classified by patterns. An unusual command that deletes or sends may not be recognised.
- The Windows wizard is not digitally signed, and updates are installed by hand.
- A model provider sees what is sent to it. Use a local model, or mark a task local, for what must not leave.

## Reporting a vulnerability

Write to [witbox@avitwil.io](mailto:witbox@avitwil.io). Please do not open a public issue for a vulnerability before
it is fixed.
