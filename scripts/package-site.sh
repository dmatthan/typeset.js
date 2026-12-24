#!/usr/bin/env bash
# The site the package's browser tests run on, in app/package-site: the reader copied in by the
# package's own command, the examples, two books, and the package itself at /pkg/typeset.js/.
set -euo pipefail
cd "$(dirname "$0")/.."
(cd app && npx vite build --logLevel warn)
site=app/package-site
rm -rf $site
mkdir -p $site/books $site/pkg
(cd app && node ../packages/typeset.js/bin/typeset.mjs package-site/typeset >/dev/null)
cp -r packages/typeset.js $site/pkg/
cp examples/blog/index.html $site/
cp -r examples/library $site/
cp site/public/sample.epub $site/books/meditations.epub
cp bench/fixtures/tables.epub $site/books/
