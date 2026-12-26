#!/bin/sh
# Prepares the agent's voice for the Windows wizard: WitBox's BlueTTS voices (core/tts.mjs, core/tts_server.py).
#   vendor/tts/win/py     Python 3.12 for Windows (the embeddable package from python.org) with the same packages, at
#                         the same versions, that WitBox's installer puts beside its voices
#   vendor/tts/bundle     the models and the voices; made by hand from WitBox's bundle (see docs/VOICE.md)
# Everything fetched is a fixed version; the Python archive is checked against the SHA-256 written here.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../.." && pwd)"
PY_VER=3.12.10; PY_SHA256="${WITMESH_PY_SHA256:-4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3}"
out="$root/vendor/tts/win"; dl="$root/vendor/tts/dl"; mkdir -p "$dl/wheels"
zip="$dl/python-$PY_VER-embed-amd64.zip"
[ -f "$zip" ] || curl -fL --retry 3 -o "$zip" "https://www.python.org/ftp/python/$PY_VER/python-$PY_VER-embed-amd64.zip"
echo "$PY_SHA256  $zip" | sha256sum -c - >/dev/null || { echo "the Python archive does not match the pinned SHA-256: $(sha256sum "$zip")" >&2; exit 1; }
python3 -m pip download -q --only-binary=:all: --platform win_amd64 --python-version 3.12 --implementation cp --abi cp312 --abi abi3 --abi none \
  -d "$dl/wheels" "blue-onnx==3.1.0" "renikud-plus==0.6.0" "polyg2p==0.1.0" "onnxruntime==1.29.0" "soundfile>=0.13.1"
rm -rf "$out"; mkdir -p "$out/py/Lib/site-packages"
unzip -q "$zip" -d "$out/py"
for w in "$dl"/wheels/*.whl; do unzip -q -o "$w" -d "$out/py/Lib/site-packages"; done
# the embeddable Python looks only where this file says
printf 'python312.zip\r\n.\r\nLib\\site-packages\r\nimport site\r\n' > "$out/py/python312._pth"
find "$out/py" -name '__pycache__' -type d -prune -exec rm -rf {} +
(cd "$dl/wheels" && sha256sum *.whl) > "$here/voice.lock"   # what went in, for the record
du -sh "$out/py"
