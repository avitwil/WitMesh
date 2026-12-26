# WitMesh ↔ WitBox: the device side of "link v1"

The contract itself is WitBox's: `docs/MESH_LINK.md` in the WitBox repository (branch `duet-mesh`). This file says how
WitMesh implements its side, in `core/witbox.mjs`, `core/control.mjs` and `core/mesh.mjs`.

1. **Finding a server.** `${XDG_CONFIG_HOME:-~/.config}/witbox/server.json` (`product: "witbox"`, `proto: 1`), then
   `GET /mesh/v1/hello` on its unix socket. A server that answers is offered to the user once, in the conversation:
   "אתה רוצה שאני אחבר אותה ל-WitBox?". A "no" is remembered per server id (`config.witbox.declined`). A server on another
   computer is given by its Tailscale address in Settings › WitBox.
2. **Linking, only after a yes.** `POST /mesh/v1/link/request {device, settings}`. On the socket the answer is
   `approved` at once; over the tailnet it is `waiting` until the owner approves in WitBox, and WitMesh asks
   `GET /mesh/v1/link/status?id=`. The device key is sealed with the computer's own protection (`core/vault.mjs`) and
   never leaves this device.
3. **The device always calls out.** One long poll, `POST /mesh/v1/link/poll {wait: 25, settings, online: true}`, with
   back-off when the server is away. The agent keeps working alone while the server does not answer.
4. **What the server may send**, and what the device does:
   - `task`: work from the bot's chat in WitBox. It follows this device's own rule for incoming work (ask here /
     allowed / not allowed) and this device's permissions; the result goes back with `/link/result`.
   - `settings {patch, auth}`: the name, language and model choice are applied. Permissions, what others may ask,
     the role and the kind are **protected**: the device answers `working {needs: "local-approval"}`, shows a card,
     and applies the change only after the same proof a local change needs (one device: the computer's password or
     fingerprint, typed here; more than one: the authenticator code and a yes on another device). `auth` from the
     server may only carry an authenticator code; the computer's password never travels.
   - `memory-query`, `memory-decision`: answered under the same memory rules as between devices (user knowledge
     only; out-of-role and sensitive items only after a yes; every item keeps its time and device).
   - `revoked`, `unlinked`, or `401 not-linked / revoked`: the key is dropped and the link is closed here too.
5. **Leaving.** `POST /mesh/v1/link/leave` from Settings › WitBox.

**A server on another computer.** When WitMesh's built-in Tailscale component is running, the calls to the server go
out through it (`core/witbox.mjs` → the component's `/serve` route in `net/main.go`), and only to a device of the same
Tailscale account. The device itself does not need the Tailscale app; this is how a phone links to a WitBox server.
Without the built-in component the computer has to be on the tailnet itself. This path is covered by
`tests/e2e/android.mjs` (an emulator, a private test tailnet); it was not yet tried between two real machines.
