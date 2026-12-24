/** What the package holds and what npx typeset.js puts in a folder of a site. */
import { expect, test } from './base';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { heardOf, hostPage, ready } from './page';

// (the pages as they come: an embed's storage is what the test of it checks; base.ts)
test.use({ motion: null });

test('the package holds the reader and nothing else: no build inputs', () => {
  const root = join(process.cwd(), '../packages/typeset.js/reader');
  const files = (function walk(d: string): string[] {
    return readdirSync(join(root, d), { withFileTypes: true }).flatMap(e =>
      e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)],
    );
  })('');
  // what the reader loads, and the faces' and patterns' licences
  const kinds = [
    /^embed\.html$/,
    /^(typeset|cover|steady)\.js$/,
    /^assets\/[\w-]+\.(js|css|wasm)$/,
    /^fonts\/[\w-]+(\.(sym|ext))?\.ttf$/,
    /^fonts\/[\w]+-OFL\.txt$/,
    /^hyph\/[\w-]+\.bin$/,
    /^hyph\/LICENSE-[\w-]+$/,
    /^ui\/shadow-(12|16)\.png$/,
  ];
  expect(files.filter(f => !kinds.some(k => k.test(f)))).toEqual([]);
  // every script is one another file loads: one nothing names is code that never runs
  const text = new Map(files.filter(f => /\.(html|js)$/.test(f)).map(f => [f, readFileSync(join(root, f), 'utf8')]));
  const named = (f: string) => [...text].some(([g, t]) => g !== f && t.includes(f.slice(f.lastIndexOf('/') + 1)));
  expect(files.filter(f => f.startsWith('assets/') && f.endsWith('.js') && !named(f))).toEqual([]);
  // the reader's page names only what is there, and nothing to install, nor the site's name
  const page = readFileSync(join(root, 'embed.html'), 'utf8');
  expect([...page.matchAll(/(?:href|src)="\.\/([^"#?]+)"/g)].map(m => m[1]).filter(f => !files.includes(f))).toEqual(
    [],
  );
  expect(page).not.toMatch(/manifest|apple-|theme-color|Volumen/);
});

test("the reader's policy is the site's /embed's: one page, its own, the header there adding frame-ancestors alone", () => {
  const policy = (html: string) => /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1];
  const built = policy(readFileSync(join(process.cwd(), '../packages/typeset.js/reader/embed.html'), 'utf8'));
  expect(built).toContain("default-src 'self'");
  // the page's source, which the site's /embed is built from as well
  expect(built).toBe(policy(readFileSync(join(process.cwd(), 'embed.html'), 'utf8')));
  // and the site's header for /embed says what a page cannot, and nothing else
  const headers = readFileSync(join(process.cwd(), '../site/public/_headers'), 'utf8');
  const embed = /^\/embed\n((?:[ \t]+.*\n)*)/m.exec(headers)?.[1] ?? '';
  expect([...embed.matchAll(/^[ \t]+Content-Security-Policy: (.+)$/gm)].map(m => m[1])).toEqual(['frame-ancestors *']);
});

