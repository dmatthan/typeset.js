/** Themes as files (`typeset-theme/1`): writing them, reading them, and a description of the format
 *  for an AI. */
import { BUNDLED } from '../core/fonts';
import { contrast, fitContrast, hexToRgb } from './color';
import { STOCK, type Palette } from './palette';
import { kindOf, type Options, type Theme, type TypeSpec } from './themes.svelte';

export const FORMAT = 'typeset-theme/1';

export function exportTheme(t: Theme): string {
  const p = (x: Palette | null, mode: 'light' | 'dark') => x ?? STOCK[mode];
  return JSON.stringify(
    {
      format: FORMAT,
      name: t.name,
      font: {
        family: t.type.family,
        fallback: t.type.fallback,
        weight: t.type.weight,
        boldWeight: t.type.bold,
        boldTextWeight: t.type.boldText,
        axes: t.type.axes,
      },
      layout: {
        size: t.size,
        lineSpacing: t.options.lineSpacing,
        characterSpacing: t.options.charSpacing,
        wordSpacing: t.options.wordSpacing,
        margins: t.options.margins,
        justify: t.options.justify,
        hyphenate: t.options.hyphenate,
        boldText: t.options.boldText,
      },
      light: p(t.light, 'light'),
      dark: p(t.dark, 'dark'),
    },
    null,
    2,
  );
}

const clamp = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
/** Reads a theme file (or pasted text, a code fence around it is fine). Out-of-range
 *  numbers are clamped and colours too faint to read are darkened; each repair is noted. */
export function parseTheme(text: string): { theme: Theme; notes: string[] } | { error: string } {
  let j: any;
  const body = text
    .trim()
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/```\s*$/, '');
  try {
    j = JSON.parse(body);
  } catch {
    return { error: 'This is not a theme: it is not valid JSON.' };
  }
  if (!j || typeof j !== 'object') return { error: 'This is not a theme.' };
  if (j.format && j.format !== FORMAT)
    return { error: `This theme is in a format this version does not read (${String(j.format)}).` };
  const notes: string[] = [];
  const f = j.font ?? {},
    l = j.layout ?? {};
  const family = typeof f.family === 'string' && f.family.trim() ? f.family.trim().slice(0, 80) : 'Literata';
  const fallback: 'serif' | 'sans' = f.fallback === 'sans' || f.fallback === 'serif' ? f.fallback : kindOf(family);
  const weight = clamp(f.weight, 200, 800, 400);
  const axes: Record<string, number> = {};
  if (f.axes && typeof f.axes === 'object')
    for (const [k, v] of Object.entries(f.axes))
      if (/^[A-Za-z0-9 ]{4}$/.test(k) && k !== 'wght' && k !== 'opsz' && typeof v === 'number') axes[k] = v;
  const type: TypeSpec = {
    family,
    fallback,
    weight,
    bold: clamp(f.boldWeight, weight + 100, 1000, Math.min(900, weight + 250)),
    boldText: clamp(f.boldTextWeight, weight, 900, Math.min(900, weight + 100)),
    axes,
  };
  const options: Options = {
    boldText: l.boldText === true,
    lineSpacing: clamp(l.lineSpacing, 1, 2, 1.2),
    charSpacing: Math.round(clamp(l.characterSpacing, -10, 10, 0)),
    wordSpacing: Math.round(clamp(l.wordSpacing, -50, 50, 0)),
    margins: Math.round(clamp(l.margins, -10, 10, 0)),
    justify: l.justify !== false,
    hyphenate: l.hyphenate !== false,
  };
  const pal = (x: any, mode: 'light' | 'dark'): Palette => {
    const s = STOCK[mode];
    const hex = (v: unknown, d: string) => (typeof v === 'string' && hexToRgb(v) ? v.toLowerCase() : d);
    const paper = hex(x?.paper, s.paper);
    let ink = hex(x?.ink, s.ink),
      accent = hex(x?.accent, s.accent);
    if (contrast(paper, ink) < 7) {
      ink = fitContrast(paper, ink, 7, 21);
      notes.push(`The ${mode} ink was too faint on its paper; it is now ${mode === 'dark' ? 'lighter' : 'darker'}.`);
    }
    if (contrast(paper, accent) < 3) {
      accent = fitContrast(paper, accent, 3.2, 21);
      notes.push(`The ${mode} accent was hard to see; it is now stronger.`);
    }
    return { paper, ink, accent };
  };
  const name = typeof j.name === 'string' && j.name.trim() ? j.name.trim().slice(0, 40) : 'Untitled';
  const size = Math.round(clamp(l.size, 12, 22, 13));
  const theme: Theme = {
    id: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    name,
    size,
    type,
    options,
    light: pal(j.light, 'light'),
    dark: pal(j.dark, 'dark'),
  };
  return { theme, notes };
}

/** A brief another AI can follow to design a theme the reader imports as it is. */
export function aiBrief(): string {
  const fonts = Object.keys(BUNDLED).join(', ');
  return `Design a reading theme for an e-book reader. Reply with one JSON object and nothing else, in exactly this format:

{
  "format": "${FORMAT}",
  "name": "Short name, at most 24 characters",
  "font": {
    "family": "a font family name (see below)",
    "fallback": "serif" or "sans" (which kind the family is),
    "weight": body weight 300–500,
    "boldWeight": weight of bold and headings, 550–800,
    "boldTextWeight": body weight when the reader turns on Bold Text, 450–600,
    "axes": {} or variable-font axes other than wght and opsz, e.g. { "SOFT": 50 }
  },
  "layout": {
    "size": the type size on a phone, 13–18 (13 for a face of usual proportions, more for one with small letters or a lighter mood),
    "lineSpacing": 1.15–1.6 (1.2 suits most book faces),
    "characterSpacing": integer percent of the size, -2 to 6 (usually 0),
    "wordSpacing": integer percent of the size, -4 to 20 (usually 0),
    "margins": integer -10 to 10 (0 is a tenth of the page each side; higher is wider margins, a shorter line),
    "justify": true (justified and hyphenated reads best; false only for a deliberately ragged look),
    "hyphenate": true (false only for a deliberately unbroken look),
    "boldText": false (true only for a deliberately heavy theme)
  },
  "light": { "paper": "#rrggbb", "ink": "#rrggbb", "accent": "#rrggbb" },
  "dark":  { "paper": "#rrggbb", "ink": "#rrggbb", "accent": "#rrggbb" }
}

Rules:
- The family must be one the reader has. Shipped with the reader: ${fonts}.
- Ink on paper needs a contrast ratio of at least 7:1 and should stay under about 15:1; pure black on pure white is harsh for long reading.
- Paper should be quiet: low saturation. The accent marks headings, highlights and controls and needs at least 3:1 on the paper.
- The dark palette is the same theme by night, not an inversion: a dim, slightly warm or cool paper with soft, light ink.
- Give the theme a mood and let every number serve it.`;
}
