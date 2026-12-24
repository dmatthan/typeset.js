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

The [package README](packages/typeset.js/README.md) documents the elements, their attributes, events
and methods, and how to serve the reader from your site. [volumen.page](https://volumen.page) has a
demo, and a [guide](https://volumen.page/guide) to adding a book to a site without npm.

## Repository

| Path | |
| --- | --- |
| `crates/model` | Document model: sections, blocks, style runs, stable block keys |
| `crates/ingest` | Reads EPUB 2 and 3 (including publisher CSS), Word, Markdown and plain text |
| `crates/press` | Typesetting: shaping (HarfRust), line breaking, hyphenation, columns |
| `crates/engine` | The API the reader calls: layout, search, note anchoring, EPUB CFIs |
| `crates/wasm` | WebAssembly bindings for the engine (wasm-bindgen) |
| `app` | The reader (Svelte, TypeScript) |
| `assets` | Fonts, hyphenation patterns and shadow images loaded by the reader |
| `packages/typeset.js` | The npm package: custom elements, types and the `npx typeset.js` command |
| `examples` | Example pages: a chapter in a page, and a library |
| `site` | The website, volumen.page |
| `scripts` | Build scripts and checks |
| `bench` | Benchmarks and test books |

[ARCHITECTURE.md](ARCHITECTURE.md) describes how these parts work together.

## Development

With [rustup](https://rustup.rs) and Node installed:

```sh
scripts/setup.sh           # install the toolchains and dependencies, and build the engine
npm --prefix app run dev   # start the development server
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, build and test commands, conventions, and the
process for issues and pull requests. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

MIT. The fonts are under the SIL Open Font License (`assets/fonts/*-OFL.txt`), and the hyphenation
patterns under the MIT licence of [hypher](https://crates.io/crates/hypher)
(`assets/hyph/LICENSE-hypher-MIT`). The sample book, *Meditations* (tr. George Long), is a public
domain edition from [Standard Ebooks](https://standardebooks.org). The test books are in the public
domain or were made for this repository; [`bench/fixtures`](bench/fixtures/README.md) lists their
sources.
