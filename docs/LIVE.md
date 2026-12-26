# WitMesh Live: the agent works on the screen

`live/core` is WitBox Live (the WitBox repository, `live/core`), copied into WitMesh and renamed. WitBox itself was not
changed. It is a Rust program that reads the screen **on this computer** into a text map (the accessibility tree, with
local text recognition as the fallback) and carries out clicks, typing, keys, scrolling and drags. No picture of the
screen is stored or sent anywhere: the deciding model gets the text map only.

What was changed in the copy (search for "WitMesh:" in `live/core/src/main.rs`):
- the names (program, settings folder, texts on its bar);
- two more messages on its line: `{t:"task",text}` (the agent hands over a task) and `{t:"halt"}` (stop the task);
- the key it shows its server comes from `WITMESH_LIVE_KEY` (set by WitMesh for this run).

How WitMesh uses it (`core/live.mjs`):
- the agent has one tool, `computer_use(task)`. In Basic permissions it asks first ("working on the screen"); in Full
  it does not; in Custom it is one of the switches.
- on the first task WitMesh starts the tool with `--connect http://127.0.0.1:<port> --no-voice` and keeps a WebSocket
  with it on the loopback interface. Only a program that shows this run's key can open that line.
- WitMesh is the tool's model: each step's text goes to one of the user's connected models (the best rated for
  operating a computer among those switched on), and only actions of the known kinds go back (`cleanReply`).
- while it works a small bar is at the top of the screen with **Stop**; moving the mouse stops it too. WitMesh's own
  windows step aside for that time. The bar leaves a few seconds after the task ends.
- the tool's own rules stay: it never types into a password field, never presses keys that lock the computer or end
  the session, asks on its bar before keys that open a launcher or a terminal, and the model is told to ask before
  sending, deleting for good, paying or changing a security setting.

Where it runs: Windows (UI Automation, WebView2 for the bar) and Linux on X11 (AT-SPI, `tesseract`, `xdotool`). Not on
Wayland-only desktops.

Build: `sh live/build.sh` (both systems); `install/windows/build.sh` puts `witmesh-live.exe` and `WebView2Loader.dll`
in the wizard.
