// The bundled fonts' lists held to one (fonts.mjs): the repository's agree, and a change to
// any one of them alone is caught: node --test scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fontBreaches } from './fonts.mjs';

const root = new URL('..', import.meta.url).pathname;
const LISTS = ['app/src/core/fonts.ts', 'app/src/styles/fonts.css', 'scripts/font-parts.txt'];

/** A copy of the lists (the font files empty, only their names count), changed by `edit`. */
async function breachesWith(edit) {
  const dir = mkdtempSync(join(tmpdir(), 'fonts-'));
  try {
    for (const f of LISTS) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      cpSync(join(root, f), join(dir, f));
    }
    mkdirSync(join(dir, 'assets/fonts'), { recursive: true });
    for (const f of readdirSync(join(root, 'assets/fonts'))) writeFileSync(join(dir, 'assets/fonts', f), '');
    edit(dir);
    return await fontBreaches(dir);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

/** Replaces the first `from` in a copied file, which must have it. */
const change = (f, from, to) => dir => {
  const text = readFileSync(join(dir, f), 'utf8');
  assert.ok(text.includes(from), `${f} has ${from}`);
  writeFileSync(join(dir, f), text.replace(from, to));
};

test('the repository lists one set of fonts everywhere', async () => {
  assert.deepEqual(await fontBreaches(root), []);
  assert.deepEqual(await breachesWith(() => {}), []);
});

test('a family gone from fonts.ts alone is caught', async () => {
  const bad = await breachesWith(change('app/src/core/fonts.ts', "  Fraunces: vf('Fraunces'),\n", ''));
  assert.ok(bad.some(b => b.includes('Fraunces.ttf') && b.includes('fonts.css')));
  assert.ok(bad.some(b => b.includes('Fraunces.sym.ttf') && b.includes('assets/fonts')));
});

test("a face's weight or style differing in fonts.css is caught", async () => {
  const weight = await breachesWith(
    change(
      'app/src/styles/fonts.css',
      'font-weight: 100 1000; font-style: italic',
      'font-weight: 100 900; font-style: italic',
    ),
  );
  assert.equal(weight.length, 1);
  assert.match(weight[0], /italic 100-1000 .* italic 100-900/);
  const style = await breachesWith(
    change(
      'app/src/styles/fonts.css',
      'font-weight: 100 1000; font-style: italic',
      'font-weight: 100 1000; font-style: normal',
    ),
  );
  assert.equal(style.length, 1);
});

test('a font file missing, or one nothing lists, is caught', async () => {
  const missing = await breachesWith(dir => rmSync(join(dir, 'assets/fonts/Charis-Bold.ttf')));
  assert.equal(missing.length, 1);
  assert.match(missing[0], /Charis-Bold\.ttf .* not listed in assets\/fonts/);
  const stray = await breachesWith(dir => writeFileSync(join(dir, 'assets/fonts/Stray.ttf'), ''));
  assert.equal(stray.length, 1);
  assert.match(stray[0], /Stray\.ttf is not listed in app\/src\/core\/fonts\.ts/);
});

test('a file declared for a character of another part is caught, and one that cannot be told', async () => {
  // (the minus sign, which every face has: moved from the core to the symbols)
  const moved = await breachesWith(change('scripts/font-parts.txt', '\n2212\n', '\n'));
  const cores = readdirSync(join(root, 'assets/fonts')).filter(f => /^[\w-]+\.ttf$/.test(f));
  assert.equal(moved.length, cores.length);
  assert.ok(moved.every(b => /is declared for U\+2212 .* part "sym"/.test(b)));
  const into = await breachesWith(
    change('app/src/styles/fonts.css', 'unicode-range: U+251, ', 'unicode-range: U+24F, '),
  );
  assert.equal(into.length, 1);
  assert.match(into[0], /Literata\.ext\.ttf is declared for U\+24F .* part "core"/);
  const untold = await breachesWith(change('app/src/core/fonts.ts', '0x2248', '0x2249'));
  assert.ok(untold.some(b => /Literata\.sym\.ttf is not told by its characters/.test(b)));
});
