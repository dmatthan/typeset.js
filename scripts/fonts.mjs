// The bundled fonts are listed wherever a side needs them, and held here to one inventory,
// app/src/core/fonts.ts (what the engine loads):
//
//   - app/src/styles/fonts.css: what the page declares (scripts/subset-fonts.py writes it):
//     each file's family, style and weight;
//   - assets/fonts: the files themselves, none missing and none unlisted;
//   - scripts/core-ranges.txt: where subset-fonts.py cut each face: a core file's unicode-range
//     (the characters it has) is all within these ranges, an extension's all outside them.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const CUT = 'scripts/core-ranges.txt';

/** Each disagreement, as a line to print. */
export async function fontBreaches(root) {
  const read = f => readFileSync(join(root, f), 'utf8');
  const { BUNDLED, bundledFiles } = await import(join(root, 'app/src/core/fonts.ts'));
  const bad = [];

  // the inventory: file → its family, style and weights
  const faces = new Map();
  for (const fam of Object.keys(BUNDLED))
    for (const name of [fam, fam + '~ext'])
      for (const f of bundledFiles(name))
        faces.set(f.file, `${fam} ${f.italic ? 'italic' : 'normal'} ${f.weight.join('-')}`);

  const css = new Map();
  const ranges = new Map();
  const face =
    /@font-face \{ font-family: "([^"]+)"; src: url\("\/fonts\/([^"]+)"\)[^;]*; font-weight: ([\d ]+); font-style: (\w+);[^}]*?unicode-range: ([^;]+); \}/g;
  for (const [, fam, file, weight, style, range] of read('app/src/styles/fonts.css').matchAll(face)) {
    const [lo, hi = lo] = weight.split(' ');
    css.set(file, `${fam} ${style} ${lo}-${hi}`);
    ranges.set(file, range);
  }

  const disk = new Map(
    readdirSync(join(root, 'assets/fonts'))
      .filter(f => f.endsWith('.ttf'))
      .map(f => [f, 'there']),
  );
  const there = new Map([...faces.keys()].map(f => [f, 'there']));

  const against = (want, have, where) => {
    for (const file of new Set([...want.keys(), ...have.keys()]))
      if (want.get(file) !== have.get(file))
        bad.push(
          `fonts: ${file} is ${want.get(file) ?? 'not listed'} in app/src/core/fonts.ts, ${have.get(file) ?? 'not listed'} in ${where} (the same, always)`,
        );
  };
  against(faces, css, 'app/src/styles/fonts.css');
  against(there, disk, 'assets/fonts');

  // the cut: a core file's characters are all among the core ranges, an extension's none of them
  const pairs = (text, sep) => text.split(sep).map(r => r.split('-').map(h => parseInt(h, 16)));
  const lines = read(CUT)
    .split('\n')
    .map(l => l.split('#')[0].trim());
  const core = pairs(lines.filter(Boolean).join(' '), ' ');
  for (const [file, range] of ranges) {
    const ext = file.endsWith('.ext.ttf');
    const wrong = pairs(range.replaceAll('U+', ''), ', ').find(([a, b = a]) =>
      ext ? core.some(([c, d = c]) => a <= d && c <= b) : !core.some(([c, d = c]) => c <= a && b <= d),
    );
    if (wrong)
      bad.push(
        `fonts: ${file}'s unicode-range in app/src/styles/fonts.css ${ext ? 'reaches into' : 'goes beyond'} ${CUT} (U+${wrong.map(hex).join('-')})`,
      );
  }
  return bad;
}

const hex = n => n.toString(16).toUpperCase();
