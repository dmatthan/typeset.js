#!/usr/bin/env bash
# Builds the engine for the browser and writes it and its JavaScript bindings to app/src/core/pkg.
# With TYPESET_TEST_HOOKS=1 the build has the functions that the browser tests call to make the
# engine fail. Release builds do not have them.
set -euo pipefail
cd "$(dirname "$0")/.."
BINDGEN="$(command -v wasm-bindgen || echo "${CARGO_HOME:-$HOME/.cargo}/bin/wasm-bindgen")"
want="$(scripts/bindgen-version.sh)"
have="$("$BINDGEN" --version 2>/dev/null | awk '{print $2}' || true)"
if [[ "$have" != "$want" ]]; then
  echo "wasm-bindgen $want is needed; found ${have:-none}. Install it: cargo install wasm-bindgen-cli --version $want --locked" >&2
  exit 1
fi
features=(--features "")
[[ "${TYPESET_TEST_HOOKS:-}" == 1 ]] && features=(--features test-hooks)
cargo build --profile wasm --target wasm32-unknown-unknown -p typeset-wasm "${features[@]}"
"$BINDGEN" --target web --out-dir app/src/core/pkg "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/wasm/typeset_wasm.wasm"
# The --enable flags are the features that Rust's wasm32 target turns on; older versions of wasm-opt
# need them listed. -ocimfs limits inlining: without it some functions grew to 180 KB, and Chrome
# compiles a function whole before it runs.
if command -v wasm-opt >/dev/null; then
  wasm-opt -O3 -ocimfs 200 --reorder-functions --enable-bulk-memory --enable-multivalue --enable-mutable-globals --enable-nontrapping-float-to-int \
    --enable-reference-types --enable-sign-ext -o app/src/core/pkg/typeset_wasm_bg.wasm app/src/core/pkg/typeset_wasm_bg.wasm
fi
ls -la app/src/core/pkg/typeset_wasm_bg.wasm
