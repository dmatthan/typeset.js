#!/usr/bin/env bash
# Builds the website into site/dist: the reader (app/) and the site's own pages (site/public). Needs the
# engine built (scripts/build-wasm.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
(cd app && npx vite build --outDir ../site/dist --logLevel warn)
cp -r site/public/. site/dist/
