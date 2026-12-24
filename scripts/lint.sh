#!/usr/bin/env bash
# The fast checks: rules, formatting, types, lint and unit tests. CI runs them, and the pre-commit
# hook (scripts/hooks/pre-commit) runs those that apply to the staged files. A check prints its
# output only when it fails.
#   scripts/lint.sh            all of them
#   scripts/lint.sh --staged   those for the staged files
set -euo pipefail
cd "$(dirname "$0")/.."
mode="${1:-}"
step() { printf '== %s\n' "$*"; }
touched() { [[ "$mode" != --staged ]] || git diff --cached --name-only | grep -qE "$1"; }
# Runs a check silently. On failure prints its output and, if `fix` is set, the command that fixes
# it, then exits.
quiet() { local out; if ! out=$("$@" 2>&1); then printf '%s\n' "$out"; [[ -z "${fix:-}" ]] || echo "To fix: $fix"; exit 1; fi; }
needs() { [[ -e "$1" ]] || { echo "$2" >&2; exit 1; }; }

needs app/node_modules "npm packages not installed: run scripts/setup.sh"

# The checks read the files on disk, so these must be the same as the staged ones.
if [[ "$mode" == --staged ]]; then
  both=$(comm -12 <(git diff --cached --name-only | sort) <(git diff --name-only | sort))
  if [[ -n "$both" ]]; then
    printf 'These files have unstaged changes on top of staged ones. Stage or stash them:\n%s\n' "$both" >&2; exit 1
  fi
fi

step "rules (scripts/rules.mjs)";              quiet node scripts/rules.mjs
if touched '^scripts/'; then
  step "scripts: unit tests";                  quiet node --test 'scripts/*.test.mjs'
fi
step "copied code (jscpd)";                    quiet npx --prefix app jscpd --config .jscpd.json
if touched '\.(ts|js|mjs|svelte|css)$'; then
  step "formatting (Prettier)";                fix="npm --prefix app run format" quiet npm --prefix app run -s format:check
fi
if touched '^app/'; then
  needs app/src/core/pkg/typeset_wasm.js "engine not built: run scripts/build-wasm.sh"
  step "reader: types";                        quiet npm --prefix app run -s check
  step "reader: unit tests";                   quiet npm --prefix app run -s test:unit
  step "reader: unused code (knip)";           quiet npx --prefix app knip --no-progress --directory app
  step "reader: layers (dependency-cruiser)";  quiet npm --prefix app run -s layers
  step "reader: every module has an opening comment"; quiet node scripts/map.mjs --check
fi
if touched '^(packages|app|site)/'; then
  step "ESLint";                               quiet npm --prefix app run -s lint
  step "package and site: types";              quiet npx --prefix app tsc -p app/tsconfig.published.json
  step "package: type declarations";           quiet npx --prefix app tsc -p app/tsconfig.types.json
fi
if touched '(\.rs|Cargo\.toml|Cargo\.lock)$'; then
  step "crates: formatting (rustfmt)";         fix="cargo fmt --all" quiet cargo fmt --all -- --check
  cargo machete --version >/dev/null 2>&1 || { echo "cargo-machete not installed: run scripts/setup.sh" >&2; exit 1; }
  step "crates: unused dependencies (cargo-machete)"; quiet cargo machete
  step "crates: clippy";                       quiet cargo clippy -q --workspace --all-targets -- -D warnings
fi
