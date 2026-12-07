#!/usr/bin/env bash

set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
crate_dir="$repo_root/wasm"
out_dir="$repo_root/packages/core/src/wasm-bindgen"
target_dir="$crate_dir/target/wasm32-unknown-unknown"

mode="${1:-release}"
if (( $# > 1 )) || [[ "$mode" != "release" && "$mode" != "check" ]]; then
	echo "usage: $0 [release|check]" >&2
	exit 2
fi

# Panic locations include paths into the toolchain and dependency sources.
rust_sysroot="$(rustc --print sysroot)"
rust_flags=(
	"--remap-path-prefix=$rust_sysroot=/rust"
	"--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo"
)

cd "$crate_dir"
CARGO_ENCODED_RUSTFLAGS="$(IFS=$'\x1f'; printf '%s' "${rust_flags[*]}")" \
	cargo build --locked --target wasm32-unknown-unknown --release

generated_dir="$(mktemp -d)"
trap 'rm -rf "$generated_dir"' EXIT
wasm-bindgen \
	"$target_dir/release/cantraceviewer_wasm.wasm" \
	--target web \
	--typescript \
	--out-dir "$generated_dir" \
	--out-name cantraceviewer

wasm_path="$generated_dir/cantraceviewer_bg.wasm"
wasm-opt \
	"$wasm_path" \
	-Oz \
	--enable-bulk-memory \
	--enable-bulk-memory-opt \
	--enable-nontrapping-float-to-int \
	-o "$wasm_path.optimized"
mv "$wasm_path.optimized" "$wasm_path"

if [[ "$mode" == "check" ]]; then
	if ! diff -qr "$out_dir" "$generated_dir"; then
		echo "Regenerate the WASM bundle with bun run wasm:build:release" >&2
		exit 1
	fi
else
	mkdir -p "$out_dir"
	cp "$generated_dir"/* "$out_dir/"
fi
