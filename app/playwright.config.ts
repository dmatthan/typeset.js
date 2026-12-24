import { defineConfig } from '@playwright/test';

// The projects given with --project, or none for all of them. Each web server below starts only
// for the projects that use it.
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
  use: { baseURL: 'http://localhost:5193', viewport: { width: 1280, height: 820 }, trace: 'retain-on-failure' },
  webServer: [
    // the dev server
    ...forProjects(['chromium', 'firefox', 'webkit'], {
      command: 'npx vite --port 5193',
      url: 'http://localhost:5193/embed.html',
      reuseExistingServer: !process.env.CI,
    }),
    // the website as built; the preview server answers /privacy with privacy.html, as its host does
    ...forProjects(['site'], {
      command: '../scripts/site.sh && exec npx vite preview --outDir ../site/dist --port 4174 --strictPort',
      url: 'http://localhost:4174',
      reuseExistingServer: false,
      timeout: 120_000,
    }),
    // a static site with the package's reader in a folder
    ...forProjects(['package'], {
      command:
        '../scripts/package-site.sh && exec python3 -m http.server 8791 --bind 127.0.0.1 --directory package-site 2>/dev/null',
      url: 'http://127.0.0.1:8791/',
      reuseExistingServer: false,
      timeout: 180_000,
    }),
  ],
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' }, testIgnore: /(site|package[\w-]*)\.spec/ },
    {
      name: 'firefox',
      use: { browserName: 'firefox' },
      testIgnore: /(site|phone|package[\w-]*)\.spec/,
    },
    // Safari's engine. It occasionally drops a new page's first load, so CI tries a test twice
    {
      name: 'webkit',
      use: { browserName: 'webkit' },
      retries: process.env.CI ? 1 : 0,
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
