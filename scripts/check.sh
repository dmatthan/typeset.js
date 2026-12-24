#!/usr/bin/env bash
# The crates' tests, the fast checks (scripts/lint.sh) and the browser tests in Chromium. Stops at
# the first failure. CI also runs the browser tests in Firefox and WebKit.
set -euo pipefail
cd "$(dirname "$0")/.."
step() { printf '\n== %s\n' "$*"; }

step "crates: tests";    cargo test -q
step "engine";           TYPESET_TEST_HOOKS=1 scripts/build-wasm.sh >/dev/null
step "fast checks";      scripts/lint.sh
step "browser tests";    npm --prefix app test -- --reporter=line
step "all checks passed"
