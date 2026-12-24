// The download size of the reader, compressed with brotli, against two limits: one for the code
// (the scripts, styles and engine), and one for a first visit to an English book, which adds the
// default theme's fonts and the English hyphenation patterns. The book itself is not counted.
//
//   node scripts/sizes.mjs [dir]     default: packages/typeset.js/reader
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

/** In KB. */
const CODE = 865,
  FIRST_VISIT = 1275;
const ENGLISH = ['fonts/Literata.ttf', 'fonts/Literata-Italic.ttf', 'hyph/en.bin'];

const dir = process.argv[2] ?? new URL('../packages/typeset.js/reader', import.meta.url).pathname;

function* files(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(js|css|wasm|html)$/.test(name)) yield p.slice(dir.length + 1);
  }
}

const kb = n => (n / 1024).toFixed(1).padStart(7) + ' KB';
/** Prints each file's size, largest first, and returns the compressed total. */
function sent(names) {
  const rows = names.map(name => {
    const raw = readFileSync(join(dir, name));
    const br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
    return [br, raw.length, name];
  });
  for (const [br, raw, name] of rows.sort((a, z) => z[0] - a[0]))
    console.log(`${kb(br)} brotli ${kb(raw)} raw  ${name}`);
  return rows.reduce((n, [br]) => n + br, 0);
}
function check(what, size, limit) {
  console.log(`${kb(size)} ${what}, limit ${kb(limit * 1024)}`);
  if (size <= limit * 1024) return;
  console.error('Over the limit. Find what grew before raising it.');
  process.exitCode = 1;
}

const code = sent([...files(dir)]);
check('of code', code, CODE);
check('for a first visit', code + sent(ENGLISH), FIRST_VISIT);
