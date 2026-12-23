/** The families the reader ships (assets/fonts, served at /fonts), and which of their files a
 *  text is set in. fonts.css declares them for the page; scripts/fonts.mjs holds every list of
 *  them to this one. Each file is a core (Latin, punctuation) with an extension beside it,
 *  `<file>.ext.ttf`, the rest of the font: the engine knows it as the family `<name>~ext`
 *  (scripts/subset-fonts.py writes both, and fonts.css). */
import type { Faces } from './types';

export interface BundledFile {
  file: string;
  italic: boolean;
  weight: [number, number];
}

const vf = (name: string): BundledFile[] => [
  { file: `${name}.ttf`, italic: false, weight: [100, 1000] },
  { file: `${name}-Italic.ttf`, italic: true, weight: [100, 1000] },
];
/** A variable face in two files, cut at its regular weight: no built-in theme asks for less. */
const halves = (name: string): BundledFile[] =>
  ['', '-Italic'].flatMap(i => [
    { file: `${name}${i}.ttf`, italic: !!i, weight: [400, 1000] as [number, number] },
    { file: `${name}${i}-Light.ttf`, italic: !!i, weight: [100, 399] as [number, number] },
  ]);
const charis: BundledFile[] = (['Regular', 'Medium', 'SemiBold', 'Bold'] as const).flatMap((n, i) => [
  { file: `Charis-${n}.ttf`, italic: false, weight: [400 + 100 * i, 400 + 100 * i] as [number, number] },
  {
    file: `Charis-${n === 'Regular' ? 'Italic' : n + 'Italic'}.ttf`,
    italic: true,
    weight: [400 + 100 * i, 400 + 100 * i] as [number, number],
  },
]);

/** A family's files; `Name~ext` is the extension files of `Name`. */
export function bundledFiles(name: string): BundledFile[] | undefined {
  if (name.endsWith('~ext'))
    return BUNDLED[name.slice(0, -4)]?.map(f => ({ ...f, file: f.file.replace(/\.ttf$/, '.ext.ttf') }));
  return BUNDLED[name];
}

/** The file of a family that text at a weight is drawn with, upright or italic: the one CSS's
 *  font matching takes, as the engine does (`pick`, crates/press/src/shape.rs). */
export function fileAt(name: string, weight: number, italic: boolean): string | undefined {
  const all = bundledFiles(name)?.filter(f => f.italic === italic);
  return all?.sort((a, b) => far(weight, a.weight) - far(weight, b.weight))[0]?.file;
}
/** How far a file's weights are from the one wanted, those on the side CSS looks to first nearer. */
function far(w: number, [lo, hi]: [number, number]): number {
  if (lo > w) return lo - w + (w > 500 || (w >= 400 && lo <= 500) ? 0 : w < 400 ? 1000 : 2000);
  if (hi < w) return w - hi + (w < 400 ? 0 : 1000);
  return 0;
}

export const BUNDLED: Record<string, BundledFile[]> = {
  Literata: halves('Literata'),
  Inter: halves('Inter'),
  Newsreader: halves('Newsreader'),
  Charis: charis,
  Fraunces: vf('Fraunces'),
  'Nunito Sans': vf('NunitoSans'),
  /** Preformatted text (Kind::Pre): never a theme's face, never italic. */
  'JetBrains Mono': [{ file: 'JetBrainsMono.ttf', italic: false, weight: [100, 1000] }],
};

/** Bundled families with real small capitals (the rest get them synthesised). */
export const BUNDLED_SMCP = new Set(['Literata', 'Charis']);

/** A file as the engine is given it: the family it knows it by, and its name. */
export type FontFile = [family: string, file: string];

/** The bits of a face (`Faces`) besides `Style`'s italic and bold. */
const ITALIC = 1,
  BOLD = 2,
  MONO = 4,
  REGULAR = 8;

/** The files text of these faces is set in, by a theme's families and weights: of each face the
 *  first family's core, and for every character beyond ASCII the first file that `has` it. */
export function filesFor(
  { chain, wght, bold }: { chain: string[]; wght: number; bold: number },
  faces: Faces,
  has: (file: string, c: number) => boolean,
): FontFile[] {
  // (each face once, with all its characters: a book's sections share most of theirs)
  const letters = new Map<number, Set<string>>();
  for (const [face, text] of faces) {
    const all = letters.get(face) ?? new Set();
    for (const c of text) all.add(c);
    letters.set(face, all);
  }
  const files = new Map<string, FontFile>();
  for (const [face, all] of letters) {
    const weight = face & (MONO | REGULAR) ? 400 : face & BOLD ? bold : wght;
    const from = (face & MONO ? ['JetBrains Mono', ...chain] : chain)
      .flatMap(f => [f, `${f}~ext`])
      .flatMap((f): FontFile[] => {
        const file = fileAt(f, weight, !!(face & ITALIC));
        return file ? [[f, file]] : [];
      });
    for (const f of [from[0], ...[...all].map(c => from.find(([, file]) => has(file, c.codePointAt(0)!)))])
      if (f) files.set(f[1], f);
  }
  return [...files.values()];
}
