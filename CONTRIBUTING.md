# Contributing

Bug reports, proposals and pull requests are welcome. Every change, including the
maintainer's, goes through an issue and a pull request. The [code of conduct](CODE_OF_CONDUCT.md)
is four lines long.

## Setup

With rustup and Node installed (versions in the [README](README.md#build)):

```sh
scripts/setup.sh
```

It installs the pinned Rust toolchain and wasm-bindgen CLI, cargo-machete, the npm packages,
the engine built for the browser, Playwright's browsers and the pre-commit hook, and says
what else is wanted: Python 3 for the package's browser tests, and binaryen's `wasm-opt` for the
engine's released size. On a Linux without a desktop, Playwright's browsers may want libraries of
the system's: `npx --prefix app playwright install-deps`.

## Flow

1. Find or open an issue. Bugs and features use their forms; maintenance work uses the
   task form. Agree on the approach in the issue before a large change.
2. Fork the repository and branch from `main`: `type/short-name` (`fix/epub-nested-notes`).
3. Make the change with its test. A bug fix comes with a test that fails without it.
4. Run the checks (below) and open a pull request that fills in the template and links
   the issue (`Closes #12`).
5. CI must pass. Pull requests are squash-merged; the title becomes the commit.

## Commits and titles

A pull request's title follows [Conventional Commits](https://www.conventionalcommits.org), and CI
checks it; commits on the branch are squashed into it, and are yours to name:

```
type(scope): summary
```

- **type:** `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`
- **scope:** `model`, `ingest`, `press`, `engine`, `wasm`, `reader`, `ui`, `package`,
  `site`, `deps`, `repo`
- **summary:** what is so once it is merged, or what it does, in plain words: lower case, no full
  stop, the whole title at most 72 characters
- **a change that breaks a site's page** has a `!` before the colon: `feat(package)!: …`

The changelog and a release's notes are made of the `feat`, `fix` and `perf` titles (`cliff.toml`).

Examples: `fix(press): break web addresses after slashes`,
`refactor(reader): move bookmarks into their own module`.

## Formatting

Rust is formatted by rustfmt and the TypeScript, JavaScript, Svelte and CSS by Prettier,
configured in `rustfmt.toml` and `.prettierrc.json`; an editor that formats on save with
either gives the same result. The checks fail on unformatted code.

```sh
cargo fmt --all
npm --prefix app run format
```

Commits that only reformat are listed in `.git-blame-ignore-revs`, which GitHub's blame
skips; locally, `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

## Checks

```sh
scripts/lint.sh            # the fast checks, as the commit hook runs them
scripts/check.sh           # lint, crates, browser tests, the press (CI also runs Firefox and WebKit, and fuzzes the importers)
npm --prefix app test      # the browser tests alone, in Chromium (run test:firefox, run test:webkit: the others)
npm --prefix app run test:unit   # the unit tests alone (in the fast checks too)
(cd app && npx playwright test notes.spec --project=chromium)    # one file of browser tests
cargo test                 # the crates alone
```

The commit hook runs what the staged files touch: some seconds, half a minute with a change to
the reader, and a few minutes the first time, while Rust compiles.

`scripts/setup.sh` installs Chromium and Firefox; WebKit is
`npx --prefix app playwright install webkit`.

The browser tests need the engine as `scripts/setup.sh` builds it, with a fault to be had on
demand: `TYPESET_TEST_HOOKS=1 scripts/build-wasm.sh`. Without `TYPESET_TEST_HOOKS` it is the
engine that ships, the one to measure.

What a module does without a page (`app/src/core`, `app/src/reader`) is tested in Node, in
under a second (`app/unit`); what a reader sees and does, in a browser (`app/tests`).

CI runs the fast checks, the crates' tests and each browser suite as jobs side by side;
the pull request's `check` passes when all of them have. Every night CI also runs
`scripts/check.sh --slow`, gives the importers ten times as many damaged files, makes the
generated files again (below), and opens an issue when any of it fails.

What the checks enforce: formatting, layers that import one way (dependency-cruiser), files of
at most 800 lines, functions of at most 30 branches (TypeScript, by ESLint) and 100 lines (Rust),
no promise left unhandled (ESLint), every module opening with what it is, no copied or
unused code, no type error, no clippy warning; and, in CI, the package's download size
(here: `scripts/build-wasm.sh && npm --prefix app run build && node scripts/sizes.mjs`). A failing
check is fixed, not skipped: never commit with `--no-verify`.

The press's layout is recorded for four books at two settings (`crates/engine/tests/baselines/`):
a change that moves a line fails `cargo test` with the section and the line. When the change
is meant, `BLESS=1 cargo test -p typeset-engine --test baselines` writes the record again, and
the diff is reviewed with the code.

## What no check can hold

- **Fix the cause, by a general rule.** A fix for one book, one browser or one character
  usually means the rule has not been found yet.
- **The engine and the CSS must agree.** The engine predicts where every word goes, and the browser
  then draws it. What changes how text is measured (`shape.rs`, `fill.rs` in `crates/press`) needs
  its match in `reader.css` and `render.ts`, and a run of `bench/fidelity.mjs`.
- **The margins hold.** `reader/verify.ts` measures each column on the page and corrects a line that
  would cross its margin. It stays, whatever a benchmark would gain without it.
- **Text never moves while it is read.** Only turning the page moves it.
- **What a reader left is kept by its paragraph's key,** never by its number: marks, places, what has
  been read. Stored names and fields are not renamed, since readers have them.
- **Every action has a key,** listed in `ui/Help.svelte`. What a page turns off (`off`, `ui`) takes
  its button, its key and its line in Help together.
- **A new font** is seen in all three engines and run through `bench/fidelity.mjs`. One without a
  `prep` table is hinted by FreeType, and its letters will not fit.
- **What is raised uses `.lift`,** not a large blurred `box-shadow`, which costs each frame.
- **A new view joins the walk** in `app/tests/views.spec.ts`, which looks for faults common to all.
- **Two names:** Volumen is the site, volumen.page. Everything else is typeset; and the reader names
  neither, as it is shown on other people's pages.
- **A comment says why,** in a short plain sentence, and nothing of how the code came to be.
  Its lines are 100 characters at most.

## Generated files

The fonts, the hyphenation patterns and the shadow images are committed, and each is made
by a script from a pinned source:

```sh
python3 -m pip install -r scripts/requirements.txt   # fontTools and Pillow, at the versions used
python3 scripts/subset-fonts.py   # assets/fonts and fonts.css, from each face as published
node scripts/hyph.mjs             # assets/hyph, from the hypher crate's tries (checksums: scripts/hyph.sums)
python3 scripts/make-shadows.py   # assets/ui/shadow-*.png
```

Each makes the same bytes every time, so running them and finding no difference
(`git status`) shows the committed files are what the sources give. CI does so every night.
Updating a font or the patterns is a change to the version pinned in its script.

## Measurements

The scripts in `bench/` measure what the tests only bound: speed, memory, fidelity, and
pictures to look at. None runs in CI; each opens with what it measures and how it is run.
After `scripts/setup.sh` (Playwright is `app/`'s own), most need only
the dev server, `npm --prefix app run dev`, in another terminal; each stops at once and
says what it needs if something is missing. Books come from `bench/fixtures` unless a
script is given one of your own. A `webkit` argument and `phone-shots.mjs` need WebKit (Checks,
above).

| Script | Measures | Needs |
| --- | --- | --- |
| `node bench/fidelity.mjs [book] [themes] [dpr] [chromium\|firefox]` | every line of a book, in each theme, against its box | dev server |
| `node bench/fidelity-diag.mjs` | the press's widths beside the browser's, line by line | dev server |
| `node bench/resize.mjs [chromium\|webkit] [book]` | a change of type size, to text on screen | dev server |
| `node bench/layers.mjs [w h dpr]` | the compositor's layers while reading | dev server |
| `node bench/memory.mjs [chromium\|webkit] [book]` | memory per process over a reading session | dev server; Linux |
| `node bench/memory-infra.mjs` | where a Chromium renderer's memory goes | dev server |
| `node bench/budgets.mjs [chromium\|webkit]` | first visit and the next, frames, memory: the reader as built (`NET=10`, a slow line; `PHONE=1 CPU=4`, a slowed phone) | the reader built (`npm --prefix app run build`); Linux |
| `node bench/shots.mjs outdir [panel,find]` | pictures: the type panel, a search | dev server |
| `node bench/content-shots.mjs outdir` | pictures: an image, the lightbox, a note | dev server |
| `node bench/phone-shots.mjs outdir [webkit\|chromium] [device] [light\|dark]` | pictures: every surface on an emulated phone | dev server |
| `node bench/wasm-import.mjs [rounds] [file...]` | imports with the browser's engine, on damaged copies too | the engine built (`scripts/build-wasm.sh`) |

How a file is read, and how it is set, without a browser:

| Command | Shows |
| --- | --- |
| `cargo run -p typeset-ingest --example dump -- file` | the sections and blocks a book is read as |
| `cargo run -p typeset-ingest --example content -- book.epub` | its notes, links and pictures |
| `cargo run -p typeset-ingest --example styled -- file` | what its publisher's styles came to |
| `cargo run --release -p typeset-ingest --example census -- file...` | counts, to compare two versions of the importer |
| `cargo run -p typeset-ingest --example fuzz -- [rounds] file...` | whether damaged copies crash it |
| `cargo run --release -p typeset-engine --example setbook -- file` | how long the press takes over a book |

## Finding your way

- [ARCHITECTURE.md](ARCHITECTURE.md): how the parts fit.
- `node scripts/map.mjs`: every module of the reader, in its own first line.
- `npm --prefix app run graph`: the reader's modules and what each imports, type imports
  included, as Mermaid: `app/graph/modules.mmd`, and `app/graph/layers.mmd` with a box
  for each layer. Any Mermaid viewer draws them (an editor's preview,
  [mermaid.live](https://mermaid.live), GitHub in a `mermaid` code block): nothing to
  install.
- `cargo tree -e normal --workspace`: the crates and what they depend on.
