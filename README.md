# typeset.js

[![npm](https://img.shields.io/npm/v/typeset.js)](https://www.npmjs.com/package/typeset.js)
[![license](https://img.shields.io/npm/l/typeset.js)](LICENSE)

A malleable e-reader for any web page: EPUB, Word (`.docx`) and Markdown files are typeset into a reflowable reader view, accessible from your domain. Set custom flags and embed it any way you want. Enable what features you need. Supports highlights, bookmarks, Ctrl-F find and beautiful themes out of the box.

```sh
npm install typeset.js && npx typeset.js public/typeset
```

```html
<script type="module" src="/typeset/typeset.js"></script>
<typeset-book src="/books/book.epub"></typeset-book>
```

The package's [README](packages/typeset.js) is the reference: the elements, their
attributes, events and methods, and serving it from your own site.

[volumen.page](https://volumen.page) shows it at work, and has a
[guide](https://volumen.page/guide) for those who don't write code.

## Layout

| Path | |
| --- | --- |
| `crates/model` | Document model: sections, blocks, style runs, stable block keys |
| `crates/ingest` | Book files: reads EPUB 2 and 3 (with publisher CSS), Word, Markdown, plain text; writes EPUB 3 |
| `crates/press` | Typesetting: shaping (HarfRust), paragraph breaking, hyphenation, columns |
| `crates/engine` | One API over the above: layout cache, find, note anchoring |
| `crates/wasm` | The engine for the browser (wasm-bindgen) |
| `app` | The reader (Svelte); the engine runs in a worker |
| `assets` | What the reader loads beside its code: fonts, hyphenation patterns, shadows |
| `packages/typeset.js` | The npm package: the elements (`src/`), their types, and `npx typeset.js`, which puts the reader in a site |
| `examples` | A chapter on a blog, a library from a list |
| `site` | volumen.page: static pages with the reader on them |
| `scripts` | Build, deploy, and the checks every change passes |
| `bench` | Measurements (speed, memory, fidelity: [CONTRIBUTING](CONTRIBUTING.md#measurements) lists them) and the test books |

## Build

To work on it, `scripts/setup.sh` does all this at once ([CONTRIBUTING.md](CONTRIBUTING.md)). By
hand: Rust as `rust-toolchain.toml` pins it (rustup installs it on first use), Node as
`.node-version` says (mise reads it), and `wasm-bindgen-cli` at the version in `Cargo.lock`
(`scripts/build-wasm.sh` names it, and the install command, if another is installed).
Binaryen's `wasm-opt` makes the engine its released size; without it the build works, larger.

```sh
scripts/build-wasm.sh                 # engine → app/src/core/pkg, as released
npm --prefix app install
npm --prefix app run dev              # http://localhost:5193/embed.html#src=/@fs/<full path of a book in this folder>
npm --prefix app run build            # the package's reader → packages/typeset.js/reader
scripts/site.sh                       # volumen.page → site/dist
cargo test                            # crates
cargo run -p typeset-ingest --example dump -- book.epub   # what a file imports as
```

## Releases

One version covers the npm package and `typeset.js.zip`. It is kept in
`packages/typeset.js/package.json`.

1. A pull request `chore(repo): release X.Y.Z` raises the version and writes the changelog
   (`npx git-cliff@2 --tag vX.Y.Z -o CHANGELOG.md`).
2. Once it is merged and CI has passed on `main`, tag that commit:

```sh
git tag -a vX.Y.Z -m vX.Y.Z && git push origin vX.Y.Z
npm stage list typeset.js && npm stage approve <id>   # the staged package made public, with a second factor
```

The tag builds the zip, attached to a release with notes from the commits
(`.github/workflows/release.yml`), and builds, tests and stages the package on npm
(`.github/workflows/npm.yml`, npm's trusted publisher: no token is kept). Both first check
that the tag names the version and that CI passed on its commit
(`.github/actions/release-gate`).

## The site

`scripts/deploy.sh [domain]` builds volumen.page and puts it on Cloudflare as static files.
`site/dist` can be served by any other host the same way; `site/public/_headers` and
`_redirects` say what headers and redirects it expects.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md): setup, the issue and pull request flow, conventions and
checks. [ARCHITECTURE.md](ARCHITECTURE.md): how the parts fit. Security reports:
[SECURITY.md](SECURITY.md).

## License

MIT. Fonts: SIL Open Font License (`assets/fonts/*-OFL.txt`). The sample book is
*Meditations* (tr. George Long) from [Standard Ebooks](https://standardebooks.org), public
domain. The test books in `bench/fixtures` are public domain too, from Project Gutenberg
and Standard Ebooks; the rest there are written by the scripts beside them.
