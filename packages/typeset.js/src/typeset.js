// Defines <typeset-book>, <typeset-open> and <typeset-library>.
//
//   <script type="module" src="/typeset/typeset.js"></script>
//   <typeset-book src="/books/sample.epub"></typeset-book>
//
// The reader runs in a frame. Its page is in the same folder as this file, which `npx typeset.js`
// copies into the site. If this file is bundled into the site's own script, serveFrom() sets the
// path of that folder, as index.js does. The README documents the attributes, events and methods,
// and index.d.ts has their types.

import { TypesetBook } from './book.js';
import { TypesetLibrary } from './library.js';
import { TypesetOpen } from './open.js';
import { define } from './page.js';

export { open } from './open.js';
export { serveFrom } from './page.js';

// In a microtask, so that a script that imports this can call serveFrom() before any frame loads.
queueMicrotask(() => {
  define('typeset-book', TypesetBook);
  define('typeset-open', TypesetOpen);
  define('typeset-library', TypesetLibrary);
});
