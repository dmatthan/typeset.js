import { defineConfig } from '@playwright/test';

// The projects this run names (--project=a or --project a; none named, all of them): each
// web server below starts only for the projects that use it.
const named = process.argv.flatMap((a, i, all) =>
  a.startsWith('--project=') ? [a.slice('--project='.length)] : a === '--project' ? [all[i + 1]] : [],
);
const forProjects = <T>(projects: string[], server: T): T[] =>
  !named.length || projects.some(p => named.includes(p)) ? [server] : [];

export default defineConfig({
  testDir: 'tests',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  // (every project keeps a failing test's trace)
  use: { baseURL: 'http://localhost:5193', viewport: { width: 1280, height: 820 }, trace: 'retain-on-failure' },
  webServer: [
    // the dev server: the reader's suites in each browser
    ...forProjects(['chromium', 'firefox', 'webkit'], {
      command: 'npx vite --port 5193',
      url: 'http://localhost:5193/embed.html',
      reuseExistingServer: !process.env.CI,
    }),
    // volumen.page as it is built (served with /privacy for privacy.html, as its host does)
    ...forProjects(['site'], {
      command: '../scripts/site.sh && exec npx vite preview --outDir ../site/dist --port 4174 --strictPort',
      url: 'http://localhost:4174',
      reuseExistingServer: false,
      timeout: 120_000,
    }),
    // typeset.js in a folder of an ordinary site (Python's server), put there as the package
    // does (npx typeset.js), with a page and books; the package itself at /pkg/typeset.js/
    ...forProjects(['package'], {
      command:
        'npx vite build --logLevel warn && rm -rf package-site && mkdir -p package-site/books && node ../packages/typeset.js/bin/typeset.mjs package-site/typeset >/dev/null && mkdir -p package-site/pkg && cp -r ../packages/typeset.js package-site/pkg/ && cp ../examples/blog/index.html package-site/ && mkdir -p package-site/library && cp ../examples/library/* package-site/library/ && cp ../site/public/sample.epub package-site/books/meditations.epub && cp ../bench/fixtures/tables.epub package-site/books/ && exec python3 -m http.server 8791 --bind 127.0.0.1 --directory package-site',
      url: 'http://127.0.0.1:8791/',
      reuseExistingServer: false,
      timeout: 180_000,
    }),
  ],
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' }, testIgnore: /(site|package[\w-]*)\.spec/ },
    // readers on Firefox: the same interactions (run with --project=firefox)
    {
      name: 'firefox',
      use: { browserName: 'firefox' },
      testIgnore: /(site|phone|package[\w-]*)\.spec/,
    },
    // Safari's engine (Playwright's WebKit; on some Linux distributions it needs Ubuntu's
    // libraries linked into its folder). It loses a fresh page's first load now and then: on
    // CI a test is tried three times
    {
      name: 'webkit',
      use: { browserName: 'webkit' },
      retries: process.env.CI ? 2 : 0,
      testIgnore: /(site|package[\w-]*)\.spec/,
    },
    { name: 'site', use: { browserName: 'chromium', baseURL: 'http://localhost:4174' }, testMatch: /site\.spec/ },
    {
      name: 'package',
      use: { browserName: 'chromium', baseURL: 'http://127.0.0.1:8791' },
      testMatch: /package[\w-]*\.spec/,
    },
  ],
});
