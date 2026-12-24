// Prints the section of CHANGELOG.md for the package's version, without its heading: the notes of
// the GitHub release (.github/workflows/release.yml). rules.mjs checks that there is one.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function notes(root) {
  const { version } = JSON.parse(readFileSync(join(root, 'packages/typeset.js/package.json'), 'utf8'));
  const sections = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').split(/^## /m);
  const section = sections.find(s => s.startsWith(`${version} `)) ?? '';
  return section.split('\n').slice(1).join('\n').trim();
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(notes(new URL('..', import.meta.url).pathname));
