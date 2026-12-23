// A book on any page: <typeset-book>, <typeset-open> and <typeset-library>.
//
//   <script type="module" src="/typeset/typeset.js"></script>
//   <typeset-book src="/books/sample.epub"></typeset-book>
//
// The reader runs in a frame from the folder this file is in, the site's own (`npx typeset.js
// public/typeset` puts it there); a copy of this file bundled into the site's own script is
// told where that folder is served: serveFrom('/typeset/') (the package's entry, index.js,
// says so). What the elements take, tell and do is in the package's README, and typed in
// index.d.ts.

import { TypesetBook } from './book.js';
import { TypesetLibrary } from './library.js';
import { TypesetOpen } from './open.js';
import { inBrowser } from './page.js';

export { open } from './open.js';
export { serveFrom } from './page.js';

// (once the script importing this has run: a serveFrom of its comes before any frame)
queueMicrotask(() => {
  if (!inBrowser) return;
  if (!customElements.get('typeset-book')) customElements.define('typeset-book', TypesetBook);
  if (!customElements.get('typeset-open')) customElements.define('typeset-open', TypesetOpen);
  if (!customElements.get('typeset-library')) customElements.define('typeset-library', TypesetLibrary);
});
