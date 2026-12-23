// What a reader's first visit downloads besides the book, brotli-compressed as a server sends
// it, against two budgets: the code, all of it (scripts, styles, the engine), and with it what a
// plain English book is set in: the first theme's upright and italic, and the patterns that
// hyphenate it.
//
//   node scripts/sizes.mjs [dir]     default: packages/typeset.js/reader
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

/** In KB. They only go down: over one, find what grew. */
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
/** The size of these files as sent, each of them printed, the largest first. */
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
function held(what, size, budget) {
  console.log(`${kb(size)} ${what}, the budget ${kb(budget * 1024)}`);
  if (size <= budget * 1024) return;
  console.error('over the budget: find what grew before raising it');
  process.exitCode = 1;
}

const code = sent([...files(dir)]);
held('of code', code, CODE);
held('with an English book’s faces and patterns', code + sent(ENGLISH), FIRST_VISIT);
