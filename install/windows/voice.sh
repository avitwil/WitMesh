#!/bin/sh
# Prepares the agent's voice for the Windows wizard: WitBox's BlueTTS voices (core/tts.mjs, core/tts_server.py).
#   vendor/tts/win/py     Python for Windows (the embeddable package from python.org) with the packages the voices
#                         need, each at the exact version written in voice.pins
#   vendor/tts/bundle     the models and the voices; made by hand from WitBox's bundle (see docs/VOICE.md)
# Everything fetched is a fixed version; the Python archive is checked against the SHA-256 written here, and every
# package against voice.lock (a package that differs from the one recorded there stops the build).
# To move to another Python: change PY_VER and PY_SHA256, delete voice.lock, run, and review the new voice.lock.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../.." && pwd)"
PY_VER=3.14.11; PY_SHA256="${WITMESH_PY_SHA256:-52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964}"
PY_MM="${PY_VER%.*}"; PY_TAG="$(echo "$PY_MM" | tr -d .)"   # 3.14 and 314
out="$root/vendor/tts/win"; dl="$root/vendor/tts/dl"; wheels="$dl/wheels-$PY_MM"; mkdir -p "$wheels"
zip="$dl/python-$PY_VER-embed-amd64.zip"
[ -f "$zip" ] || curl -fL --retry 3 -o "$zip" "https://www.python.org/ftp/python/$PY_VER/python-$PY_VER-embed-amd64.zip"
echo "$PY_SHA256  $zip" | sha256sum -c - >/dev/null || { echo "the Python archive does not match the pinned SHA-256: $(sha256sum "$zip")" >&2; exit 1; }
python3 -m pip download -q --only-binary=:all: --platform win_amd64 --python-version "$PY_MM" --implementation cp --abi "cp$PY_TAG" --abi abi3 --abi none \
  -c "$here/voice.pins" -d "$wheels" "blue-onnx==3.1.0" "renikud-plus==0.6.0" "polyg2p==0.1.0" "onnxruntime==1.29.0" "soundfile>=0.13.1"
if [ -f "$here/voice.lock" ]; then (cd "$wheels" && sha256sum -c --quiet "$here/voice.lock") || { echo "a voice package does not match voice.lock" >&2; exit 1; }
  [ "$(ls "$wheels"/*.whl | wc -l)" = "$(wc -l < "$here/voice.lock")" ] || { echo "the voice packages are not the ones in voice.lock" >&2; exit 1; }; fi
rm -rf "$out"; mkdir -p "$out/py/Lib/site-packages"
unzip -q "$zip" -d "$out/py"
for w in "$wheels"/*.whl; do unzip -q -o "$w" -d "$out/py/Lib/site-packages"; done
# the embeddable Python looks only where this file says
printf 'python%s.zip\r\n.\r\nLib\\site-packages\r\nimport site\r\n' "$PY_TAG" > "$out/py/python$PY_TAG._pth"
find "$out/py" -name '__pycache__' -type d -prune -exec rm -rf {} +
(cd "$wheels" && sha256sum *.whl) > "$here/voice.lock"   # what went in, for the record
du -sh "$out/py"
