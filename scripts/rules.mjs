// Checks that are specific to this repository, run by scripts/lint.sh:
//
//   - Values that are written both in Rust and in TypeScript or CSS are the same (shared.mjs).
//   - `env(safe-area-inset-*)` appears only in tokens.css; other files use the `--edge-*`
//     variables, which are 0 when the book is not at the edge of the screen.
//   - The lists of bundled fonts agree (fonts.mjs), as do those of hyphenation patterns (hyph.mjs).
//   - CHANGELOG.md has a section for the package's version.
//   - A source file has at most 800 lines. Tests inside a Rust file and the <style> of a Svelte
//     file are not counted.
//   - A comment line has at most 100 characters, unless it contains a brace (quoted code or data).
//
// Prints each problem, and exits 1 if there are any.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fontBreaches } from './fonts.mjs';
import { hyphBreaches } from './hyph.mjs';
import { notes } from './notes.mjs';
import { sharedBreaches } from './shared.mjs';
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

// the safe areas
const EDGES = 'app/src/styles/tokens.css';
for (const f of files(src, ['.ts', '.svelte', '.css']))
  if (relative(root, f) !== EDGES && /env\(\s*safe-area/.test(readFileSync(f, 'utf8')))
    bad.push(`${relative(root, f)}: use var(--edge-…) instead of env(safe-area-…)`);

bad.push(...sharedBreaches(root));
bad.push(...(await fontBreaches(root)));
bad.push(...hyphBreaches(root));
if (!notes(root)) bad.push('CHANGELOG.md: no section for the version in packages/typeset.js/package.json');

for (const b of bad) console.error(b);
process.exit(bad.length ? 1 : 0);
