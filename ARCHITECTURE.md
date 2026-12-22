# How it is built

typeset.js is the engine and the reader; Volumen (volumen.page, the desktop app, the
sharing service) is built on it, in the same repository. Three parts, each doing one thing,
and the line between them is kept:

- **`crates/` (Rust)** reads books and sets their text.
  - `ingest`: EPUB, Word, Markdown and plain text, made into the model; and out again: a
    book as an EPUB, readers' notes into the writer's Word file.
  - `model`: a book is sections of blocks; a block is plain text with style runs and a
    key from its place in the source, which marks and notes are anchored to.
  - `press`: measures words, breaks paragraphs (Knuth–Plass), and pours lines into
    columns of whole rows. Its output is a table of lines: where each sits, what part of
    which block it holds.
  - `engine`: the one interface both apps call: lay out, find, search, place a note again.
  - `wasm`: the engine for a browser, in a Web Worker.
- **`app/` (Svelte, TypeScript)** shows the book and reads it, in three layers, each
  importing only from those below it (`app/.dependency-cruiser.mjs` holds it so;
  `npm --prefix app run graph` draws them):
  - `core/`: the platform: the engine behind one interface (`Core`), storage, the
    browser.
  - `reader/`: reading: laying a book out, putting it on the page, moving it, marking it.
  - `ui/`: the components: they show and ask; what they do lives in `reader/` and `core/`.
  - `volumen/`: the app built around the reader (the library, books by link, sharing,
    drafts, backups), in the same three layers: `volumen/core/`, `volumen/reader/`,
    `volumen/ui/`, with its own state beside the reader's (`volumen/state.svelte.ts`,
    `state.svelte.ts`). Only the app imports it; everything outside it is the reader the
    package ships, and runs without it.
  - Two shells around the reader: `volumen/ui/App.svelte` (Volumen) and `ui/Embed.svelte`
    (typeset.js: one book on another site's page). The reader knows neither: what the app
    adds to it (sending one's notes, readers' notes to the writer's files, the library's
    copy of each book's notebook and place) it sets as the reader's hooks (`reader.on…`),
    and what has no hook the reader does not offer. Each has its own page: `index.html`
    (`main.ts`) and `embed.html` (`embed.ts`, the site's /embed and the package's reader
    alike, with its content security policy).
- **Around them**: `packages/typeset.js/` (the npm package: the elements other sites use,
  in `src/typeset.js`, which put the reader in a frame on the page; their types; `npx
  typeset.js`, which puts the reader in a site's own folder), `src-tauri/` (Volumen's
  desktop app: the native engine, SQLite, the system's fonts), `service/` (Volumen's
  sharing service: one Cloudflare Worker, sealed bytes only).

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

`scripts/lint.sh` refuses: an import against the layers (the reader's into `volumen/`
among them), a file over 800 lines, copied code, unused code, a type error (the package's
types among them, as a site uses them), a promise left unhandled or a function more
tangled than 30 branches (ESLint, `app/eslint.config.js`), a module that does not say what
it is, and a fact kept on two sides that differs between them: the importer's version, a
chapter head's leading (the press and the CSS), the bundled fonts (`scripts/rules.mjs`,
`scripts/fonts.mjs`). A test of the package holds it to the reader alone: every file one
the reader loads or a licence, none of the desktop's code.
