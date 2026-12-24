// The hyphenation patterns in assets/hyph: files of the hypher crate, unchanged, for the languages
// in `LANGS` (crates/press/src/hyph.rs). Regenerating gives identical bytes; the nightly run checks
// this.
//
//   node scripts/hyph.mjs    fetches the crate and writes the files and their checksums (hyph.sums)
//
// `hyphBreaches` (used by rules.mjs) checks offline that the files match the languages and
// checksums.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const HYPHER = '0.1.8';
/** From the crates.io index. */
const CRATE_SHA256 = '45f2b4f6b5da34d400d4c112eadcc14512cc5d04307a8eee182586d9bebd7ce6';
const LICENSE = 'LICENSE-hypher-MIT';
const SUMS = 'scripts/hyph.sums';

const root = new URL('..', import.meta.url).pathname;
const sha256 = b => createHash('sha256').update(b).digest('hex');

/** The languages the engine hyphenates. */
function langs(root) {
  const src = readFileSync(join(root, 'crates/press/src/hyph.rs'), 'utf8');
  const list = /pub const LANGS: &\[&str\] = &\[([^\]]*)\];/.exec(src)?.[1] ?? '';
  return [...list.matchAll(/"([a-z]+)"/g)].map(m => m[1]);
}

/** The regular files in a tar archive, by path. */
function untar(tar) {
  const files = new Map();
  for (let at = 0; at + 512 <= tar.length;) {
    const head = tar.subarray(at, at + 512);
    if (head.every(b => b === 0)) break;
    const text = (a, b) => head.subarray(a, b).toString('latin1').replace(/\0.*$/s, '');
    const name = (text(345, 500) ? text(345, 500) + '/' : '') + text(0, 100);
    const size = parseInt(text(124, 136).trim() || '0', 8);
    const type = text(156, 157);
    if (type === '0' || type === '') files.set(name, tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/** The patterns and the licence from the crate, with their checksums. */
async function generate(root) {
  const url = `https://static.crates.io/crates/hypher/hypher-${HYPHER}.crate`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const crate = Buffer.from(await res.arrayBuffer());
  if (sha256(crate) !== CRATE_SHA256) throw new Error(`hypher ${HYPHER}: checksum mismatch`);
  const files = untar(gunzipSync(crate));
  const at = f => {
    const b = files.get(`hypher-${HYPHER}/${f}`);
    if (!b) throw new Error(`hypher ${HYPHER} has no ${f}`);
    return b;
  };
  const out = new Map(langs(root).map(l => [`${l}.bin`, at(`tries/${l}.bin`)]));
  out.set(LICENSE, at('LICENSE-MIT'));
  const sums = [...out].map(([f, b]) => `${sha256(b)}  ${f}\n`).join('');
  return { out, sums };
}

/** A line for each problem in assets/hyph. */
export function hyphBreaches(root) {
  const dir = join(root, 'assets/hyph');
  const bad = [];
  let sums;
  try {
    sums = new Map(
      readFileSync(join(root, SUMS), 'utf8')
        .trim()
        .split('\n')
        .map(l => l.split(/\s+/).reverse()),
    );
  } catch {
    return [`hyphenation: ${SUMS} is missing; run node scripts/hyph.mjs`];
  }
  const want = [...langs(root).map(l => `${l}.bin`), LICENSE];
  for (const f of new Set([...want, ...sums.keys()]))
    if (!want.includes(f) || !sums.has(f))
      bad.push(
        `hyphenation: ${f} is ${want.includes(f) ? 'needed but not' : 'not needed but'} in ${SUMS}; run node scripts/hyph.mjs`,
      );
  for (const f of readdirSync(dir))
    if (!sums.has(f)) bad.push(`hyphenation: assets/hyph/${f} is not listed in ${SUMS}; run node scripts/hyph.mjs`);
    else if (sha256(readFileSync(join(dir, f))) !== sums.get(f))
      bad.push(`hyphenation: assets/hyph/${f}: checksum mismatch; run node scripts/hyph.mjs`);
  for (const f of sums.keys())
    if (!readdirSync(dir).includes(f)) bad.push(`hyphenation: assets/hyph/${f} is missing; run node scripts/hyph.mjs`);
  return bad;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const dir = join(root, 'assets/hyph');
  const { out, sums } = await generate(root);
  for (const [f, b] of out) writeFileSync(join(dir, f), b);
  writeFileSync(join(root, SUMS), sums);
  console.log(`wrote assets/hyph from hypher ${HYPHER}`);
}
