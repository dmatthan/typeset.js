# Architecture

typeset.js has three parts: an engine in Rust, which reads books and lays out their text; a reader
in Svelte, which displays them and handles input; and an npm package of custom elements, which puts
the reader on a page in an iframe.

## Engine

The crates are in `crates/`:

| Crate | |
| --- | --- |
| `ingest` | Converts EPUB, Word, Markdown and plain text to the document model, and writes a book as an EPUB |
| `model` | The document model. A book is a list of sections, and a section a list of blocks. A block is plain text with style runs and a key, which is derived from its place in the source |
| `press` | Shapes and measures the text, breaks paragraphs into lines (Knuth–Plass, with hanging punctuation), and fills columns with whole rows. The result is a table of lines, each with its position and the range of the block it shows |
| `engine` | The interface to the other crates: layout, search, finding notes again in a changed text, and conversion to and from EPUB CFIs (`cfi.rs`) |
| `wasm` | The engine's WebAssembly bindings |

Highlights, notes and reading positions refer to block keys. For an EPUB, the model also records
where the text of each block is in the book's files (`Source`), from which CFIs are computed.

## Reader

The reader is in `app/`. Its page is `app/embed.html`, which is loaded in an iframe and has its own
content security policy. It displays one book. The code in `app/src` has three layers:

| Folder | |
| --- | --- |
| `core/` | The platform: the interface to the engine (`Core`), storage, and browser features |
| `reader/` | Layout, rendering, page turning, highlights and search |
| `ui/` | The Svelte components. They display state and call `reader/` and `core/` |

`core/` imports from neither of the others, `reader/` does not import from `ui/`, and the shared
state (`state.svelte.ts`) imports only types. Type-only imports are exempt from these rules, which
are defined in `app/.dependency-cruiser.mjs` and checked by `scripts/lint.sh`.

The engine runs in a Web Worker (`core/worker.ts`). Only the page reads and writes storage: books
are in IndexedDB (`core/db.ts`), and settings, positions, highlights and bookmarks in `localStorage`
(`core/kv.ts`). When the worker is asked about a book that it does not have in memory, it requests
the book from the page. The page keeps a new book in memory until it is stored (`core/books.ts`), so
a book can be read even if the browser refuses storage.

## Package

`packages/typeset.js/` has the custom elements (`src/`), their types, and the `npx typeset.js`
command, which copies the built reader into a folder of a site.

| Module | |
| --- | --- |
| `book.js` | `<typeset-book>`: the iframe, attributes, methods and events |
| `open.js` | `<typeset-open>` and `open()` |
| `library.js` | `<typeset-library>` |
| `over.js` | The page while a book fills the window: scroll position, history entry, theme colour |
| `cover.js`, `covers.js` | Reading a cover from an EPUB, and displaying covers |
| `steady.js` | The height of the box on touch screens |
| `page.js`, `colour.js` | Shared helpers |

The reader's build bundles the modules into one file, `typeset.js`. `cover.js` and `steady.js`
remain separate files and are loaded when needed.

The element passes its options to the reader in the fragment of the iframe's URL. After that, the
page and the iframe exchange messages with `postMessage`. `app/src/core/embed.ts` documents the
options and the messages, and `core/source.ts` gets the book. `reader/host.ts` opens it and runs the
page's commands, `reader/asked.ts` answers requests about searches and highlights, and
`reader/told.ts` builds the descriptions of places that are sent to the page.

`site/` is the website, volumen.page: static pages that embed the reader.

## From file to screen

1. `ingest` parses the file into the model.
2. `press` lays out one section at a time, for a given column size and typeface. The section where
   the book opens is laid out first and displayed; the rest follow, a few at a time.
3. The strip (`reader/strip.ts`) lists every column of the book in order. The number of columns in a
   section is estimated until the section is laid out. An anchor, a block key and an offset, finds
   the same place again after a new layout.
4. The surface (`reader/surface.ts`) keeps the visible columns, and a few ahead of them, in the DOM
   as HTML (`reader/render.ts`). They are children of one element, the track.
5. The motion system (`reader/motion.ts`) moves the track when a page turns. A movement whose course
   is known when it starts is run as a Web Animation, so that it stays smooth while the main thread
   is busy.

In a book that turns from right to left, columns are counted in the same order. Only their position
on the page (`slot` and `across` in `reader/geometry.ts`) and the direction of input (`way` in
`reader/input.ts`) are mirrored.

## Line widths

The engine breaks lines using its own measurements, and the browser then draws the text. The two
must agree:

- `reader/calibrate.ts` detects how the browser positions glyphs, and the engine measures the same
  way.
- `reader/verify.ts` measures every column after it is rendered, and tightens a line that is wider
  than its box. Only hanging punctuation extends past the margin.
- The engine and the browser use the same font files. Each typeface is split into a file of Latin
  letters, one of symbols and one with the rest (`scripts/font-parts.txt`). The engine reports which
  faces and characters a section uses (`crates/engine/src/faces.rs`). `reader/faces.ts` chooses the
  files, waits for them to load, and passes the same list to the engine. The first section waits
  only for its own files.

## Input and settings

- `reader/input.ts` handles the keyboard and the pointer, `reader/wheel.ts` distinguishes a mouse
  wheel from a trackpad, `reader/cursor.ts` selects paragraphs with the keyboard, and
  `reader/selection.ts` converts the browser's selection to places in the text.
- A setting that affects the layout, such as the type size, is applied in two steps. The new layout
  is computed while the old one remains on screen; then the styles (`reader/paint.ts`) and the text
  are replaced in the same frame (`commit` in `reader/reader.svelte.ts`).

## Checks

`scripts/lint.sh` checks the layers and the size of files and functions, among other things
([CONTRIBUTING.md](CONTRIBUTING.md#checks)). It also checks values that are defined in two places:
the importer's version, the line height of chapter headings (in `press` and in the CSS), and the
list of bundled fonts (`scripts/rules.mjs`, `scripts/fonts.mjs`). A test of the package checks that
it contains only files that the reader loads, and licences.

Each module starts with a comment that describes it. `node scripts/map.mjs` prints them all.
