#!/usr/bin/env bash
# Prints the version of the wasm-bindgen crate in Cargo.lock. The wasm-bindgen CLI must have the same.
set -euo pipefail
cd "$(dirname "$0")/.."
sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"$/\1/p;}' Cargo.lock
