#!/bin/sh
# Builds the speech engine the Windows wizard installs: whisper.cpp's whisper-server (it stays loaded, so a sentence
# is recognised without loading the model again) and whisper-cli (the fallback), each as ONE static program (AVX2, no
# OpenMP), cross-built with mingw-w64, so it needs nothing that is not already in Windows (the ready-made builds of
# whisper.cpp need the Visual C++ runtime, which many computers do not have). The recipe is WitBox's
# (live/win-setup/whisper.sh), and so is the version, v1.9.6.  → vendor/whisper/win/whisper-server.exe, whisper-cli.exe
# Needs: git, cmake, mingw-w64 with g++.  whisper.cpp is MIT licensed.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../.." && pwd)"; VER=v1.9.6
src="${WITMESH_WHISPER_SRC:-$root/vendor/whisper/src}"; build="$root/vendor/whisper/build-win"; out="$root/vendor/whisper/win"
[ -f "$src/CMakeLists.txt" ] || git clone --depth 1 --branch $VER https://github.com/ggml-org/whisper.cpp "$src"
MAP="-ffile-prefix-map=$src=whisper.cpp"   # keep the builder's folders out of the program
cmake -S "$src" -B "$build" -DCMAKE_TOOLCHAIN_FILE="$here/mingw.cmake" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
  -DGGML_NATIVE=OFF -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_BMI2=ON -DGGML_OPENMP=OFF -DGGML_STATIC=ON \
  -DCMAKE_C_FLAGS="$MAP" -DCMAKE_CXX_FLAGS="$MAP" -DCMAKE_EXE_LINKER_FLAGS=-static >/dev/null
cmake --build "$build" --target whisper-cli whisper-server -j"$(nproc)" >/dev/null
mkdir -p "$out"
for f in whisper-cli.exe whisper-server.exe; do cp "$build/bin/$f" "$out/"; x86_64-w64-mingw32-strip "$out/$f"; done
ls -la "$out"
