#!/usr/bin/env bash
# The fast gate: what keeps the code from drifting. Each check is quiet when it passes and
# prints its whole report when it fails. Run by the pre-commit hook (scripts/hooks/pre-commit)
# and by scripts/check.sh; scripts/setup.sh installs the hook and what the gate needs.
#   scripts/lint.sh          everything
#   scripts/lint.sh --staged only what the staged files touch (the hook)
set -euo pipefail
cd "$(dirname "$0")/.."
mode="${1:-}"
step() { printf '== %s\n' "$*"; }
touched() { [[ "$mode" != --staged ]] || git diff --cached --name-only | grep -qE "$1"; }
# a check, quiet when it passes; when it fails, what it said, the command that mends it (`mend`,
# where there is one), and the gate stops
quiet() { local out; if ! out=$("$@" 2>&1); then printf '%s\n' "$out"; [[ -z "${mend:-}" ]] || echo "To mend it: $mend"; exit 1; fi; }
needs() { [[ -e "$1" ]] || { echo "$1 is missing: $2" >&2; exit 1; }; }

needs app/node_modules "run scripts/setup.sh"

# the checks read the files as they are on disk, so what is staged must be the same
if [[ "$mode" == --staged ]]; then
  both=$(comm -12 <(git diff --cached --name-only | sort) <(git diff --name-only | sort))
  if [[ -n "$both" ]]; then
    printf 'Staged, then changed again: stage the rest too (git add), or set it aside.\n%s\n' "$both" >&2; exit 1
  fi
fi

step "shape: file sizes, comments, versions, head leading, fonts, patterns"; quiet node scripts/rules.mjs
if touched '^scripts/'; then
  step "scripts: their own tests";                      quiet node --test 'scripts/*.test.mjs'
fi
# words of your own never to be committed (a name, a path): one extended regex a line, in
# .private/guard, which git ignores
if [[ -s .private/guard ]]; then
  step "none of your own words (.private/guard)"
  if [[ "$mode" == --staged ]]; then list() { git diff --cached --name-only --diff-filter=ACMR; }; else list() { git ls-files; }; fi
  if list | grep -v '^\.gitignore$' | xargs -r grep -IliE -f .private/guard --; then echo "words from .private/guard are in the files above" >&2; exit 1; fi
fi
step "no copied code (jscpd)";                          quiet npx --prefix app jscpd --config .jscpd.json
if touched '\.(ts|js|mjs|svelte|css)$'; then
  step "format: TypeScript, JavaScript, Svelte, CSS";   mend="npm --prefix app run format" quiet npm --prefix app run -s format:check
fi
if touched '^app/'; then
  needs app/src/core/pkg/typeset_wasm.js "the engine for the browser: run scripts/build-wasm.sh"
  step "reader: types";                                    quiet npm --prefix app run -s check
  step "reader: unit tests";                               quiet npm --prefix app run -s test:unit
  step "reader: nothing unused (knip)";                    quiet npx --prefix app knip --no-progress --directory app
  # the layers import one way (app/.dependency-cruiser.mjs; `npm --prefix app run graph` draws them)
  step "reader: layers (dependency-cruiser)";              quiet npm --prefix app run -s layers
  # every module says what it is, first thing (scripts/map.mjs prints them all: the map)
  step "reader: every module says what it is";             quiet node scripts/map.mjs --check
fi
if touched '^(packages|app|site)/'; then
  # no promise left unhandled, no function past 30 branches (app/eslint.config.js)
  step "the reader, the elements, the site: defects (ESLint)"; quiet npm --prefix app run -s lint
  step "typeset.js: its types, as a site uses them";    quiet npx --prefix app tsc --noEmit --strict --skipLibCheck --target es2022 --lib es2022,dom --module esnext --moduleResolution bundler packages/typeset.js/types.check.ts
  step "typeset.js: its types in React";                quiet npx --prefix app tsc -p app/tsconfig.react.json
  # the package's elements and the site's scripts (scripts/shipped.mjs)
  step "the elements and the site: types";              quiet npx --prefix app tsc -p app/tsconfig.published.json
fi
if touched '(\.rs|Cargo\.toml|Cargo\.lock)$'; then
  step "rust: formatted";                               mend="cargo fmt --all" quiet cargo fmt --all -- --check
  cargo machete --version >/dev/null 2>&1 || { echo "cargo-machete is missing: run scripts/setup.sh" >&2; exit 1; }
  step "rust: no unused dependency (cargo-machete)";    quiet cargo machete
  step "rust: clippy, warnings as errors";              quiet cargo clippy -q --workspace --all-targets -- -D warnings
fi
