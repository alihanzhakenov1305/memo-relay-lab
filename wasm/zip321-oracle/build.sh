#!/bin/sh
set -eu
cd "$(dirname "$0")"
# Use Cargo's unit separator so checkout and toolchain paths may contain spaces.
sep=$(printf '\037')
cargo_home=${CARGO_HOME:-$HOME/.cargo}
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$(pwd -P)=oracle${sep}--remap-path-prefix=$cargo_home/registry/src=deps${sep}--remap-path-prefix=$(rustc --print sysroot)=toolchain"
cargo build --release --locked --target wasm32-unknown-unknown
wasm-bindgen --target web --remove-name-section --remove-producers-section --out-dir pkg \
  "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/zip321_oracle.wasm"
python3 check-paths.py --normalize-stdlib
wc -c pkg/zip321_oracle_bg.wasm
