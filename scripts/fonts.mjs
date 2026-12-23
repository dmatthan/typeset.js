// The bundled fonts are listed wherever a side needs them, and held here to one inventory,
// app/src/core/fonts.ts (what the engine loads):
//
//   - app/src/styles/fonts.css: what the page declares (scripts/subset-fonts.py writes it):
//     each file's family, style and weight;
//   - assets/fonts: the files themselves, none missing and none unlisted;
//   - scripts/font-parts.txt: which part of a face each character is in: every character a file
//     is declared for (its unicode-range) is one of that part's.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const CUT = 'scripts/font-parts.txt';

/** Each disagreement, as a line to print. */
export async function fontBreaches(root) {
  const read = f => readFileSync(join(root, f), 'utf8');
  const { BUNDLED, partWith } = await import(join(root, 'app/src/core/fonts.ts'));
  const bad = [];

  // the inventory: file → its family, style and weights
  const faces = new Map();
  for (const fam of Object.keys(BUNDLED))
    for (const f of BUNDLED[fam]) faces.set(f.file, `${fam} ${f.italic ? 'italic' : 'normal'} ${f.weight.join('-')}`);

  const css = new Map();
  const declared = new Map();
  const face =
    /@font-face \{ font-family: "([^"]+)"; src: url\("\/fonts\/([^"]+)"\)[^;]*; font-weight: ([\d ]+); font-style: (\w+);[^}]*?unicode-range: ([^;]+); \}/g;
  for (const [, fam, file, weight, style, range] of read('app/src/styles/fonts.css').matchAll(face)) {
    const [lo, hi = lo] = weight.split(' ');
    css.set(file, `${fam} ${style} ${lo}-${hi}`);
    declared.set(file, range);
  }

  const disk = new Map(
    readdirSync(join(root, 'assets/fonts'))
      .filter(f => f.endsWith('.ttf'))
      .map(f => [f, 'there']),
  );

  const against = (want, have, where) => {
    for (const file of new Set([...want.keys(), ...have.keys()]))
      if (want.get(file) !== have.get(file))
        bad.push(
          `fonts: ${file} is ${want.get(file) ?? 'not listed'} in app/src/core/fonts.ts, ${have.get(file) ?? 'not listed'} in ${where} (the same, always)`,
        );
  };
  // (a face has a file for a part only where it has characters of it: those that are declared)
  for (const file of css.keys()) {
    const core = file.replace(/\.\w+\.ttf$/, '.ttf');
    if (faces.has(core)) faces.set(file, faces.get(core));
  }
  against(faces, css, 'app/src/styles/fonts.css');
  against(new Map([...faces.keys()].map(f => [f, 'there'])), disk, 'assets/fonts');

  // the cut: a file's characters are all of its own part, and tell which that is
  const parts = new Map();
  let ranges;
  for (const line of read(CUT).split('\n')) {
    const entry = line.split('#')[0].trim();
    if (/^[a-z]+$/.test(entry)) parts.set(entry, (ranges = []));
    else if (entry) ranges.push(entry.split('-').map(hex));
  }
  const part = c => [...parts].find(([, rs]) => rs.some(([a, b = a]) => a <= c && c <= b))?.[0] ?? 'ext';
  for (const [file, range] of declared) {
    const own = /\.(\w+)\.ttf$/.exec(file)?.[1] ?? 'core';
    const has = new Set();
    for (const [a, b = a] of range.split(', ').map(r => r.slice(2).split('-').map(hex)))
      for (let c = a; c <= b; c++) has.add(c);
    const stray = [...has].find(c => part(c) !== own);
    if (stray !== undefined)
      bad.push(
        `fonts: ${file} is declared for U+${stray.toString(16).toUpperCase()} in app/src/styles/fonts.css, which is of the part "${part(stray)}" (${CUT})`,
      );
    if ((partWith(has) || 'core') !== own)
      bad.push(`fonts: ${file} is not told by its characters (partWith, app/src/core/fonts.ts)`);
  }
  return bad;
}

const hex = h => parseInt(h, 16);
