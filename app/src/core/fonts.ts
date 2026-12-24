/** The font families that the reader ships (assets/fonts, served at /fonts), and which of their
 *  files a text needs. fonts.css declares them for the page. scripts/fonts.mjs checks the other
 *  lists of fonts against this one. Each file listed here has the core of a face: Latin letters and
 *  punctuation. If a face has other characters, they are in separate files beside it.
 *  scripts/subset-fonts.py writes the files and fonts.css. */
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
/** A variable face in two files, split at the weight 400. The built-in themes set these families at
 *  400 or more. */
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

/** The parts of a face: its core, its symbols (`<file>.sym.ttf`) and the rest of the font
 *  (`<file>.ext.ttf`). In the engine, the parts of a family are `Name`, `Name~sym` and
 *  `Name~ext`. */
const PARTS = ['', 'sym', 'ext'];
/** Which part a file is, by the characters that it has. Every core has an A, and every file of
 *  symbols an ≈. */
export const partWith = (has: Set<number>) => (has.has(0x41) ? '' : has.has(0x2248) ? 'sym' : 'ext');
export const partOf = (family: string, part: string) => (part ? `${family}~${part}` : family);

/** The files of a family, or of one of its parts (`Name~ext`). */
export function bundledFiles(name: string): BundledFile[] | undefined {
  const [family, part] = name.split('~');
  return part ? BUNDLED[family]?.map(f => ({ ...f, file: f.file.replace(/ttf$/, `${part}.ttf`) })) : BUNDLED[family];
}

/** The file of a family that text of this weight is drawn with, upright or italic. It is the file
 *  that CSS font matching takes, as in the engine (`pick` in crates/press/src/shape.rs). */
export function fileAt(name: string, weight: number, italic: boolean): string | undefined {
  const all = bundledFiles(name)?.filter(f => f.italic === italic);
  return all?.sort((a, b) => far(weight, a.weight) - far(weight, b.weight))[0]?.file;
}
/** The distance of a file's weights from the wanted weight. Weights on the side where CSS looks
 *  first count as nearer. */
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
  /** For preformatted text and code. No theme uses it, and it has no italic. */
  'JetBrains Mono': [{ file: 'JetBrainsMono.ttf', italic: false, weight: [100, 1000] }],
};

/** Bundled families that have small capitals. For the others they are synthesised. */
export const BUNDLED_SMCP = new Set(['Literata', 'Charis']);

/** A font file, with the name of its family in the engine. */
export type FontFile = [family: string, file: string];

/** The bits of a face (`Faces`). Italic and bold are the same as in `Style`. */
const ITALIC = 1,
  BOLD = 2,
  MONO = 4,
  REGULAR = 8;

/** The files that text in these faces is drawn with, for a theme's families and weights. They are,
 *  for each face, the core of the first family, and for each character beyond ASCII the first file
 *  that `has` it. */
export function filesFor(
  { chain, wght, bold }: { chain: string[]; wght: number; bold: number },
  faces: Faces,
  has: (file: string, c: number) => boolean,
): FontFile[] {
  // The sections of a book share most of their characters, so each face's are collected first.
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
      .flatMap(f => PARTS.map(part => partOf(f, part)))
      .flatMap((f): FontFile[] => {
        const file = fileAt(f, weight, !!(face & ITALIC));
        return file ? [[f, file]] : [];
      });
    for (const f of [from[0], ...[...all].map(c => from.find(([, file]) => has(file, c.codePointAt(0)!)))])
      if (f) files.set(f[1], f);
  }
  return [...files.values()];
}
