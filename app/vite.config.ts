import { build, defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/** The elements that put the reader on a page. */
const ELEMENTS = new URL('../packages/typeset.js/src/typeset.js', import.meta.url).pathname;

/** typeset.js, beside the reader's page: the elements' modules in one file, since a page that
 *  loads it waits for each file it names in turn; what only some pages need (an EPUB's cover, a
 *  box on a touch screen) in files of their own, by their names. */
function elements(): Plugin {
  return {
    name: 'elements',
    apply: 'build',
    async generateBundle() {
      const built = await build({
        configFile: false,
        publicDir: false,
        logLevel: 'warn',
        build: {
          write: false,
          target: 'es2022',
          modulePreload: false,
          lib: { entry: ELEMENTS, formats: ['es'] },
          rolldownOptions: {
            output: {
              entryFileNames: '[name].js',
              chunkFileNames: '[name].js',
              // (not compressed: `new URL('embed.html', import.meta.url)`, folded into one, is a
              // file for a site's own bundler to copy; packages/typeset.js/src/page.js)
              minify: { compress: false, mangle: true, codegen: true },
            },
          },
        },
      });
      for (const { output } of [built].flat() as { output: { fileName: string; code: string }[] }[])
        for (const { fileName, code } of output) this.emitFile({ type: 'asset', fileName, source: code });
    },
  };
}

/** The dev server's front door: the reader's page, which says what its address is missing. */
function frontDoor(): Plugin {
  return {
    name: 'front-door',
    configureServer(server) {
      server.middlewares.use('/', (req, res, next) => {
        if (req.url !== '/') return next();
        res.writeHead(302, { location: '/embed.html' }).end();
      });
    },
  };
}

// The reader: one page (embed.html) and what it loads, addressed from where it is, so it
// works in any folder of any site. Built into the npm package, from which `npx typeset.js`
// copies it into a site; volumen.page is built from it too (scripts/site.sh).
export default defineConfig({
  plugins: [svelte(), elements(), frontDoor()],
  base: './',
  publicDir: '../assets',
  clearScreen: false,
  server: { port: 5193, strictPort: true, fs: { allow: ['..'] } },
  build: {
    target: 'es2022',
    outDir: '../packages/typeset.js/reader',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    sourcemap: false,
    rolldownOptions: { input: new URL('embed.html', import.meta.url).pathname },
  },
  worker: { format: 'es' },
});
