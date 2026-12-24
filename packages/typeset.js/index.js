// The package's entry, for a site's own script or a bundler. The reader's folder is then not beside
// this file. It is expected at /typeset/, and serveFrom() sets another path.
import { serveFrom } from './reader/typeset.js';
serveFrom('/typeset/');
export { open, serveFrom } from './reader/typeset.js';
