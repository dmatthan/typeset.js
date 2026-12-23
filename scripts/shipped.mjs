// The JavaScript outside app/ that a site's pages run: the package's elements, which the reader's
// build joins into typeset.js (app/vite.config.ts), and volumen.page's own scripts, served as
// they are. The size check, the module map and ESLint's config read the list from here;
// app/tsconfig.published.json, .jscpd.json and the reader's `lint` script, which cannot import
// it, name the same folders.
import { readdirSync } from 'node:fs';

export const SHIPPED = ['packages/typeset.js/src/', 'site/public/'].flatMap(dir =>
  readdirSync(new URL('../' + dir, import.meta.url))
    .filter(name => name.endsWith('.js'))
    .map(name => dir + name),
);
