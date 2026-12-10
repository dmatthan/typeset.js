// The hyphenation patterns in assets/hyph: the compiled tries of the hypher crate, at one
// version, for the languages the press offers (`LANGS` in crates/press/src/hyph.rs). The
// press reads hypher's format itself, so the files are hypher's own, byte for byte.
//
//   node scripts/hyph.mjs    fetch the crate, check it, write the files and their checksums
//                            (scripts/hyph.sums: kept here, since assets/ is served as it is)
//
// (made again, the files are the same bytes: the nightly run's check that they are hypher's)
//
// `hyphBreaches` (the fast gate, offline): every language's file is here and matches its
// checksum, and nothing else is.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const HYPHER = '0.1.8';
/** The crate's checksum as crates.io's index records it. */
const CRATE_SHA256 = '45f2b4f6b5da34d400d4c112eadcc14512cc5d04307a8eee182586d9bebd7ce6';
const LICENSE = 'LICENSE-hypher-MIT';
const SUMS = 'scripts/hyph.sums';

const root = new URL('..', import.meta.url).pathname;
const sha256 = b => createHash('sha256').update(b).digest('hex');

/** The press's languages, as it lists them. */
function langs(root) {
  const src = readFileSync(join(root, 'crates/press/src/hyph.rs'), 'utf8');
  const list = /pub const LANGS: &\[&str\] = &\[([^\]]*)\];/.exec(src)?.[1] ?? '';
  return [...list.matchAll(/"([a-z]+)"/g)].map(m => m[1]);
}

/** A tar's regular files, by path. */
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

/** The files as they should be: each language's trie and the licence, with their checksums. */
async function generate(root) {
  const url = `https://static.crates.io/crates/hypher/hypher-${HYPHER}.crate`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const crate = Buffer.from(await res.arrayBuffer());
  if (sha256(crate) !== CRATE_SHA256) throw new Error(`hypher ${HYPHER}: the crate's checksum is not the index's`);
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

/** Each way assets/hyph differs from its checksums and the press's languages. */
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
    return [`hyphenation: ${SUMS} is missing (node scripts/hyph.mjs writes it)`];
  }
  const want = [...langs(root).map(l => `${l}.bin`), LICENSE];
  for (const f of new Set([...want, ...sums.keys()]))
    if (!want.includes(f) || !sums.has(f))
      bad.push(
        `hyphenation: ${f} is ${want.includes(f) ? '' : 'not '}a file the press needs, ${sums.has(f) ? '' : 'not '}in ${SUMS}`,
      );
  for (const f of readdirSync(dir))
    if (!sums.has(f)) bad.push(`hyphenation: assets/hyph/${f} is in no list (node scripts/hyph.mjs)`);
    else if (sha256(readFileSync(join(dir, f))) !== sums.get(f))
      bad.push(`hyphenation: assets/hyph/${f} is not what ${SUMS} says (node scripts/hyph.mjs)`);
  for (const f of sums.keys())
    if (!readdirSync(dir).includes(f)) bad.push(`hyphenation: assets/hyph/${f} is missing (node scripts/hyph.mjs)`);
  return bad;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const dir = join(root, 'assets/hyph');
  const { out, sums } = await generate(root);
  for (const [f, b] of out) writeFileSync(join(dir, f), b);
  writeFileSync(join(root, SUMS), sums);
  console.log(`wrote assets/hyph from hypher ${HYPHER}`);
}
