#!/usr/bin/env bash
# Builds the website and deploys it to Cloudflare as static files (site/wrangler.jsonc), at `domain`, or
# at https://typeset.<your subdomain>.workers.dev without one.
#   npx wrangler@4 login          once, to sign in
#   scripts/deploy.sh [domain]
set -euo pipefail
cd "$(dirname "$0")/.."
# without the test hooks
scripts/build-wasm.sh >/dev/null
scripts/site.sh
cd site && exec npx --yes wrangler@4 deploy ${1:+--domain "$1"}
