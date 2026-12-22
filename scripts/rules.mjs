// The code's shape, checked (scripts/lint.sh): what no linter knows about this project.
//
//   - The importer's version is the same number in Rust and TypeScript.
//   - A chapter head's leading is the same in the press (which counts the head's rows at
//     it) and the reader's stylesheet (which sets the head's lines at it).
//   - The bundled fonts are the same in every list of them (fonts.mjs).
//   - The release version is the same in every manifest that carries it (version.mjs).
//   - The hyphenation patterns are the files their checksums name, one for each language
//     the press offers (hyph.mjs).
//   - The app's dialogs are named only in the app (app/src/volumen/): the reader offers
//     what the app adds through hooks the app sets (dialogs.mjs).
//   - No source file grows past 800 lines, the tests among them (a Rust file's own
//     tests and a Svelte file's <style> not counted: a stylesheet is one declaration a
//     line): a file that long is doing more than one job, and is split by job before it
//     gets there.
//
// Prints each breach and exits 1 if there is any.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { versions } from './version.mjs';
import { fontBreaches } from './fonts.mjs';
import { hyphBreaches } from './hyph.mjs';
import { dialogBreaches } from './dialogs.mjs';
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
  ...files(join(root, 'app/tests'), ['.ts']),
  ...files(join(root, 'app/unit'), ['.ts']),
  ...files(join(root, 'crates'), ['.rs']),
  ...files(join(root, 'src-tauri/src'), ['.rs']),
  ...files(join(root, 'service/src'), ['.ts']),
  ...files(join(root, 'service/unit'), ['.ts']),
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

// one leading for a book's own chapter head: the press counts its rows at it, the CSS sets
// its lines at it, and a difference is a head that overlaps the text or leaves a gap
const pressLeading = version('crates/press/src/lib.rs', /pub const HEAD_LEADING: f32 = ([\d.]+);/);
const cssLeading = version('app/src/styles/reader.css', /\n\.chead \.hline \{[^}]*?\bfont: [^;]*?\/ ([\d.]+) [^;]*;/);
if (!pressLeading || Number(pressLeading) !== Number(cssLeading))
  bad.push(
    `head leading: ${pressLeading} in crates/press/src/lib.rs (HEAD_LEADING), ${cssLeading} in app/src/styles/reader.css (.chead .hline) (the same, always)`,
  );

// one release version in every manifest (scripts/version.mjs)
const releases = versions();
if (new Set(Object.values(releases)).size !== 1)
  bad.push(
    `release version: ${Object.entries(releases)
      .map(([f, v]) => `${v} in ${f}`)
      .join(', ')} (the same, always)`,
  );

// one inventory of the bundled fonts (scripts/fonts.mjs)
bad.push(...(await fontBreaches(root)));

// the hyphenation patterns as generated (scripts/hyph.mjs)
bad.push(...hyphBreaches(root));

// the app's dialogs in the app alone (scripts/dialogs.mjs)
bad.push(...dialogBreaches(root));

for (const b of bad) console.error(b);
process.exit(bad.length ? 1 : 0);
