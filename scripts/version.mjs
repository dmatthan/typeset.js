// The release version: the npm package's, kept in `packages/typeset.js/package.json`. A
// release is the tag `v` + that version.
//
//   node scripts/version.mjs              the version
//   node scripts/version.mjs --tag v0.4.0 and that the tag names it (the release workflows)
//
// Exits 1 and says so where it does not.
import { readFileSync } from 'node:fs';

const manifest = new URL('../packages/typeset.js/package.json', import.meta.url);

/** What is wrong with releasing `tag` as `version`, or null. */
export function tagProblem(tag, version) {
  return tag === `v${version}` ? null : `the tag ${tag} does not name the version ${version} (v${version})`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { version } = JSON.parse(readFileSync(manifest, 'utf8'));
  const tag = process.argv[process.argv.indexOf('--tag') + 1];
  const problem = process.argv.includes('--tag') ? tagProblem(tag, version) : null;
  if (problem) {
    console.error(`${problem}.`);
    process.exit(1);
  }
  console.log(version);
}
