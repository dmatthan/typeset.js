/** The families the reader ships (assets/fonts, served at /fonts). fonts.css declares
 *  them for the page; scripts/fonts.mjs holds every list of them to this one. Each file is a core (Latin, punctuation) with an extension beside it,
 *  `<file>.ext.ttf`, the rest of the font: the engine knows it as the family `<name>~ext`
 *  (scripts/subset-fonts.py writes both, and fonts.css). */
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

/** The files of a family that text at these weights is drawn with, upright and italic: for each
 *  weight the one CSS's font matching takes, as the engine does (`pick`, crates/press/src/shape.rs). */
export function filesAt(name: string, weights: number[]): BundledFile[] | undefined {
  const files = bundledFiles(name);
  if (!files) return undefined;
  const nearest = (w: number, italic: boolean) =>
    files.filter(f => f.italic === italic).sort((a, b) => far(w, a.weight) - far(w, b.weight))[0];
  const all = weights.flatMap(w => [nearest(w, false), nearest(w, true)]);
  return [...new Set(all.filter(Boolean))];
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
