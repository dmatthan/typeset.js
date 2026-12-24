#!/usr/bin/env node
// Puts the reader in a folder of a site, to be served with it: `npx typeset.js [folder]`
// (public/typeset when none is named). Run again, it puts the newer one there in its place,
// beside whatever the site has added; a folder without a reader, not empty, is left alone.
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../reader/', import.meta.url));
const [arg, ...more] = process.argv.slice(2);
const usage = 'npx typeset.js [folder]   the reader, put in a folder of your site (public/typeset when none is named)';
if (arg === '-h' || arg === '--help') {
  console.log(usage);
  process.exit(0);
}
if (arg?.startsWith('-') || more.length) {
  console.error(usage);
  process.exit(1);
}
if (!existsSync(from)) {
  console.error('This copy of the package has no reader in it. In a clone, build it first: npm --prefix app run build');
  process.exit(1);
}
const to = resolve(arg ?? 'public/typeset');
const isReader = d => existsSync(resolve(d, 'embed.html')) && existsSync(resolve(d, 'typeset.js'));

if (existsSync(to) && (!statSync(to).isDirectory() || readdirSync(to).length)) {
  if (!isReader(to)) {
    console.error(
      `${relative('.', to) || to} is not a reader's folder: nothing was written. Name a new folder, or an empty one.`,
    );
    process.exit(1);
  }
  // the last version's scripts and styles, which the new one's do not write over (each is
  // named by its contents): those its page names, and those they name in turn; the rest of
  // the folder may be the site's own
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

// where it is served: the path under the site's public folder (public/, static/), as most
// frameworks serve it; else said as a guess
const parts = relative('.', to).split(sep);
const pub = parts.findLastIndex(p => p === 'public' || p === 'static');
const served = '/' + (pub >= 0 ? parts.slice(pub + 1) : parts.slice(-1)).join('/') + '/';
console.log(`The reader is in ${relative('.', to) || to}. Served at ${served}, a page shows a book with:

  <script type="module" src="${served}typeset.js"></script>
  <typeset-book src="/books/your-book.epub"></typeset-book>
${served === '/typeset/' ? '' : `\n(imported into a script of the site's own: serveFrom('${served}') first)\n`}`);
