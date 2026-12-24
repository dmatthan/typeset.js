/** Chooses the font files for a stretch of a book. The page and the engine use the same list. The
 *  engine reports which faces and characters a section uses (crates/engine/src/faces.rs). Each
 *  character is drawn with the first file in the theme's chain that has it, as the browser chooses
 *  (`unicode-range` in fonts.css). A file that no text needs is not loaded. */
import { BUNDLED, bundledFiles, filesFor, partOf, partWith, type FontFile } from '../core/fonts';
import { at } from '../core/root';
import type { Faces } from '../core/types';
import type { Resolved } from './themes.svelte';

/** A file as the page's style sheet declares it: its `FontFace`, and the characters it is for. */
interface Declared {
  face: FontFace;
  has: Set<number>;
}

/** The bundled files by name, as fonts.css declares them. They are read only once. */
let declared: Map<string, Declared> | undefined;
function files(): Map<string, Declared> {
  if (declared?.size) return declared;
  declared = new Map();
  for (const face of document.fonts) {
    const family = face.family.replace(/^["']|["']$/g, '');
    if (!BUNDLED[family]) continue;
    const has = characters(face.unicodeRange);
    const of = bundledFiles(partOf(family, partWith(has)))!;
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

const UPRIGHT: Faces = [[0, '']];
/** Waits until the browser has loaded the files for text of `faces` in `look`, and returns their
 *  list for the engine. Before a font has loaded, text is drawn in a system font with other widths
 *  (WebKit measured an italic ʽ of Inter at 6.67 px instead of 5.16). The theme's upright typeface
 *  is always in the list, because the calibration uses it. */
export async function facesReady(look: Resolved, faces: Faces[]): Promise<FontFile[]> {
  const there = files();
  const all = filesFor(look, [UPRIGHT, ...faces].flat(), (file, c) => !!there.get(file)?.has.has(c));
  await Promise.all(all.map(([, file]) => come(file, there.get(file))));
  return all;
}

/** Loads one file. A browser requests a font of a style sheet only once. If that fails, for example
 *  because the network was down for a moment, the font stays failed until the page is reloaded, and
 *  its text is drawn in another. So the file is requested again as a new `FontFace`. If that fails
 *  too, the engine reports the error, because it requests the same file. */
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
