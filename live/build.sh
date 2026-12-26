#!/bin/sh
# Builds WitMesh Live (live/core), the tool that lets the agent work on the screen, for Linux and for Windows.
#   live/core/target/release/witmesh-live                              (WitMesh finds it there when run from source)
#   live/core/target/x86_64-pc-windows-gnu/release/witmesh-live.exe    (install/windows/build.sh puts it in the wizard)
# Needs: rustup's toolchain with the x86_64-pc-windows-gnu target, mingw-w64, and (for Linux) the libatspi, GTK 3 and
# WebKitGTK development packages. The builder's own folders are kept out of the programs.
set -eu
cd "$(dirname "$0")/core"
export PATH="$HOME/.cargo/bin:$PATH"
CH="${CARGO_HOME:-$HOME/.cargo}"
REMAP="--remap-path-prefix=$CH=cargo --remap-path-prefix=$PWD=witmesh-live --remap-path-prefix=$(rustc --print sysroot)=rust --remap-path-prefix=$HOME=~"
HOST="$(rustc -vV | awk '/^host:/{print $2}')"
export "CARGO_TARGET_$(echo "$HOST" | tr 'a-z-' 'A-Z_')_RUSTFLAGS=$REMAP"
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS="$REMAP"
unset WITMESH_LIVE_URL
cargo build --release
cargo build --release --target x86_64-pc-windows-gnu
ls -la target/release/witmesh-live target/x86_64-pc-windows-gnu/release/witmesh-live.exe
