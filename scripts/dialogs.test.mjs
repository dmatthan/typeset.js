// The app's dialogs kept out of the reader (dialogs.mjs): node --test 'scripts/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { appDialogs, dialogBreaches } from './dialogs.mjs';

const root = new URL('..', import.meta.url).pathname;

/** A tree with the app's state as it is and `files` (by path under app/src) beside it. */
function breachesWith(files) {
  const dir = mkdtempSync(join(tmpdir(), 'dialogs-'));
  try {
    const state = 'app/src/volumen/state.svelte.ts';
    mkdirSync(dirname(join(dir, state)), { recursive: true });
    cpSync(join(root, state), join(dir, state));
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, 'app/src', f)), { recursive: true });
      writeFileSync(join(dir, 'app/src', f), text);
    }
    return dialogBreaches(dir);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("the app's dialogs are read from its state, not the reader's own", () => {
  const text = [
    `declare module '../state.svelte' {`,
    `  interface Dialogs {`,
    `    send: true;`,
    `    fbexport: true;`,
    `  }`,
    `}`,
  ].join('\n');
  assert.deepEqual(appDialogs(text), ['send', 'fbexport']);
  const ids = appDialogs(readFileSync(join(root, 'app/src/volumen/state.svelte.ts'), 'utf8'));
  assert.ok(ids.includes('send') && ids.includes('fbexport'));
  assert.ok(!ids.includes('settings') && !ids.includes('note'));
});

test("the reader as it is names none of the app's dialogs", () => {
  assert.deepEqual(dialogBreaches(root), []);
});

test("an app's dialog planted in the reader is caught at its line, however it is quoted", () => {
  const bad = breachesWith({
    'ui/Planted.svelte': [
      `<script lang="ts">`,
      `  import { ui } from '../state.svelte';`,
      `</script>`,
      `<button onclick={() => (ui.dialog = 'send')}>Send</button>`,
      `{#if ui.dialog === "fbexport"}…{/if}`,
    ].join('\n'),
    'reader/planted.ts': 'const open: DialogId = `share`;\n',
  });
  assert.equal(bad.length, 3);
  assert.match(bad[0], /^app\/src\/reader\/planted\.ts:1: the app's dialog 'share'/);
  assert.match(bad[1], /^app\/src\/ui\/Planted\.svelte:4: the app's dialog 'send'/);
  assert.match(bad[2], /^app\/src\/ui\/Planted\.svelte:5: the app's dialog 'fbexport'/);
});

test("the app's own modules, the reader's own dialogs and an id as another thing's word pass", () => {
  assert.deepEqual(
    breachesWith({
      'volumen/ui/Own.svelte': `{#if ui.dialog === 'send'}<SendDialog />{/if}\n`,
      'ui/Settings.svelte': `<button onclick={() => (ui.dialog = 'settings')}>Settings</button>\n`,
      'reader/theme.ts': `settings.theme = 'book';\n`,
    }),
    [],
  );
});
