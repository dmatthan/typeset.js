import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';

/** The web build for volumen.page (`TYPESET_WEB=1`): the app at /read, and the site's own
 *  page, privacy page, stylesheet and script (app/site/) at the root. Other builds (the
 *  desktop app's, the local preview) keep the app at /. */
const WEB = !!process.env.TYPESET_WEB;
/** The npm package's reader (`TYPESET_PACKAGE=1`): the reader alone, to put in a folder of
 *  any site, with typeset.js, the elements that place it on a page (packages/typeset.js/src). */
const PACKAGE = !!process.env.TYPESET_PACKAGE;
/** Where it is built: the package's own folder, from which `npx typeset.js` copies it into
 *  a site, and the release's zip is made. */
const PACKAGE_OUT = '../packages/typeset.js/reader/';
/** The elements' source. */
const ELEMENTS = new URL('../packages/typeset.js/src/typeset.js', import.meta.url);
const START = WEB ? '/read' : '/';
/** A page of the app's own, by its file. */
const PAGE = (f: string) => new URL(f, import.meta.url).pathname;

/** Writes the service worker (sw.js) into the web build: the build's own files are its
 *  shell, and a hash of them its version, so each build replaces the last. */
function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: () => !PACKAGE,
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter(f => !f.endsWith('.map'));
      // (pages by their address, not their file: a host may redirect /x.html to /x)
      const shell = [
        START,
        ...(WEB ? ['/embed'] : []),
        ...files.filter(f => !f.endsWith('.html')).map(f => '/' + f),
        '/app/manifest.webmanifest',
      ];
      const version = createHash('sha256').update(files.sort().join('\n')).digest('hex').slice(0, 12);
      const src = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version)
        .replace('__SHELL__', JSON.stringify(shell))
        .replace('__START__', START);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

/** The web build's layout: the app's page becomes read.html (served as /read), and the
 *  site's files go at the root. */
function website(): Plugin {
  return {
    name: 'site',
    apply: () => WEB,
    enforce: 'post',
    generateBundle(_, bundle) {
      // (a page renamed is taken out and emitted again: the bundler writes only what it emitted)
      const app = bundle['index.html'];
      if (app?.type === 'asset') {
        delete bundle['index.html'];
        this.emitFile({ type: 'asset', fileName: 'read.html', source: app.source });
      }
      const dir = new URL('./site/', import.meta.url);
      for (const f of readdirSync(dir))
        this.emitFile({ type: 'asset', fileName: f, source: readFileSync(new URL(f, dir)) });
      // the elements, for the site's own pages (its demos), beside its embed.html
      this.emitFile({ type: 'asset', fileName: 'typeset.js', source: readFileSync(ELEMENTS) });
    },
  };
}

/** The package's layout: the reader's page (embed.html, its only input) with typeset.js
 *  beside it, and none of the app's own extras (the sample, the site's headers, the install
 *  manifest). */
function packaged(): Plugin {
  return {
    name: 'package',
    apply: () => PACKAGE,
    enforce: 'post',
    generateBundle(_, bundle) {
      this.emitFile({ type: 'asset', fileName: 'typeset.js', source: readFileSync(ELEMENTS) });
      // a chunk no file names is never loaded, and goes: the bundler writes one for a dynamic
      // import its tree-shaking took out (the desktop's, behind `isTauri`, false here)
      const code = Object.values(bundle)
        .map(f => (f.type === 'chunk' ? f.code : String(f.source)))
        .join('\n');
      for (const [name, f] of Object.entries(bundle))
        if (f.type === 'chunk' && f.isDynamicEntry && !code.includes(name.slice(name.lastIndexOf('/') + 1)))
          delete bundle[name];
    },
    closeBundle() {
      const out = new URL(PACKAGE_OUT, import.meta.url).pathname;
      // (and the library's cover shadow: the package has no library of its own)
      for (const f of ['sample.epub', '_headers', 'app', 'ui/shadow-cover.png'])
        rmSync(out + f, { recursive: true, force: true });
    },
  };
}

// Tauri expects a fixed port and no clearing of its output.
export default defineConfig({
  plugins: [svelte(), website(), packaged(), serviceWorker()],
  base: PACKAGE ? './' : '/',
  define: { 'import.meta.env.TYPESET_PACKAGE': JSON.stringify(PACKAGE) },
  publicDir: '../assets',
  clearScreen: false,
  server: { port: 5193, strictPort: true, fs: { allow: ['..'] } },
  build: {
    target: 'es2022',
    outDir: PACKAGE ? PACKAGE_OUT : 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    sourcemap: false,
    // the pages, each with its own entry: the app's (index.html, main.ts) and a book's on
    // another site's page (embed.html, embed.ts: the site's /embed). The package has the
    // second alone, as it is.
    rolldownOptions: {
      input: [...(PACKAGE ? [] : [PAGE('index.html')]), PAGE('embed.html')],
    },
  },
  worker: { format: 'es' },
});