test("a site's own bundler is given no file to copy: the reader's page is served, not bundled", () => {
  const built = readFileSync(join(process.cwd(), '../packages/typeset.js/reader/typeset.js'), 'utf8');
  // (a bundler takes `new URL('a literal', import.meta.url)` for a file of its own)
  expect(built).toContain('import.meta.url');
  expect(built).not.toMatch(/new URL\(\s*['"`][^)]*import\.meta\.url/);
});

test('npx typeset.js puts the reader in a folder of the site, puts it there again over itself, and writes over nothing else', () => {
  const bin = join(process.cwd(), '../packages/typeset.js/bin/typeset.mjs'),
    site = mkdtempSync(join(tmpdir(), 'typeset-'));
  const run = (...args: string[]) => execFileSync('node', [bin, ...args], { cwd: site, stdio: 'pipe' }).toString();
  // (no folder named: public/typeset, served as /typeset/, what the package's entry expects)
  const said = run();
  expect(
    existsSync(join(site, 'public/typeset/embed.html')) && existsSync(join(site, 'public/typeset/typeset.js')),
  ).toBe(true);
  expect(said).toContain('<script type="module" src="/typeset/typeset.js"></script>');
  // again (a newer version): what is gone from it goes from the folder too (a script the last
  // one's page named, and what that script named)
  writeFileSync(join(site, 'public/typeset/assets/old-1234abcd.js'), 'import "./older-5678efgh.js"');
  writeFileSync(join(site, 'public/typeset/assets/older-5678efgh.js'), '');
  appendFileSync(join(site, 'public/typeset/embed.html'), '<script src="./assets/old-1234abcd.js"></script>');
  run('public/typeset');
  expect(readdirSync(join(site, 'public/typeset/assets'))).toEqual(
    readdirSync(join(process.cwd(), '../packages/typeset.js/reader/assets')),
  );
  // a folder with anything else in it is left as it is
  mkdirSync(join(site, 'public/books'));
  writeFileSync(join(site, 'public/books/index.html'), 'mine');
  expect(() => run('public/books')).toThrow(/does not contain the reader/);
  expect(readdirSync(join(site, 'public/books'))).toEqual(['index.html']);
  expect(readFileSync(join(site, 'public/books/index.html'), 'utf8')).toBe('mine');
});

test("npx typeset.js, run again, keeps what is the site's own in the reader's folder", () => {
  const bin = join(process.cwd(), '../packages/typeset.js/bin/typeset.mjs'),
    site = mkdtempSync(join(tmpdir(), 'typeset-'));
  const run = () => execFileSync('node', [bin, 'public'], { cwd: site, stdio: 'pipe' });
  run();
  const mine = ['books/a.epub', 'index.html', 'assets/img/logo.png', 'assets/site-B1x2y3z4.js'];
  for (const d of ['books', 'assets/img']) mkdirSync(join(site, 'public', d));
  for (const f of mine) writeFileSync(join(site, 'public', f), 'mine');
  run();
  expect(mine.filter(f => !existsSync(join(site, 'public', f)))).toEqual([]);
});

test('npx typeset.js, given an option it does not have, or two folders, writes nothing', () => {
  const bin = join(process.cwd(), '../packages/typeset.js/bin/typeset.mjs'),
    site = mkdtempSync(join(tmpdir(), 'typeset-'));
  for (const args of [['--version'], ['public', '--force'], ['public', 'typeset']]) {
    const r = spawnSync('node', [bin, ...args], { cwd: site, encoding: 'utf8' });
    expect([r.status, readdirSync(site)], args.join(' ')).toEqual([1, []]);
    expect(r.stderr).toContain('npx typeset.js [folder]');
  }
});

test('npx typeset.js, given a file, says so and leaves it', () => {
  const bin = join(process.cwd(), '../packages/typeset.js/bin/typeset.mjs'),
    site = mkdtempSync(join(tmpdir(), 'typeset-'));
  writeFileSync(join(site, 'page.html'), 'mine');
  const r = spawnSync('node', [bin, 'page.html'], { cwd: site, encoding: 'utf8' });
  expect([r.status, r.stderr]).toEqual([
    1,
    'page.html is not an empty folder, and does not contain the reader. Nothing was copied.\n',
  ]);
  expect(readFileSync(join(site, 'page.html'), 'utf8')).toBe('mine');
});

test("the package's entry is imported on a server too, where there is no page (a framework renders there first)", () => {
  const entry = pathToFileURL(join(process.cwd(), '../packages/typeset.js/index.js')).href;
  const script = `import { open, serveFrom } from '${entry}'; serveFrom('/reader/'); console.log(typeof open);`;
  const r = spawnSync('node', ['--input-type=module', '-e', script], { encoding: 'utf8' });
  expect([r.stderr, r.stdout]).toEqual(['', 'function\n']);
});

test("the package's entry, bundled into a site's own script, finds the reader where npx typeset.js put it, or where serveFrom says", async ({
  page: p,
}) => {
  for (const [script, at] of [
    [`import { open } from '/pkg/typeset.js/index.js'; window.vol = open;`, '/typeset/'],
    [
      `import { serveFrom } from '/pkg/typeset.js/index.js'; serveFrom('/pkg/typeset.js/reader/');`,
      '/pkg/typeset.js/reader/',
    ],
  ]) {
    await p.route('**/t/app.html', r =>
      r.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8"><script type="module">${script}</script>
      <typeset-book src="/books/meditations.epub" style="height: 500px"></typeset-book>
      <script>window.heard = []; addEventListener('typeset-ready', e => heard.push(['ready', e.detail]));</script>`,
      }),
    );
    await p.goto('/t/app.html');
    await ready(p);
    expect(new URL((await p.locator('typeset-book iframe').getAttribute('src'))!).pathname).toBe(at + 'embed.html');
  }
});

test("a reader's folder that is not served is said so, on the page and in the console, and gives an open page back", async ({
  page: p,
}) => {
  const said: string[] = [];
  p.on('console', m => m.type() === 'error' && said.push(m.text()));
  // (a site made of one page answers every address with it)
  await p.route('**/spa/embed.html', r =>
    r.fulfill({ contentType: 'text/html', body: '<div id="app">Our site</div>' }),
  );
  const site = async (folder: string, book: string) => {
    await p.route('**/t/app.html', r =>
      r.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8"><body style="height: 5000px">
      <script>window.heard = []; for (const t of ['ready', 'error']) addEventListener('typeset-' + t, e => heard.push([t, e.detail]));</script>
      <script type="module">import { open, serveFrom } from '/pkg/typeset.js/index.js'; serveFrom('${folder}'); window.read = open;</script>${book}`,
      }),
    );
    await p.goto('/t/app.html');
  };
  const heard = () => p.evaluate(() => (window as any).heard);
  const book = '<typeset-book src="/books/meditations.epub"></typeset-book>';
  for (const folder of ['/nowhere/', '/spa/']) {
    await site(folder, book);
    await expect.poll(heard).toEqual([['error', { message: expect.stringContaining(` ${folder},`) }]]);
    expect(said.filter(m => m.includes(folder) && m.includes('npx typeset.js'))).toHaveLength(1);
  }
  // over the window: the page is not left locked under a book that will not come
  await site('/nowhere/', '');
  await p.evaluate(() => (window as any).read({ src: '/books/meditations.epub' }));
  await expect.poll(heard).toHaveLength(1);
  await expect(p.locator('typeset-book')).toHaveCount(0);
  expect(await p.evaluate(() => document.documentElement.style.overflow)).toBe('');
  // served, nothing is said
  await site('/typeset/', book);
  await expect.poll(heard).toEqual([['ready', expect.anything()]]);
});

test.describe(() => {
  test.use({ throws: true });
  test("a reader's folder with a part missing (an upload cut short) is told to the page, whichever part it is", async ({
    page: p,
  }) => {
    for (const [part, why] of [
      [/assets\/embed-.*\.js/, 'The reader was not found at /typeset/'],
      [/assets\/Embed-.*\.js/, 'The reader could not start'],
      [/assets\/Embed-.*\.css/, 'The reader could not start'],
      [/assets\/worker-/, 'it could not start'],
      [/\.wasm$/, 'Wasm'],
      [/\/fonts\//, 'typeface'],
    ] as const) {
      await p.route(part, r => r.fulfill({ status: 404, body: 'Not found' }));
      await hostPage(p, '<typeset-book src="/books/meditations.epub"></typeset-book>');
      await expect
        .poll(() => heardOf(p, 'error'), { message: String(part) })
        .toEqual([{ message: expect.stringContaining(why) }]);
      await p.unroute(part);
    }
  });
});

test('an attribute is an attribute to a framework too: set as a property, as React would where there is one, it is the same', async ({
  page: p,
}) => {
  await p.goto('/');
  await p.waitForFunction(() => customElements.get('typeset-book'));
  const both = await p.evaluate(() => {
    const names = (customElements.get('typeset-book') as any).observedAttributes as string[];
    // (`title` is every element's own, and sets the attribute)
    const of = (tag: string) =>
      names.filter(n => {
        const el = document.createElement(tag) as any;
        if (!(n in el)) return false;
        el[n] = 'x';
        return el.getAttribute(n) !== 'x';
      });
    return [names.length > 5, of('typeset-book'), of('typeset-open'), of('typeset-library')];
  });
  expect(both).toEqual([true, [], [], []]);
});
