// The app's sheets stay the app's: the ids it adds to the reader's (its `interface Sheets`
// in app/src/volumen/state.svelte.ts) are named only under app/src/volumen/. The reader the
// package ships offers what the app adds through hooks the app sets (`reader.onSend`, …):
// one of the app's sheet ids in it is a sheet the package has nothing to show for.
//
// `sheetBreaches` (scripts/rules.mjs): each line outside volumen/ that quotes one of them
// where a sheet is spoken of (only there: an id can be another thing's word too, as a
// theme's 'book').
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The sheet ids the app adds: the keys of the `Sheets` it declares into the reader's state. */
export function appSheets(text) {
  const body = /declare module '[^']*state\.svelte'\s*\{\s*interface Sheets\s*\{([^}]*)\}/.exec(text)?.[1];
  return body ? [...body.matchAll(/^\s*(\w+)\??:/gm)].map(m => m[1]) : [];
}

/** Where one of `ids` is quoted on a line that speaks of a sheet: its line (from 1) and id. */
export function sheetLines(text, ids) {
  const quoted = new RegExp(`(['"\`])(${ids.join('|')})\\1`, 'g');
  return text
    .split('\n')
    .flatMap((l, i) => (/sheet/i.test(l) ? [...l.matchAll(quoted)].map(m => ({ line: i + 1, id: m[2] })) : []));
}

/** Each line outside app/src/volumen/ that names one of the app's sheets. */
export function sheetBreaches(root) {
  const src = join(root, 'app/src'),
    state = 'volumen/state.svelte.ts';
  const ids = appSheets(readFileSync(join(src, state), 'utf8'));
  if (!ids.length)
    return [`app/src/${state}: no sheets of the app's found (this check reads its \`interface Sheets\`)`];
  const bad = [];
  for (const f of readdirSync(src, { recursive: true }).sort()) {
    if (f.startsWith('volumen/') || f.startsWith('core/pkg/') || !/\.(ts|svelte)$/.test(f)) continue;
    for (const { line, id } of sheetLines(readFileSync(join(src, f), 'utf8'), ids))
      bad.push(`app/src/${f}:${line}: the app's sheet '${id}' named in the reader (the app offers it through a hook)`);
  }
  return bad;
}
