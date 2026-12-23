#!/usr/bin/env bash
# The site on Cloudflare, as static files (site/wrangler.jsonc): at a domain of your own, else
# at https://typeset.<your subdomain>.workers.dev. Static files are free there, and run no code.
#   npx wrangler@4 login          once (opens Cloudflare in the browser)
#   scripts/deploy.sh [domain]
set -euo pipefail
cd "$(dirname "$0")/.."
# (the engine as it ships: one built for the tests carries their hooks)
scripts/build-wasm.sh >/dev/null
scripts/site.sh
cd site && exec npx --yes wrangler@4 deploy ${1:+--domain "$1"}
