/** The bundled faces as Aa's cards and lists of faces show them: previews with a few letters
 *  each (styles/previews.css, by scripts/subset-fonts.py), fetched all together when first
 *  shown, so that a choice of faces never waits for the faces themselves. */
import { chainOf, cssFamily, FACES, type TypeSpec } from '../reader/themes.svelte';

let here = $state(false);

/** The previews fetched, once. (If they cannot be, the faces themselves stand in.) */
export async function loadPreviews() {
  await import('../styles/previews.css').catch(() => {});
  here = true;
}
export const previewsHere = () => here;

const bundled = (family: string) => FACES.some(b => b.family === family);

/** The one family a face's "Aa" is drawn in: its preview, or a reader's own face itself. */
export const previewFace = (t: TypeSpec) => cssFamily([bundled(t.family) ? `${t.family} preview` : t.family]);

/** A face's CSS families, each bundled one's preview (only the letters of "Aa" and of its
 *  name) before it. Until the previews are here, the interface's own: a preview not yet
 *  known would send the browser for the face itself. */
export const previewFamily = (t: TypeSpec) =>
  here
    ? cssFamily(
        chainOf(t).flatMap(f => (bundled(f) ? [`${f} preview`, f] : [f])),
        t.fallback,
      )
    : 'inherit';
