import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sharedBreaches } from './shared.mjs';

const root = new URL('..', import.meta.url).pathname;
/** The differences found when `from` is replaced by `to` in one file. */
const changed = (file, from, to) =>
  sharedBreaches(root, f => {
    const text = readFileSync(join(root, f), 'utf8');
    if (f !== file) return text;
    assert.ok(text.includes(from), `${file} has no “${from}”`);
    return text.replace(from, to);
  });

test('a value that differs between Rust and TypeScript or CSS is reported', () => {
  assert.deepEqual(sharedBreaches(root), []);
  for (const [what, ...edit] of [
    ['Flag', 'app/src/reader/strip.ts', 'SameRow = 8192', 'SameRow = 64'],
    ['Style', 'crates/model/src/lib.rs', 'pub const STRUCK: u8 = 32;', ''],
    ['BlockKind', 'app/src/core/types.ts', '  Pre = 11,\n', '  Pre = 11,\n  Aside = 12,\n'],
    ['fields', 'crates/press/src/lib.rs', 'put(ln.s);\n            put(ln.e);', 'put(ln.e);\n            put(ln.s);'],
    ['CODE_SCALE', 'crates/press/src/shape.rs', 'CODE_SCALE: f32 = 0.82', 'CODE_SCALE: f32 = 0.8'],
    ['SC_SCALE', 'app/src/styles/reader.css', 'font-size: 0.78em', 'font-size: 0.8em'],
    ['HEAD_LEADING', 'crates/press/src/lib.rs', 'HEAD_LEADING: f32 = 1.2', 'HEAD_LEADING: f32 = 1.25'],
    ['HEAD_TRACK', 'app/src/styles/reader.css', '--ls: 0.06em', '--ls: 0.05em'],
    ['HEAD_GAP', 'app/src/styles/reader.css', 'margin-bottom: 0.5em', 'margin-bottom: 8px'],
    ['TITLE_SIZE', 'app/src/reader/render.ts', "'title', 1.5", "'title', 1.4"],
  ]) {
    const bad = changed(...edit);
    assert.equal(bad.length, 1, bad.join('\n'));
    assert.ok(bad[0].startsWith(what + ': '), bad[0]);
  }
});
