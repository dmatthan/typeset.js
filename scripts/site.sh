#!/usr/bin/env bash
# volumen.page, built into site/dist: the reader as the package has it (app/, the engine built
# first: scripts/build-wasm.sh), and the site's own pages (site/public) beside it.
#   scripts/site.sh
set -euo pipefail
cd "$(dirname "$0")/.."
(cd app && npx vite build --outDir ../site/dist --logLevel warn)
cp -r site/public/. site/dist/
