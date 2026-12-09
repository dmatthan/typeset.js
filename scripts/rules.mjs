// The code's shape, checked (scripts/lint.sh): what no linter knows about this project.
//
//   - The importer's version is the same number in Rust and TypeScript.
//   - The release version is the same in every manifest that carries it (version.mjs).
//   - The hyphenation patterns are the files their checksums name, one for each language
//     the press offers (hyph.mjs).
//   - No source file grows past 800 lines (a Rust file's tests and a Svelte file's <style>
//     not counted: a stylesheet is one declaration a line): a file that long is doing more
//     than one job, and is split by job before it gets there.
//
// Prints each breach and exits 1 if there is any.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { versions } from './version.mjs';
import { hyphBreaches } from './hyph.mjs';
import { SHIPPED } from './shipped.mjs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const MAX_LINES = 800;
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
  ...files(join(root, 'crates'), ['.rs']),
  ...files(join(root, 'src-tauri/src'), ['.rs']),
  ...files(join(root, 'service/src'), ['.ts']),
  ...SHIPPED.map(f => join(root, f)),
];
for (const f of sources) {
  const text = readFileSync(f, 'utf8');
  const lines = (f.endsWith('.svelte') ? text.replace(/<style[\s\S]*?<\/style>/g, '') : text).split('\n');
  const end = f.endsWith('.rs') ? lines.findIndex(l => l.startsWith('#[cfg(test)]')) : -1;
  const n = end < 0 ? lines.length : end;
  if (n > MAX_LINES) bad.push(`${relative(root, f)}: ${n} lines (at most ${MAX_LINES}: split it by job)`);
}

// one number in two languages: the importer's version, which the app compares saved books with
const version = (f, re) => re.exec(readFileSync(join(root, f), 'utf8'))?.[1];
const rust = version('crates/ingest/src/lib.rs', /pub const VERSION: u32 = (\d+);/);
const ts = version('app/src/core/types.ts', /export const IMPORTER_VERSION = (\d+);/);
if (!rust || rust !== ts)
  bad.push(`importer version: ${rust} in crates/ingest/src/lib.rs, ${ts} in app/src/core/types.ts (the same, always)`);

// one release version in every manifest (scripts/version.mjs)
const releases = versions();
if (new Set(Object.values(releases)).size !== 1)
  bad.push(
    `release version: ${Object.entries(releases)
      .map(([f, v]) => `${v} in ${f}`)
      .join(', ')} (the same, always)`,
  );

// the hyphenation patterns as generated (scripts/hyph.mjs)
bad.push(...hyphBreaches(root));

for (const b of bad) console.error(b);
process.exit(bad.length ? 1 : 0);
