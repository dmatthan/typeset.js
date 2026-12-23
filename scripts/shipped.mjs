// The JavaScript that ships as written, with no build of its own: the package's elements
// (copied into every site's reader), and the site's script and the worker that ends its old one.
// The size check, the module map and ESLint's config read it from here;
// app/tsconfig.published.json, .jscpd.json and the reader's `lint` script, which cannot import
// it, name the same files.
export const SHIPPED = [
  'packages/typeset.js/src/typeset.js',
  'packages/typeset.js/src/cover.js',
  'packages/typeset.js/src/steady.js',
  'site/public/site.js',
  'site/public/sw.js',
];
