// Checks that are specific to this repository, run by scripts/lint.sh:
//
//   - The importer's version is the same in Rust and TypeScript.
//   - The line height of a chapter's head is the same in the engine and in reader.css.
//   - `env(safe-area-inset-*)` appears only in tokens.css; other files use the `--edge-*`
//     variables, which are 0 when the book is not at the edge of the screen.
//   - The lists of bundled fonts agree (fonts.mjs), as do those of hyphenation patterns (hyph.mjs).
//   - A source file has at most 800 lines. Tests inside a Rust file and the <style> of a Svelte
//     file are not counted.
//   - A comment line has at most 100 characters, unless it contains a brace (quoted code or data).
//
// Prints each problem, and exits 1 if there are any.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fontBreaches } from './fonts.mjs';
import { hyphBreaches } from './hyph.mjs';
import { SHIPPED } from './shipped.mjs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const MAX_LINES = 800;
const MAX_COMMENT = 100;
const bad = [];

function* files(dir, ext) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name === 'pkg' || name === 'target') continue;
    if (statSync(p).isDirectory()) yield* files(p, ext);
    else if (ext.some(e => name.endsWith(e))) yield p;
  }
}

// sizes
const src = join(root, 'app/src');
const sources = [
  ...files(src, ['.ts', '.svelte']),
  ...files(join(root, 'app/tests'), ['.ts']),
  ...files(join(root, 'app/unit'), ['.ts']),
  ...files(join(root, 'crates'), ['.rs']),
  ...SHIPPED.map(f => join(root, f)),
];
for (const f of sources) {
  const text = readFileSync(f, 'utf8');
  const lines = (f.endsWith('.svelte') ? text.replace(/<style[\s\S]*?<\/style>/g, '') : text).split('\n');
  const end = f.endsWith('.rs') ? lines.findIndex(l => l.startsWith('#[cfg(test)]')) : -1;
  const n = end < 0 ? lines.length : end;
  if (n > MAX_LINES) bad.push(`${relative(root, f)}: ${n} lines, at most ${MAX_LINES}`);
}
for (const f of [...sources, ...files(src, ['.css']), ...files(join(root, 'scripts'), ['.mjs'])])
  readFileSync(f, 'utf8')
    .split('\n')
    .forEach((l, i) => {
      if (l.length > MAX_COMMENT && /^\s*(\/\/|\/\*|\*[ /]|<!--)/.test(l) && !l.includes('{'))
        bad.push(`${relative(root, f)}:${i + 1}: a comment line of ${l.length} characters, at most ${MAX_COMMENT}`);
    });

// the importer's version, which the reader compares saved books with
const version = (f, re) => re.exec(readFileSync(join(root, f), 'utf8'))?.[1];
const rust = version('crates/ingest/src/lib.rs', /pub const VERSION: u32 = (\d+);/);
const ts = version('app/src/core/types.ts', /export const IMPORTER_VERSION = (\d+);/);
if (!rust || rust !== ts)
  bad.push(`importer version: ${rust} in crates/ingest/src/lib.rs, ${ts} in app/src/core/types.ts; they must match`);

// The line height of a chapter's head: the engine reserves rows for the head with it, and the
// browser draws the head with it.
const pressLeading = version('crates/press/src/lib.rs', /pub const HEAD_LEADING: f32 = ([\d.]+);/);
const cssLeading = version('app/src/styles/reader.css', /\n\.chead \.hline \{[^}]*?\bfont: [^;]*?\/ ([\d.]+) [^;]*;/);
if (!pressLeading || Number(pressLeading) !== Number(cssLeading))
  bad.push(
    `head line height: ${pressLeading} in crates/press/src/lib.rs (HEAD_LEADING), ${cssLeading} in app/src/styles/reader.css (.chead .hline); they must match`,
  );

// the safe areas
const EDGES = 'app/src/styles/tokens.css';
for (const f of files(src, ['.ts', '.svelte', '.css']))
  if (relative(root, f) !== EDGES && /env\(\s*safe-area/.test(readFileSync(f, 'utf8')))
    bad.push(`${relative(root, f)}: use var(--edge-…) instead of env(safe-area-…)`);

bad.push(...(await fontBreaches(root)));
bad.push(...hyphBreaches(root));

for (const b of bad) console.error(b);
process.exit(bad.length ? 1 : 0);
