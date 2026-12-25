// Values that are written both in Rust and in TypeScript or CSS: the numbers that the engine and
// the page exchange, and the sizes that the engine measures text at and the browser draws it at.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const TYPES = 'app/src/core/types.ts';
const STRIP = 'app/src/reader/strip.ts';
const PAINT = 'app/src/reader/paint.ts';
const RENDER = 'app/src/reader/render.ts';
const CSS = 'app/src/styles/reader.css';
const PRESS = 'crates/press/src/lib.rs';
const FILL = 'crates/press/src/fill.rs';
const SHAPE = 'crates/press/src/shape.rs';
const MODEL = 'crates/model/src/lib.rs';

/** Lists of names with numbers: [Rust file, its first line there, TypeScript file, the same]. */
const LISTS = [
  [FILL, 'pub mod flag {', STRIP, 'export const enum Flag {'],
  [MODEL, 'pub mod style {', TYPES, 'export const enum Style {'],
  [MODEL, 'pub enum Kind {', TYPES, 'export const enum BlockKind {'],
];

/** Single numbers: [Rust file, constant, other file, a pattern with the number as its group]. */
const NUMBERS = [
  ['crates/ingest/src/lib.rs', 'VERSION', TYPES, /IMPORTER_VERSION = (\d+);/g],
  [PRESS, 'FIELDS', STRIP, /FIELDS = (\d+);/g],
  [PRESS, 'HEAD_LEADING', CSS, /\n\.chead \.hline \{[^}]*?\bfont: [^;]*?\/ ([\d.]+) [^;]*;/g],
  [PRESS, 'HEAD_TRACK', CSS, /\n\.chead \.name \{[^}]*?--ls: ([\d.]+)em;/g],
  [PRESS, 'HEAD_GAP', CSS, /\n\.chead \.name:not\(:last-child\) \{\s*margin-bottom: ([\d.]+)em;/g],
  [PRESS, 'TITLE_SIZE', RENDER, /line\('h2', 'title', ([\d.]+),/g],
  [SHAPE, 'SCRIPT_SCALE', PAINT, /'--opsz-s': at\(px \* ([\d.]+)\)/g],
  [SHAPE, 'SCRIPT_SCALE', CSS, /--o: var\(--opsz-s\);\s*font-size: ([\d.]+)em/g],
  [SHAPE, 'CODE_SCALE', CSS, /\ncode \{[^}]*?font-size: ([\d.]+)em/g],
  [SHAPE, 'SC_SCALE', PAINT, /'--opsz-sc': at\(px \* ([\d.]+)\)/g],
  [SHAPE, 'SC_SCALE', CSS, /uppercase;\s*font-size: (?:calc\(var\(--fs\) \* )?([\d.]+)/g],
  [SHAPE, 'SC_WGHT', PAINT, /-sc': String\(L\.\w+ \+ ([\d.]+)\)/g],
  [SHAPE, 'SC_TRACK', CSS, /var\(--lfit, 0px\) \+ ([\d.]+)em\)/g],
];

/** `NAME = 1` in the braces after `start`, as "name 1" with the name in lower case and without
 *  underscores, so that SAME_ROW and SameRow are equal. */
function entries(text, start) {
  const from = text.indexOf(start);
  if (from < 0) return [];
  const body = text.slice(from + start.length, text.indexOf('\n}', from)).replace(/\/\*[^]*?\*\/|\/\/.*/g, '');
  return [...body.matchAll(/(\w+)(?:: \w+)? = (\d+)/g)].map(m => `${m[1].replace(/_/g, '').toLowerCase()} ${m[2]}`);
}

/** The differences, one message for each. `read` gives a file's text. */
export function sharedBreaches(root, read = f => readFileSync(join(root, f), 'utf8')) {
  const bad = [];
  const compare = (what, a, inA, b, inB) => {
    if (!a || a !== b)
      bad.push(`${what}: ${a || 'not found'} in ${inA}, ${b || 'not found'} in ${inB}; they must match`);
  };
  for (const [rust, inRust, ts, inTs] of LISTS)
    compare(
      inTs.split(' ').at(-2),
      entries(read(rust), inRust).join(', '),
      rust,
      entries(read(ts), inTs).join(', '),
      ts,
    );
  // the order of a line's fields: as `encode` writes them, and as the reader's `F` numbers them
  const written = [...read(PRESS).matchAll(/put\(ln\.(\w+)/g)].map((m, i) => `${m[1]} ${i}`);
  const f = /export const F = \{(.*?)\}/s.exec(read(STRIP))?.[1] ?? '';
  compare(
    'fields',
    written.join(', '),
    PRESS,
    [...f.matchAll(/(\w+): (\d+)/g)].map(m => `${m[1]} ${m[2]}`).join(', '),
    STRIP,
  );
  for (const [rust, name, other, re] of NUMBERS) {
    const value = new RegExp(`const ${name}: \\w+ = ([\\d.]+);`).exec(read(rust))?.[1];
    const places = [...read(other).matchAll(re)].map(m => m[1]);
    for (const p of places.length ? places : [undefined])
      compare(name, value && String(+value), rust, p && String(+p), other);
  }
  return bad;
}
