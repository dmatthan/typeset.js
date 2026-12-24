// Checks the lists of bundled fonts against app/src/core/fonts.ts, which the engine loads them by:
//
//   - app/src/styles/fonts.css (written by subset-fonts.py) has each file with the same family,
//     style and weight;
//   - assets/fonts has the same files;
//   - each file is declared only for characters of its own part (scripts/font-parts.txt).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const CUT = 'scripts/font-parts.txt';

/** A line for each problem. */
export async function fontBreaches(root) {
  const read = f => readFileSync(join(root, f), 'utf8');
  const { BUNDLED, partWith } = await import(join(root, 'app/src/core/fonts.ts'));
  const bad = [];

  // file → family, style and weights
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
          `fonts: ${file} is ${want.get(file) ?? 'not listed'} in app/src/core/fonts.ts, ${have.get(file) ?? 'not listed'} in ${where}; they must match`,
        );
  };
  // A face has a file for a part only if it has characters of that part.
  for (const file of css.keys()) {
    const core = file.replace(/\.\w+\.ttf$/, '.ttf');
    if (faces.has(core)) faces.set(file, faces.get(core));
  }
  against(faces, css, 'app/src/styles/fonts.css');
  against(new Map([...faces.keys()].map(f => [f, 'there'])), disk, 'assets/fonts');

  // the parts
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
        `fonts: ${file} is declared for U+${stray.toString(16).toUpperCase()} in app/src/styles/fonts.css, which belongs to the part "${part(stray)}" (${CUT})`,
      );
    if ((partWith(has) || 'core') !== own)
      bad.push(`fonts: partWith() in app/src/core/fonts.ts does not recognise the part of ${file} from its characters`);
  }
  return bad;
}

const hex = h => parseInt(h, 16);
