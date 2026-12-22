# Contributing

Bug reports, proposals and pull requests are welcome. Every change, including the
maintainer's, goes through an issue and a pull request.

## Setup

With rustup and Node installed (versions in the [README](README.md#build)):

```sh
scripts/setup.sh
```

It installs the pinned Rust toolchain and wasm-bindgen CLI, cargo-machete, the npm packages,
the engine built for the browser, Playwright's browsers and the pre-commit hook, and says
what else is wanted: Python 3 for the package's browser tests, and on Linux the WebKitGTK
development packages for the desktop app (listed in `.github/actions/setup/action.yml`).

## Flow

1. Find or open an issue. Bugs and features use their forms; maintenance work uses the
   task form. Agree on the approach in the issue before a large change.
2. Branch from `main`: `type/short-name` (`fix/epub-nested-notes`).
3. Make the change with its test. A bug fix comes with a test that fails without it.
4. Run the checks (below) and open a pull request that fills in the template and links
   the issue (`Closes #12`).
5. CI must pass. Pull requests are squash-merged; the title becomes the commit.

## Commits and titles

Pull request titles, and commits on a branch, follow
[Conventional Commits](https://www.conventionalcommits.org):

```
type(scope): summary
```

- **type:** `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`
- **scope:** `model`, `ingest`, `press`, `engine`, `wasm`, `reader`, `ui`, `package`,
  `desktop`, `service`, `site`, `deps`, `repo`
- **summary:** imperative, lower case, no full stop, the whole title at most 72 characters

A body, where one is needed, says what changed and why, wrapped at 72 characters. No
trailers.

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
scripts/check.sh           # lint, crates, browser tests, the press (CI also runs Firefox, and fuzzes the importers)
npm --prefix app test      # the browser tests alone
npm --prefix app run test:unit && npm --prefix service test   # the unit tests alone (in the fast checks too)
cargo test                 # the crates alone
```

What a module does without a page (`app/src/core`, `app/src/reader`) and what the service
answers are tested in Node, in under a second (`app/unit`, `service/unit`); what a reader
sees and does, in a browser (`app/tests`).

CI runs the fast checks, the crates' tests and each browser suite as jobs side by side;
the pull request's `check` passes when all of them have. Every night CI also runs the reader
in WebKit and `scripts/check.sh --slow`, gives the importers ten times as many damaged
files, makes the generated files again (below), and opens an issue when any of it fails.

What the checks enforce: formatting, layers that import one way (dependency-cruiser), files
under 800 lines, functions under 30 branches (TypeScript, by ESLint) and 100 lines (Rust),
no promise left unhandled (ESLint), every module opening with what it is, no copied or
unused code, no type error, no clippy warning, the package's download size. A failing
check is fixed, not skipped: never commit with `--no-verify`.

The press's layout is recorded for four books at two settings (`crates/engine/tests/baselines/`):
a change that moves a line fails `cargo test` with the section and the line. When the change
is meant, `BLESS=1 cargo test -p typeset-engine --test baselines` writes the record again, and
the diff is reviewed with the code.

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
After `scripts/setup.sh` (Playwright and its browsers are the app's own), most need only
the dev server, `npm --prefix app run dev`, in another terminal; each stops at once and
says what it needs if something is missing. Books come from `bench/fixtures` unless a
script is given one of your own. Setup installs Chromium and Firefox; WebKit, for a
`webkit` argument and `phone-shots.mjs`, is `npx --prefix app playwright install webkit`.

| Script | Measures | Needs |
| --- | --- | --- |
| `node bench/fidelity.mjs [book] [themes] [dpr] [chromium\|firefox]` | every line of a book, in each theme, against its box | dev server |
| `node bench/fidelity-diag.mjs` | the press's widths beside the browser's, line by line | dev server |
| `node bench/resize.mjs [chromium\|webkit] [book]` | a change of type size, to text on screen | dev server |
| `node bench/layers.mjs [w h dpr]` | the compositor's layers while reading | dev server |
| `node bench/memory.mjs [chromium\|webkit] [book]` | memory per process over a reading session | dev server; Linux |
| `node bench/memory-infra.mjs` | where a Chromium renderer's memory goes | dev server |
| `node bench/budgets.mjs [chromium\|webkit]` | first visit, opening, frames, memory: the production build | a build served at :4173 (its header); Linux |
| `node bench/shots.mjs outdir` | pictures: the type panel, a search | dev server |
| `node bench/content-shots.mjs outdir` | pictures: an image, the lightbox, a note | dev server |
| `node bench/phone-shots.mjs outdir` | pictures: every surface on an emulated phone | dev server |
| `node bench/wasm-import.mjs [rounds] [file...]` | imports with the web build's engine, on damaged copies too | the engine built (`scripts/build-wasm.sh`) |
| `bench/wheel.sh [patterns]` | a real wheel's input through the desktop app | dev server; Linux with Hyprland; the desktop debug build, `/dev/uinput`, python-evdev |

## Finding your way

- [ARCHITECTURE.md](ARCHITECTURE.md): how the parts fit.
- `node scripts/map.mjs`: every module of the app, in its own first line.
- `npm --prefix app run graph`: the app's modules and what each imports, type imports
  included, as Mermaid: `app/graph/modules.mmd`, and `app/graph/layers.mmd` with a box
  for each layer. Any Mermaid viewer draws them (an editor's preview,
  [mermaid.live](https://mermaid.live), GitHub in a `mermaid` code block): nothing to
  install.
- `cargo tree -e normal --workspace`: the crates and what they depend on.

## Security

Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md), not in an
issue.
