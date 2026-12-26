#!/bin/sh
# Builds the Windows setup wizard: dist/WitMesh-Setup-<version>.exe. Runs on Linux.
# The installed program is WitMesh's own window (app/main.mjs) on the Electron runtime, which also runs the agent.
# It also installs the local speech engine (whisper.cpp, see speech.sh) and its model, about 550 MB.
# Needs: makensis (NSIS 3), x86_64-w64-mingw32-gcc and -windres, wine (to write the icon into the program), unzip,
# python3, and Go for the network component (the private toolchain in ~/.cache/witbox-go when there is no Go on the
# PATH). The Electron runtime is fetched once from its official GitHub releases into vendor/ and is used only when its
# SHA-256 is the one pinned here.
set -eu
ELECTRON_VERSION=45.8.2
ELECTRON_SHA256=995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../.." && pwd)"
version="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$root/package.json")"
zip="$root/vendor/electron/electron-v$ELECTRON_VERSION-win32-x64.zip"; work="$root/dist/.work-windows"; stage="$work/stage"; out="$root/dist/WitMesh-Setup-$version.exe"

if [ ! -f "$zip" ]; then
  mkdir -p "$(dirname "$zip")"
  curl -fsSL -o "$zip" "https://github.com/electron/electron/releases/download/v$ELECTRON_VERSION/electron-v$ELECTRON_VERSION-win32-x64.zip"
fi
echo "$ELECTRON_SHA256  $zip" | sha256sum -c - >/dev/null || { echo "the Electron archive does not match the pinned SHA-256" >&2; exit 1; }
[ -f "$root/net/bin/witmesh-net-windows-amd64.exe" ] || sh "$root/net/build.sh"
# Speech: the wizard brings the engine and the model, so talking to the agent needs no setup. The engine is built by
# speech.sh; the model is the one WitBox uses (whisper large-v3-turbo, q5_0), given by WITMESH_SPEECH_MODEL.
model="${WITMESH_SPEECH_MODEL:-$HOME/claude_agent/data/models/ggml-large-v3-turbo-q5_0.bin}"
[ -f "$model" ] || { echo "the speech model is missing: set WITMESH_SPEECH_MODEL to a whisper ggml model" >&2; exit 1; }
[ -f "$root/vendor/whisper/win/whisper-server.exe" ] || sh "$here/speech.sh"
# WitMesh Live (live/core): the tool that lets the agent work on the screen. Built for Windows with cargo; it needs
# WebView2Loader.dll beside it (from the webview2-com-sys crate, as in WitBox's live/build.sh).
live="$root/live/core/target/x86_64-pc-windows-gnu/release/witmesh-live.exe"
[ -f "$live" ] || sh "$root/live/build.sh"
# The agent's voice (core/tts.mjs): WitBox's voices Jonathan and Shira with their Python, prepared by voice.sh.
[ -f "$root/vendor/tts/win/py/python.exe" ] || sh "$here/voice.sh"
[ -f "$root/vendor/tts/bundle/onnx/vocoder.onnx" ] || { echo "the voice bundle is missing: vendor/tts/bundle (see docs/VOICE.md)" >&2; exit 1; }
loader="$(ls -d "${CARGO_HOME:-$HOME/.cargo}"/registry/src/*/webview2-com-sys-*/x64/WebView2Loader.dll | tail -1)"
[ -f "$loader" ] || { echo "WebView2Loader.dll was not found in the cargo registry" >&2; exit 1; }

rm -rf "$work"; mkdir -p "$stage" "$work/wine"
unzip -q "$zip" -d "$stage"
mv "$stage/electron.exe" "$stage/WitMesh.exe"
rm -f "$stage/resources/default_app.asar"

# the program's own icon, name and version, in place of the runtime's
python3 "$here/res/unsign.py" "$stage/WitMesh.exe"
(cd "$here/res" \
  && x86_64-w64-mingw32-windres -DVER_COMMA="$(echo "$version" | tr . ,)" -DVER_STR="\\\"$version\\\"" -O coff -o "$work/res.o" app.rc \
  && printf 'int DllMainCRTStartup(void *a, unsigned b, void *c) { return 1; }\n' > "$work/stub.c" \
  && x86_64-w64-mingw32-gcc -shared -nostdlib -Wl,-e,DllMainCRTStartup -o "$work/res.dll" "$work/stub.c" "$work/res.o" \
  && x86_64-w64-mingw32-gcc -O1 -municode -o "$work/setres.exe" setres.c)
(cd "$work" && WINEPREFIX="$work/wine" WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=d" DISPLAY= wine setres.exe stage/WitMesh.exe res.dll)
WINEPREFIX="$work/wine" wineserver -k 2>/dev/null || true

app="$stage/resources/app"; mkdir -p "$app/net/bin"
cp -r "$root/app" "$root/bin" "$root/core" "$root/ui" "$app/"
cp "$root/package.json" "$app/"
cp "$root/net/bin/witmesh-net-windows-amd64.exe" "$app/net/bin/"
mkdir -p "$app/speech" "$app/live"
cp "$root/vendor/whisper/win/whisper-server.exe" "$root/vendor/whisper/win/whisper-cli.exe" "$model" "$app/speech/"
cp "$live" "$loader" "$app/live/"; x86_64-w64-mingw32-strip "$app/live/witmesh-live.exe"
mkdir -p "$app/tts"; cp -r "$root/vendor/tts/win/py" "$root/vendor/tts/bundle" "$app/tts/"
cp "$here/witmesh.ico" "$stage/"
printf '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%%~dp0WitMesh.exe" "%%~dp0resources\\app\\bin\\witmesh.mjs" %%*\r\n' > "$stage/witmesh.cmd"

(cd "$here" && makensis -V2 -INPUTCHARSET UTF8 -DVERSION="$version" -DSTAGE="$stage" -DOUT="$out" witmesh.nsi)
rm -rf "$work"
echo "$out: $(du -h "$out" | cut -f1)  sha256 $(sha256sum "$out" | cut -d' ' -f1)"
