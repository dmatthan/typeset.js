// The app's dialogs stay the app's: the ids it adds to the reader's (its `interface Dialogs`
// in app/src/volumen/state.svelte.ts) are named only under app/src/volumen/. The reader the
// package ships offers what the app adds through hooks the app sets (`reader.onSend`, …):
// one of the app's dialog ids in it is a dialog the package has nothing to show for.
//
// `dialogBreaches` (scripts/rules.mjs): each line outside volumen/ that quotes one of them
// where a dialog is spoken of (only there: an id can be another thing's word too, as a
// theme's 'book').
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The dialog ids the app adds: the keys of the `Dialogs` it declares into the reader's state. */
export function appDialogs(text) {
  const body = /declare module '[^']*state\.svelte'\s*\{\s*interface Dialogs\s*\{([^}]*)\}/.exec(text)?.[1];
  return body ? [...body.matchAll(/^\s*(\w+)\??:/gm)].map(m => m[1]) : [];
}

/** Where one of `ids` is quoted on a line that speaks of a dialog: its line (from 1) and id. */
export function dialogLines(text, ids) {
  const quoted = new RegExp(`(['"\`])(${ids.join('|')})\\1`, 'g');
  return text
    .split('\n')
    .flatMap((l, i) => (/dialog/i.test(l) ? [...l.matchAll(quoted)].map(m => ({ line: i + 1, id: m[2] })) : []));
}

/** Each line outside app/src/volumen/ that names one of the app's dialogs. */
export function dialogBreaches(root) {
  const src = join(root, 'app/src'),
    state = 'volumen/state.svelte.ts';
  const ids = appDialogs(readFileSync(join(src, state), 'utf8'));
  if (!ids.length)
    return [`app/src/${state}: no dialogs of the app's found (this check reads its \`interface Dialogs\`)`];
  const bad = [];
  for (const f of readdirSync(src, { recursive: true }).sort()) {
    if (f.startsWith('volumen/') || f.startsWith('core/pkg/') || !/\.(ts|svelte)$/.test(f)) continue;
    for (const { line, id } of dialogLines(readFileSync(join(src, f), 'utf8'), ids))
      bad.push(`app/src/${f}:${line}: the app's dialog '${id}' named in the reader (the app offers it through a hook)`);
  }
  return bad;
}
