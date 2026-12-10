// The hyphenation patterns (hyph.mjs) held to their checksums and the press's languages,
// offline: node --test scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hyphBreaches } from './hyph.mjs';

const root = new URL('..', import.meta.url).pathname;

/** A copy of the patterns and the press's list of languages, changed by `edit`. */
function breachesWith(edit) {
  const dir = mkdtempSync(join(tmpdir(), 'hyph-'));
  try {
    cpSync(join(root, 'assets/hyph'), join(dir, 'assets/hyph'), { recursive: true });
    cpSync(join(root, 'scripts/hyph.sums'), join(dir, 'scripts/hyph.sums'));
    mkdirSync(join(dir, 'crates/press/src'), { recursive: true });
    cpSync(join(root, 'crates/press/src/hyph.rs'), join(dir, 'crates/press/src/hyph.rs'));
    edit(dir);
    return hyphBreaches(dir);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("the repository's patterns are what their checksums say", () => {
  assert.deepEqual(hyphBreaches(root), []);
  assert.deepEqual(
    breachesWith(() => {}),
    [],
  );
});

test('a pattern file changed, missing or unlisted is caught', () => {
  const changed = breachesWith(dir => writeFileSync(join(dir, 'assets/hyph/fi.bin'), Buffer.from('changed')));
  assert.equal(changed.length, 1);
  assert.match(changed[0], /fi\.bin is not what scripts\/hyph\.sums says/);
  const missing = breachesWith(dir => rmSync(join(dir, 'assets/hyph/la.bin')));
  assert.equal(missing.length, 1);
  assert.match(missing[0], /la\.bin is missing/);
  const stray = breachesWith(dir => writeFileSync(join(dir, 'assets/hyph/xx.bin'), ''));
  assert.equal(stray.length, 1);
  assert.match(stray[0], /xx\.bin is in no list/);
});

test('a language the press offers without its patterns, or patterns it does not offer, is caught', () => {
  const hyph = 'crates/press/src/hyph.rs';
  const edit = (from, to) => dir => {
    const src = readFileSync(join(dir, hyph), 'utf8');
    assert.ok(src.includes(from));
    writeFileSync(join(dir, hyph), src.replace(from, to));
  };
  const added = breachesWith(edit('"ru", "la"]', '"ru", "la", "hu"]'));
  assert.ok(added.some(b => /hu\.bin is a file the press needs, not in scripts\/hyph\.sums/.test(b)));
  const dropped = breachesWith(edit('"ru", "la"]', '"ru"]'));
  assert.ok(dropped.some(b => /la\.bin is not a file the press needs, in scripts\/hyph\.sums/.test(b)));
});
