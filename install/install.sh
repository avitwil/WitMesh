#!/bin/sh
# Installs WitMesh for the current user on Linux. No root needed: files go to ~/.local/share/witmesh-app and a
# `witmesh` command to ~/.local/bin. Nothing is downloaded. Usage: install/install.sh [--service]
set -eu
SRC="$(cd "$(dirname "$0")/.." && pwd)"; APP="${XDG_DATA_HOME:-$HOME/.local/share}/witmesh-app"; BIN="$HOME/.local/bin"
command -v node >/dev/null 2>&1 || { echo "WitMesh needs Node.js 22 or newer (https://nodejs.org). Install it and run this again."; exit 1; }
[ "$(node -p 'Number(process.versions.node.split(".")[0]) >= 22')" = true ] || { echo "Node.js $(node -v) is too old; 22 or newer is needed."; exit 1; }
mkdir -p "$APP" "$BIN"
for d in bin core ui; do rm -rf "$APP/$d"; cp -R "$SRC/$d" "$APP/$d"; done
mkdir -p "$APP/net/bin"; cp "$SRC"/net/bin/witmesh-net-linux-* "$APP/net/bin/" 2>/dev/null || echo "note: the network component is not built (net/build.sh); one device works without it."
cp "$SRC/package.json" "$APP/"
printf '#!/bin/sh\nexec node "%s/bin/witmesh.mjs" "$@"\n' "$APP" > "$BIN/witmesh"; chmod +x "$BIN/witmesh"
# The program with its own window: the Electron runtime from vendor/ (see install/windows/build.sh for where it comes from).
if [ -x "$SRC/vendor/electron/linux/electron" ]; then
  rm -rf "$APP/app" "$APP/runtime"; cp -R "$SRC/app" "$APP/app"; cp -R "$SRC/vendor/electron/linux" "$APP/runtime"; rm -f "$APP/runtime/resources/default_app.asar"
  printf '#!/bin/sh\nexec "%s/runtime/electron" "%s" "$@"\n' "$APP" "$APP" > "$BIN/witmesh-app"; chmod +x "$BIN/witmesh-app"
  D="${XDG_DATA_HOME:-$HOME/.local/share}/applications"; mkdir -p "$D"
  printf '[Desktop Entry]\nType=Application\nName=WitMesh\nComment=AI agent on this computer\nExec=%s/witmesh-app\nIcon=%s/app/icon.png\nTerminal=false\nCategories=Utility;\nStartupWMClass=WitMesh\n' "$BIN" "$APP" > "$D/witmesh.desktop"
  echo "WitMesh is in your applications menu (or run: witmesh-app)."
fi
echo "Installed to $APP"
case ":$PATH:" in *":$BIN:"*) ;; *) echo "Add $BIN to your PATH to use the 'witmesh' command." ;; esac
if [ "${1:-}" = "--service" ]; then "$BIN/witmesh" service install; echo "WitMesh starts with your session. Open it: witmesh open"; else echo "Start it: witmesh start    then open it: witmesh open"; fi
