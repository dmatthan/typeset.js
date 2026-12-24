import { build, defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/** The entry module of the package's custom elements. */
const ELEMENTS = new URL('../packages/typeset.js/src/typeset.js', import.meta.url).pathname;

/** Builds typeset.js next to the reader's page. The modules of the elements are put into one file,
 *  because a page loads imported files one after the other. What only some pages need (the cover of
 *  an EPUB, the box on a touch screen) stays in files of its own, with their own names. */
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
              // Not compressed: the minifier would join the parts of the URL in
              // packages/typeset.js/src/page.js into `new URL('embed.html', import.meta.url)`,
              // which a site's bundler takes for a file to copy.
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

/** Redirects the root of the dev server to the reader's page. */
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

// The reader is one page (embed.html) and the files that it loads. Their URLs are relative, so it
// works in any folder of a site. It is built into the npm package, from which `npx typeset.js`
// copies it into a site. volumen.page is built from it too (scripts/site.sh).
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
