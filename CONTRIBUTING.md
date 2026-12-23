# Contributing

Bug reports, proposals and pull requests are welcome. Every change, including from maintainers,
goes through an issue and a pull request. See also the [code of conduct](CODE_OF_CONDUCT.md).

## Setup

Prerequisites:

- [rustup](https://rustup.rs). It installs the Rust version pinned in `rust-toolchain.toml`.
- Node, at the version in `.node-version`. mise and other version managers read this file.
- Python 3, which serves files in the browser tests of the package.
- Optional: `wasm-opt` from [Binaryen](https://github.com/WebAssembly/binaryen), which reduces the
  engine to its released size.

Then run:

```sh
scripts/setup.sh
```

The script installs the Rust toolchain, cargo-machete, the wasm-bindgen CLI at the version in
`Cargo.lock`, the npm packages, and Chromium and Firefox for Playwright. It also builds the engine
and installs the pre-commit hook.

WebKit is installed separately, with `npx --prefix app playwright install webkit`. On Linux, the
browsers may need more system libraries: `npx --prefix app playwright install-deps`.

## Building and running

```sh
npm --prefix app run dev     # the development server, on port 5193
scripts/build-wasm.sh        # the engine, into app/src/core/pkg
npm --prefix app run build   # the reader, into packages/typeset.js/reader
scripts/site.sh              # the website, into site/dist
```

The development server opens any book inside the repository folder, given its absolute path:
`http://localhost:5193/embed.html#src=/@fs/<path>/bench/fixtures/middlemarch.epub`.

After a change to the crates, build the engine again. The browser tests need a build with test
hooks, which is the one `scripts/setup.sh` makes: `TYPESET_TEST_HOOKS=1 scripts/build-wasm.sh`.
Without `TYPESET_TEST_HOOKS` the script makes the release build; use that one for measurements.

## Workflow

1. Find or open an issue. Bugs and features have their own forms; maintenance work uses the task
   form. Agree on the approach in the issue before starting a large change.
2. Fork the repository and branch from `main`: `type/short-name` (`fix/epub-nested-notes`).
3. Make the change and add tests for it. A bug fix needs a test that fails without it. Code that
   runs without a page is tested in Node (`app/unit`), and behaviour on the page in a browser
   (`app/tests`).
4. Run the [checks](#checks) and open a pull request that fills in the template and links the issue
   (`Closes #12`).
5. CI must pass. Pull requests are squash-merged, and the title becomes the commit message.

## Commits and titles

The title of a pull request follows [Conventional Commits](https://www.conventionalcommits.org), and
CI checks it. The commits on the branch can have any message.

```
type(scope): summary
```

- **type:** `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`
- **scope:** `model`, `ingest`, `press`, `engine`, `wasm`, `reader`, `ui`, `package`,
  `site`, `deps`, `repo`
- **summary:** what the change does, or what is true after it. It starts in lower case and has no
  full stop. The whole title is at most 72 characters.
- **breaking changes:** a `!` before the colon marks a change that breaks existing sites:
  `feat(package)!: …`

Examples: `fix(press): break web addresses after slashes`,
`refactor(reader): move bookmarks into their own module`.

## Formatting

Rust is formatted with rustfmt, and TypeScript, JavaScript, Svelte and CSS with Prettier. They are
configured in `rustfmt.toml` and `.prettierrc.json`.

```sh
cargo fmt --all
npm --prefix app run format
```

Commits that only reformat code are listed in `.git-blame-ignore-revs`. GitHub skips them in blame;
to skip them locally, run `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

## Checks

```sh
scripts/lint.sh                  # the fast checks: formatting, types, lint rules, unit tests
cargo test                       # the crates' tests
npm --prefix app run test:unit   # the reader's unit tests, in Node (app/unit)
npm --prefix app test            # the browser tests, in Chromium (app/tests)
npm --prefix app run test:firefox
npm --prefix app run test:webkit
(cd app && npx playwright test notes.spec --project=chromium)   # one file of browser tests
scripts/check.sh                 # lint.sh, the crates' tests, and the browser tests in Chromium
```

The pre-commit hook runs the checks in `scripts/lint.sh` that apply to the staged files. It takes
from a few seconds to half a minute, and a few minutes the first time, while Rust compiles.

`scripts/lint.sh` checks:

- formatting, types, clippy warnings and unhandled promises
- unused code, unused dependencies and copied code
- imports between the reader's layers ([ARCHITECTURE.md](ARCHITECTURE.md#reader))
- size limits: 800 lines a file, 30 branches a TypeScript or JavaScript function, 100 lines a Rust
  function, 100 characters a comment line
- that each module of the reader starts with a comment that describes it

CI runs the same checks, the crates' tests, the importers on damaged files, and the browser tests in
Chromium, Firefox and WebKit. It also limits the download size of the reader; to check that locally,
run `scripts/build-wasm.sh && npm --prefix app run build && node scripts/sizes.mjs`. A nightly run
repeats the browser tests with a slowed CPU, tests ten times as many damaged files, and regenerates
the [generated files](#generated-files). It opens an issue if anything fails.

Fix a failing check rather than skipping it with `--no-verify`.

The layout of four books at two settings is recorded in `crates/engine/tests/baselines/`. A change
that moves a line fails `cargo test`, which names the section and the line. If the change is
intended, update the record with `BLESS=1 cargo test -p typeset-engine --test baselines` and include
it in the pull request.

## Conventions

- **General fixes.** Fix the cause of a bug with a rule that applies to every book and browser. A
  special case for one book, browser or character usually means that the cause has not been found.
- **Engine and CSS.** The engine computes where each line and word goes, and the browser draws them.
  A change to how text is measured (`shape.rs` and `fill.rs` in `crates/press`) needs a matching
  change in `app/src/styles/reader.css` and `app/src/reader/render.ts`, and a run of
  `bench/fidelity.mjs`.
- **Margins.** `app/src/reader/verify.ts` measures each column after it is rendered and corrects
  lines that would cross the margin. Keep this check, even if a benchmark would be faster without
  it.
- **Stable text.** The text does not move while the user is reading. Only a page turn moves it.
- **Stored data.** Highlights, bookmarks, positions and reading progress refer to block keys, not to
  indexes. Do not rename stored keys or fields, because existing users have data stored under them.
- **Keyboard.** Every action has a key, listed in `app/src/ui/Help.svelte`. When the `off` or `ui`
  attribute removes a feature, its button, key and Help entry are removed together.
- **Fonts.** Check a new font in Chromium, Firefox and WebKit, and run `bench/fidelity.mjs` with it.
  A font without a `prep` table is hinted by FreeType, and its lines then do not fit.
- **Shadows.** Raised surfaces use the `.lift` class. Do not use a large blurred `box-shadow`, which
  is slow to draw in every frame.
- **New views.** Add a new view to `app/tests/views.spec.ts`, which checks the layout and
  accessibility of every view.
- **Names.** Volumen is the name of the website only; everything else is named typeset. The reader's
  interface shows neither name, because it appears on other people's sites.
- **Comments.** A comment explains why, in short plain sentences. It does not describe earlier
  versions of the code.

## Generated files

The fonts, the hyphenation patterns and the shadow images are committed. Each is generated by a
script from a pinned source:

```sh
python3 -m pip install -r scripts/requirements.txt   # fontTools and Pillow
python3 scripts/subset-fonts.py   # assets/fonts and fonts.css, from the published fonts
node scripts/hyph.mjs             # assets/hyph, from the hypher crate
python3 scripts/make-shadows.py   # assets/ui/shadow-*.png
```

The output is reproducible: running a script again produces the same bytes, which the nightly run
checks. To update a font or the patterns, change the version pinned in the script and run it.

## Measurements

The scripts in `bench/` measure speed, memory and layout accuracy, and take screenshots for review.
They are not run in CI. Each starts with a comment that describes it and its options. Books come
from `bench/fixtures` unless you name another file. The `webkit` option, and `phone-shots.mjs` by
default, need WebKit ([Setup](#setup)).

| Script | Measures | Needs |
| --- | --- | --- |
| `node bench/fidelity.mjs [book] [themes] [dpr] [chromium\|firefox]` | whether each line of a book fits its column in the browser, in each theme | dev server |
| `node bench/fidelity-diag.mjs` | the difference between the engine's and the browser's line widths | dev server |
| `node bench/resize.mjs [chromium\|webkit] [book]` | time from a change of type size to the new text on screen | dev server |
| `node bench/layers.mjs [w h dpr]` | the compositor's layers while reading | dev server |
| `node bench/memory.mjs [chromium\|webkit] [book]` | memory of each process over a reading session | dev server; Linux |
| `node bench/memory-infra.mjs` | memory of a Chromium renderer, by allocator | dev server |
| `node bench/budgets.mjs [chromium\|webkit]` | the built reader: first and second visit, frame times, memory. `NET=10` limits the network to 10 Mbit/s; `PHONE=1 CPU=4` emulates a slow phone | reader built (`npm --prefix app run build`); Linux |
| `node bench/shots.mjs outdir [panel,find]` | screenshots of the type panel and of search | dev server |
| `node bench/content-shots.mjs outdir` | screenshots of an image, the lightbox and a note | dev server |
| `node bench/phone-shots.mjs outdir [webkit\|chromium] [device] [light\|dark]` | screenshots of each view on an emulated phone | dev server |
| `node bench/wasm-import.mjs [rounds] [file...]` | imports with the WebAssembly engine, optionally of damaged copies | engine built (`scripts/build-wasm.sh`) |

The dev server is `npm --prefix app run dev`, in another terminal.

These commands show how the crates read and lay out a file, without a browser:

| Command | Shows |
| --- | --- |
| `cargo run -p typeset-ingest --example dump -- file` | the sections and blocks of the imported book |
| `cargo run -p typeset-ingest --example content -- book.epub` | its notes, links and images |
| `cargo run -p typeset-ingest --example styled -- file [bit]` | the paragraphs set mostly in italic (`1`, the default), bold (`2`) or small caps (`4`) |
| `cargo run --release -p typeset-ingest --example census -- file...` | counts, for comparing two versions of the importer |
| `cargo run -p typeset-ingest --example fuzz -- [rounds] file...` | whether damaged copies of a file crash the importer |
| `cargo run --release -p typeset-engine --example setbook -- file` | how long the typesetting of a book takes |
| `cargo run --release -p typeset-engine --example whole -- book.epub` | how long the engine takes to import, lay out, restore and search a book |

## Releasing

The npm package and `typeset.js.zip` share one version, in `packages/typeset.js/package.json`.

1. Open a pull request titled `chore(repo): release X.Y.Z` that raises the version and regenerates
   the changelog: `npx git-cliff@2 --tag vX.Y.Z -o CHANGELOG.md`.
2. After it is merged and CI has passed on `main`, tag that commit:
   `git tag -a vX.Y.Z -m vX.Y.Z && git push origin vX.Y.Z`.

The tag starts two workflows: `release.yml` builds the zip and creates the GitHub release, and
`npm.yml` builds, tests and stages the npm package, which a maintainer then approves
(`npm stage list typeset.js`, `npm stage approve <id>`). Both first check that the tag matches the
version and that CI passed on the commit.

## Further reading

- [ARCHITECTURE.md](ARCHITECTURE.md): the components, how a book is displayed, and the invariants.
- `node scripts/map.mjs`: the reader's modules, each with its description.
- `npm --prefix app run graph`: the import graph of the reader as Mermaid diagrams, by module
  (`app/graph/modules.mmd`) and by layer (`app/graph/layers.mmd`).
- `cargo tree -e normal --workspace`: the crates and their dependencies.
