#!/usr/bin/env bash
# Every gate in one run. Exits non-zero on the first failure.
#   scripts/check.sh          crates, frontend types, Playwright, press numbers
#   scripts/check.sh --slow   also the browser tests with the CPU slowed 4× (as CI's runners
#                             are): what depends on timing fails here, not after a push
set -euo pipefail
cd "$(dirname "$0")/.."
step() { printf '\n== %s\n' "$*"; }

step "cargo test";              cargo test -q
step "wasm";                    TYPESET_TEST_HOOKS=1 scripts/build-wasm.sh >/dev/null
step "lint (scripts/lint.sh)";   scripts/lint.sh
# (the projects CI runs: the dev build, the production build, the service, the package)
step "playwright";              (cd app && npm test -- --reporter=line)
# the press's numbers on a long novel
step "press: middlemarch.epub"; cargo run -q --release -p typeset-engine --example setbook -- bench/fixtures/middlemarch.epub 20 610 23 | tail -2
if [[ " $* " == *" --slow "* ]]; then
  step "playwright, the CPU slowed 4×";   (cd app && npm run -s test:slow -- --reporter=line)
fi
step "all gates passed"
