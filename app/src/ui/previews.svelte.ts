/** Small previews of the bundled faces, for the theme cards and the lists of faces. Each has only a
 *  few letters (styles/previews.css, written by scripts/subset-fonts.py). They are fetched together
 *  when they are first needed, so that the lists do not wait for the full font files. */
import { chainOf, cssFamily, FACES, type TypeSpec } from '../reader/themes.svelte';

let here = $state(false);

/** Loads the previews, once. If that fails, the faces themselves are used. */
export async function loadPreviews() {
  await import('../styles/previews.css').catch(() => {});
  here = true;
}
export const previewsHere = () => here;

const bundled = (family: string) => FACES.some(b => b.family === family);

/** The family for a face's "Aa": its preview, or the face itself if it is not bundled. */
export const previewFace = (t: TypeSpec) => cssFamily([bundled(t.family) ? `${t.family} preview` : t.family]);

/** The CSS families for a face, with the preview of each bundled one before it. A preview has only
 *  the letters of "Aa" and of the face's name. Until the previews are loaded, the interface's font
 *  is used, because the browser would otherwise fetch the face itself. */
export const previewFamily = (t: TypeSpec) =>
  here
    ? cssFamily(
        chainOf(t).flatMap(f => (bundled(f) ? [`${f} preview`, f] : [f])),
        t.fallback,
      )
    : 'inherit';
