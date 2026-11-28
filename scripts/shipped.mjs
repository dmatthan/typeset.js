// The JavaScript that ships as written, with no build of its own: the package's elements
// (copied into every site's reader), the web build's service worker and the site's script.
// The size, complexity and module-map checks read it from here; app/tsconfig.published.json
// and .jscpd.json, which cannot import it, name the same files.
export const SHIPPED = ['packages/typeset.js/src/typeset.js', 'app/sw.js', 'app/site/site.js'];
