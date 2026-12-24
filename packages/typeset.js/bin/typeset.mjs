#!/usr/bin/env node
// The command `npx typeset.js [folder]`: copies the reader into a folder of a site, by default
// public/typeset. If the folder has a reader, it is updated, and other files in the folder stay. A
// folder that has files but no reader is refused.
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../reader/', import.meta.url));
const [arg, ...more] = process.argv.slice(2);
const usage =
  'Usage: npx typeset.js [folder]\nCopies the reader into a folder of your site (public/typeset if none is given).';
if (arg === '-h' || arg === '--help') {
  console.log(usage);
  process.exit(0);
}
if (arg?.startsWith('-') || more.length) {
  console.error(usage);
  process.exit(1);
}
if (!existsSync(from)) {
  console.error('The reader has not been built. In a clone of the repository, run: npm --prefix app run build');
  process.exit(1);
}
const to = resolve(arg ?? 'public/typeset');
const isReader = d => existsSync(resolve(d, 'embed.html')) && existsSync(resolve(d, 'typeset.js'));

if (existsSync(to) && (!statSync(to).isDirectory() || readdirSync(to).length)) {
  if (!isReader(to)) {
    console.error(
      `${relative('.', to) || to} is not an empty folder, and does not contain the reader. Nothing was copied.`,
    );
    process.exit(1);
  }
  // Deletes the scripts and styles of the earlier version. The new ones do not replace them, because
  // each has a hash of its content in its name. They are found from embed.html, by the names in it
  // and in the files that it names. Any other file may be the site's own.
  const assets = resolve(to, 'assets');
  const named = existsSync(assets) ? readdirSync(assets).filter(f => /-[\w-]{8}\.(js|css|wasm)$/.test(f)) : [];
  const left = new Set(named);
  const drop = file => {
    const text = readFileSync(file, 'utf8');
    for (const name of left)
      if (text.includes(name)) {
        left.delete(name);
        drop(resolve(assets, name));
        rmSync(resolve(assets, name));
      }
  };
  drop(resolve(to, 'embed.html'));
}
cpSync(from, to, { recursive: true });

// The path that the folder is probably served at: the part below public/ or static/, as in most
// frameworks, or the folder's own name.
const parts = relative('.', to).split(sep);
const pub = parts.findLastIndex(p => p === 'public' || p === 'static');
const served = '/' + (pub >= 0 ? parts.slice(pub + 1) : parts.slice(-1)).join('/') + '/';
console.log(`Copied the reader to ${relative('.', to) || to}. If that folder is served at ${served}, a page shows a book with:

  <script type="module" src="${served}typeset.js"></script>
  <typeset-book src="/books/your-book.epub"></typeset-book>
${served === '/typeset/' ? '' : `\nA script that imports typeset.js from npm calls serveFrom('${served}') first.\n`}`);
