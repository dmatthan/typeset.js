/** The typeface files a stretch of a book is drawn with, chosen here for the page and the engine
 *  both: the engine says which faces a section is set in, and in what characters
 *  (crates/engine/src/faces.rs); the first file in the theme's chain that has a character is
 *  the one it is set in, as a browser chooses (fonts.css, `unicode-range`). None is fetched
 *  that nothing would be drawn in. */
import { BUNDLED, bundledFiles, filesFor, type FontFile } from '../core/fonts';
import { at } from '../core/root';
import type { Faces } from '../core/types';
import type { Resolved } from './themes.svelte';

/** A file as the page has it: its face in the document, and the characters it is declared for. */
interface Declared {
  face: FontFace;
  has: Set<number>;
}

/** The bundled files by name, as fonts.css declares them (read once: it is the same all along). */
let declared: Map<string, Declared> | undefined;
function files(): Map<string, Declared> {
  if (declared?.size) return declared;
  declared = new Map();
  for (const face of document.fonts) {
    const family = face.family.replace(/^["']|["']$/g, '');
    if (!BUNDLED[family]) continue;
    const has = characters(face.unicodeRange);
    // (a family's core has its Latin letters; the rest of it is its extension)
    const of = bundledFiles(has.has(0x41) ? family : `${family}~ext`)!;
    const file = of.find(f => f.italic === (face.style === 'italic') && f.weight[0] === +face.weight.split(' ')[0]);
    if (file) declared.set(file.file, { face, has });
  }
  return declared;
}

function characters(range: string): Set<number> {
  const all = new Set<number>();
  for (const [, a, b = a] of range.matchAll(/U\+([\da-f]+)(?:-([\da-f]+))?/gi))
    for (let c = parseInt(a, 16); c <= parseInt(b, 16); c++) all.add(c);
  return all;
}

/** Waits until the browser has every file text of `faces` is drawn with in `look`, so nothing
 *  is drawn in a system font while one is on its way (WebKit measured an italic ʽ at 6.67 px
 *  for Inter's 5.16 that way); and gives them, for the engine to measure with. The theme's
 *  own upright face is always among them: the browser is calibrated by it. */
const UPRIGHT: Faces = [[0, '']];
export async function facesReady(look: Resolved, faces: Faces[]): Promise<FontFile[]> {
  const there = files();
  const all = filesFor(look, [UPRIGHT, ...faces].flat(), (file, c) => !!there.get(file)?.has.has(c));
  await Promise.all(all.map(([, file]) => come(file, there.get(file))));
  return all;
}

/** A browser asks once for a face a style sheet names: one that did not come (the network was
 *  down for a moment) stays failed until the page is loaded again, and its text is drawn in
 *  another. It is fetched again as a face of our own. (One that still does not come, the
 *  engine says: it asks for the same file.) */
async function come(file: string, d: Declared | undefined) {
  if (!d || d.face.status === 'loaded') return;
  if (await loaded(d.face)) return;
  const { family, style, weight, unicodeRange } = d.face;
  const face = new FontFace(family, `url(${at('fonts/' + file)})`, { style, weight, unicodeRange, display: 'block' });
  if (!(await loaded(face))) return;
  document.fonts.add(face);
  d.face = face;
}
const loaded = (f: FontFace) =>
  f.load().then(
    () => true,
    () => false,
  );
