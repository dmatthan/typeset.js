import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFileSync } from 'node:fs';

/** The elements that put the reader on a page: they ship as they are written. */
const ELEMENTS = new URL('../packages/typeset.js/src/typeset.js', import.meta.url);

/** typeset.js, beside the reader's page. */
function elements(): Plugin {
  return {
    name: 'elements',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'typeset.js', source: readFileSync(ELEMENTS) });
    },
  };
}

// The reader: one page (embed.html) and what it loads, addressed from where it is, so it
// works in any folder of any site. Built into the npm package, from which `npx typeset.js`
// copies it into a site; volumen.page is built from it too (scripts/site.sh).
export default defineConfig({
  plugins: [svelte(), elements()],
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
