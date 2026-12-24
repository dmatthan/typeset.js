#!/usr/bin/env bash
# Installs what the checks and tests need: the Rust toolchain (rust-toolchain.toml), the
# wasm-bindgen CLI, cargo-machete, the npm packages, Playwright's browsers and the pre-commit hook.
# Builds the engine for the browser. Can be run again after an update.
#   scripts/setup.sh
set -euo pipefail
cd "$(dirname "$0")/.."
step() { printf '== %s\n' "$*"; }
note() { printf 'note: %s\n' "$*" >&2; }
needs() { command -v "$1" >/dev/null || { echo "$1 not found: $2" >&2; exit 1; }; }

needs rustup "install it from https://rustup.rs"
needs npm "install Node.js $(cat .node-version) or later from https://nodejs.org"

step "Rust toolchain";                  rustup toolchain install
want="$(scripts/bindgen-version.sh)"
# cargo's own folder may not be on the PATH
bindgen="$(command -v wasm-bindgen || echo "${CARGO_HOME:-$HOME/.cargo}/bin/wasm-bindgen")"
if [[ "$("$bindgen" --version 2>/dev/null | awk '{print $2}')" != "$want" ]]; then
  step "wasm-bindgen $want";            cargo install -q wasm-bindgen-cli --version "$want" --locked
fi
if ! cargo machete --version >/dev/null 2>&1; then
  step "cargo-machete";                 cargo install -q cargo-machete --locked
fi
step "npm packages";                    npm --prefix app ci
step "engine";                          TYPESET_TEST_HOOKS=1 scripts/build-wasm.sh >/dev/null
step "Playwright's browsers";           npx --prefix app playwright install chromium firefox
step "pre-commit hook";                 git config core.hooksPath scripts/hooks
command -v python3 >/dev/null || note "python3 not found: the package's browser tests serve their files with it"
command -v wasm-opt >/dev/null || note "wasm-opt (binaryen) not found: the engine will be larger"
step "done: scripts/lint.sh and scripts/check.sh run the checks"
