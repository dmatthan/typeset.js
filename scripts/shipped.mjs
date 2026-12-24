// The JavaScript outside app/ that runs on pages: the package's elements, which the reader's build
// bundles into typeset.js (app/vite.config.ts), and the website's scripts. Used by rules.mjs,
// map.mjs and ESLint's config. app/tsconfig.published.json, .jscpd.json and the `lint` script in
// app/package.json name the same folders.
import { readdirSync } from 'node:fs';

export const SHIPPED = ['packages/typeset.js/src/', 'site/public/'].flatMap(dir =>
  readdirSync(new URL('../' + dir, import.meta.url))
    .filter(name => name.endsWith('.js'))
    .map(name => dir + name),
);
