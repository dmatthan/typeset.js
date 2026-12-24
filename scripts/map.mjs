// Lists the reader's modules by layer, and the scripts outside app/, each with the first sentence
// of its opening comment. With --check, fails if a file has no opening comment.
//
//   node scripts/map.mjs [--check]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SHIPPED } from './shipped.mjs';

const root = new URL('../app/src/', import.meta.url).pathname;
const LAYERS = [
  ['core', 'the engine, storage and the browser'],
  ['reader', 'the open book: layout, turning, highlights'],
  ['ui', 'the interface'],
  ['.', 'the entry point and shared state'],
];

/** The first sentence of a file's opening comment; in a component, of its script's. */
function opening(text, svelte = false) {
  const script = svelte && text.match(/<script[^>]*>([\s\S]*?)<\/script>/);
  const head = (script ? script[1] : text).trimStart();
  const m = head.match(/^\/\*\*?([\s\S]*?)\*\/|^((?:[ \t]*\/\/.*\n)+)/);
  if (!m) return '';
  const body = (m[1] ?? m[2])
    .replace(/^[ \t]*(\*|\/\/)[ \t]?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  const end = body.search(/\.(\s|$)/);
  const first = end > 0 ? body.slice(0, end + 1) : body;
  return first.length > 150 ? first.slice(0, 149) + '…' : first;
}

const missing = [];
for (const [dir, what] of LAYERS) {
  const files = readdirSync(join(root, dir))
    .filter(f => /\.(ts|svelte)$/.test(f) && !f.endsWith('.d.ts'))
    .sort();
  console.log(`\n${dir === '.' ? 'app/src' : dir + '/'}: ${what}`);
  for (const f of files) {
    const s = opening(readFileSync(join(root, dir, f), 'utf8'), f.endsWith('.svelte'));
    if (!s) missing.push(join(dir, f));
    console.log(`  ${f.padEnd(26)} ${s || '(no opening comment)'}`);
  }
}
console.log('\noutside app/: the package’s elements and the website’s scripts');
for (const f of SHIPPED) {
  const s = opening(readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
  if (!s) missing.push(f);
  console.log(`  ${f.padEnd(26)} ${s || '(no opening comment)'}`);
}
if (process.argv.includes('--check') && missing.length) {
  console.error(`\nThese files have no opening comment: ${missing.join(', ')}`);
  process.exit(1);
}
