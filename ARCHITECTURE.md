# How it is built

typeset.js is an engine and a reader, put on a page by three elements. Three parts, each
doing one thing, and the line between them is kept:

- **`crates/` (Rust)** reads books and sets their text.
  - `ingest`: EPUB, Word, Markdown and plain text, made into the model; and a book out
    again as an EPUB.
  - `model`: a book is sections of blocks; a block is plain text with style runs and a
    key from its place in the source, which marks and notes are anchored to. An EPUB's
    also says where in its files each block's text stands (`Source`), for CFIs.
  - `press`: measures words, breaks paragraphs (Knuth–Plass), and pours lines into
    columns of whole rows. Its output is a table of lines: where each sits, what part of
    which block it holds.
  - `engine`: the one interface the reader calls: lay out, find, place a note again, name
    a place as an EPUB CFI and find one (`cfi.rs`).
  - `wasm`: the engine for a browser, in a Web Worker.
- **`app/` (Svelte, TypeScript)** shows the book and reads it, in three layers, each
  importing only from those below it (`app/.dependency-cruiser.mjs` holds it so;
  `npm --prefix app run graph` draws them):
  - `core/`: the platform: the engine behind one interface (`Core`), storage, the
    browser.
  - `reader/`: reading: laying a book out, putting it on the page, moving it, marking it;
    and what the page around it is told (`told.ts`) and may ask (`asked.ts`).
  - `ui/`: the components: they show and ask; what they do lives in `reader/` and `core/`.
  - The reader's page is `embed.html` (`embed.ts`, `ui/Embed.svelte`): one book, read in a
    frame on another page, with its own content security policy. What the page and the
    frame say to each other is `core/embed.ts`.
- **`packages/typeset.js/`** is the npm package: the elements (`src/typeset.js`), which put
  the reader in a frame on the page (an EPUB's cover, `src/cover.js`, fetched when one is
  shown; its box's height kept while a phone app's bars slide, `src/steady.js`, on a touch
  screen); their types; `npx typeset.js`, which puts the built
  reader in a site's own folder.

`site/` is volumen.page: static pages, with the package's reader beside them.

## A book's way to the screen

    file ─ ingest ─▶ model ─ press ─▶ lines (per section)
                                        │
          strip: every column of the book in order (estimated until laid out),
          anchors that find a place again after any relayout
                                        │
          surface: the columns in view as HTML (render.ts), a few built ahead,
          on the track: the one element that moves as the pages turn
                                        │
          motion: where the track is; a move known when it starts is handed to the
          compositor whole, so it runs however busy the page is

The strip holds every column as a place in the book; the track holds the few that exist
as HTML at any moment, and moves.

A book whose spine says its pages turn from right to left is counted the same way (the
strip, the motion); only where a column goes on the page (`slot` and `across` in
`geometry.ts`) and which way a hand's left and right lead (`way` in `input.ts`) are
mirrored.

The typefaces are files of a core and an extension each, and a reader downloads those the
text is set in: the engine says which faces each section uses, and in what characters
(`crates/engine/src/faces.rs`); the page takes the first file of the theme's chain that has
each (`app/src/reader/faces.ts`), loads them, and names the same ones to the engine. The
section a book opens at waits for its own alone; the rest of the book for the rest.

The press predicts each line's width, the page checks every line it draws (`verify.ts`)
and corrects what the prediction missed: no line ever crosses its margin.

## Input, and a setting changed

- `input.ts` takes keys and the pointer; `wheel.ts` tells a mouse wheel's notches from a
  trackpad's swipes; `cursor.ts` chooses a paragraph from the keyboard; `selection.ts`
  turns the browser's selection into places in the text.
- A setting that changes the text (a size, a face, the window) is worked out apart from
  the page and comes onto it, style and text together, in one frame (`commit` in
  `reader.svelte.ts`; the style's variables in `paint.ts`).

## Each module

Every file opens by saying what it is. The list, in their own words:

    node scripts/map.mjs

## Keeping it so

`scripts/lint.sh` refuses: an import against the layers, a file over 800 lines, copied
code, unused code, a type error (the package's types among them, as a site uses them), a
promise left unhandled or a function more tangled than 30 branches (ESLint,
`app/eslint.config.js`), a module that does not say what it is, and a fact kept on two
sides that differs between them: the importer's version, a chapter head's leading (the press
and the CSS), the bundled fonts (`scripts/rules.mjs`, `scripts/fonts.mjs`). A test of the
package holds it to the reader alone: every file one the reader loads or a licence.
