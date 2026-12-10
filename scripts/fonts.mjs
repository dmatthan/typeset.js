// The bundled fonts are listed wherever a side needs them, and held here to one inventory,
// app/src/core/fonts.ts (what the web build's engine loads):
//
//   - src-tauri/src/fonts.rs: what the desktop's engine embeds, each family as the engine
//     names it ("Name" a core file, "Name~ext" its extension);
//   - app/src/styles/fonts.css: what the page declares (scripts/subset-fonts.py writes it):
//     each file's family, style and weight;
//   - assets/fonts: the files themselves, none missing and none unlisted;
//   - crates/engine/core-ranges.txt: where subset-fonts.py cut each face, and what the engine
//     takes a core file to hold; every core file's unicode-range is exactly these ranges, and
//     no extension's reaches into them (else the page and the engine pick different files).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Each disagreement, as a line to print. */
export async function fontBreaches(root) {
  const read = f => readFileSync(join(root, f), 'utf8');
  const { BUNDLED, bundledFiles } = await import(join(root, 'app/src/core/fonts.ts'));
  const bad = [];

  // the inventory: file → its family, style and weights; file → the engine's family
  const faces = new Map();
  const engine = new Map();
  for (const fam of Object.keys(BUNDLED))
    for (const name of [fam, fam + '~ext'])
      for (const f of bundledFiles(name)) {
        faces.set(f.file, `${fam} ${f.italic ? 'italic' : 'normal'} ${f.weight.join('-')}`);
        engine.set(f.file, name);
      }

  const css = new Map();
  const ranges = new Map();
  const face =
    /@font-face \{ font-family: "([^"]+)"; src: url\("\/fonts\/([^"]+)"\)[^;]*; font-weight: ([\d ]+); font-style: (\w+);[^}]*?unicode-range: ([^;]+); \}/g;
  for (const [, fam, file, weight, style, range] of read('app/src/styles/fonts.css').matchAll(face)) {
    const [lo, hi = lo] = weight.split(' ');
    css.set(file, `${fam} ${style} ${lo}-${hi}`);
    ranges.set(file, range);
  }

  const rs = new Map();
  const macro = /\nfonts! \{([\s\S]*?)\n\}/.exec(read('src-tauri/src/fonts.rs'))?.[1] ?? '';
  for (const [, fam, files] of macro.matchAll(/"([^"]+)": ([^;]+);/g))
    for (const [, file] of files.matchAll(/"([^"]+)"/g)) rs.set(file, fam);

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
  against(engine, rs, 'src-tauri/src/fonts.rs');
  against(there, disk, 'assets/fonts');

  // the cut: core files hold the core ranges exactly, extensions nothing of them
  const core = read('crates/engine/core-ranges.txt')
    .split('\n')
    .map(l => l.split('#')[0].trim())
    .filter(Boolean)
    .map(l => l.split('-').map(h => parseInt(h, 16)));
  const coreText = core.map(([a, b = a]) => 'U+' + (a === b ? hex(a) : `${hex(a)}-${hex(b)}`)).join(', ');
  for (const [file, range] of ranges) {
    if (!file.endsWith('.ext.ttf')) {
      if (range !== coreText)
        bad.push(`fonts: ${file}'s unicode-range in app/src/styles/fonts.css is not crates/engine/core-ranges.txt`);
      continue;
    }
    const overlap = range
      .split(', ')
      .map(r =>
        r
          .slice(2)
          .split('-')
          .map(h => parseInt(h, 16)),
      )
      .find(([a, b = a]) => core.some(([c, d = c]) => a <= d && c <= b));
    if (overlap)
      bad.push(
        `fonts: ${file}'s unicode-range in app/src/styles/fonts.css reaches into crates/engine/core-ranges.txt (U+${overlap.map(hex).join('-')})`,
      );
  }
  return bad;
}

const hex = n => n.toString(16).toUpperCase();
