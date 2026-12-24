import { test, expect } from './base';

// Tests volumen.page as it is built (scripts/site.sh): its pages, and the reader on them.

test('the home page shows the reader, opens it over the window, and has working links', async ({ page: p }) => {
  const errors: string[] = [];
  p.on('console', m => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await p.goto('/');
  await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
  // The page loads its own script and the package's. The reader's code runs only in the book's
  // frame.
  expect(await p.evaluate(() => [...document.scripts].map(s => new URL(s.src, location.href).pathname))).toEqual([
    '/site.js',
    '/typeset.js',
  ]);
  // The book on the page is shown by the real reader. It opens at the page "Imprint", whose picture
  // and heading are at the top. A change to the engine that moves them makes this fail.
  const book = p.frameLocator('.demo typeset-book iframe');
  await expect(book.getByRole('slider', { name: 'Place in the book' })).toHaveAttribute(
    'aria-valuetext',
    /^Page 2 of \d+, Imprint/,
    { timeout: 30000 },
  );
  await expect
    .poll(() =>
      book.locator('body').evaluate(() => {
        const W = innerWidth,
          col = [...document.querySelectorAll('.col')].find(c => {
            const b = c.getBoundingClientRect();
            return b.left >= 0 && b.right <= W + 1;
          });
        const first = col && [...col.querySelectorAll<HTMLElement>('.ln')].find(l => l.textContent!.trim());
        return first
          ? [
              first.textContent!.trim().slice(0, 13),
              first.dataset.s,
              Math.round(first.getBoundingClientRect().top - col!.getBoundingClientRect().top),
            ]
          : null;
      }),
    )
    .toEqual(['Imprint', '0', 0]);
  await expect(book.locator('.col img').first()).toBeVisible();
  // The button opens the reader over the window, and the browser's Back returns to the page.
  await p.getByRole('button', { name: 'Preview' }).click();
  const opened = p.locator('typeset-book[full] iframe').contentFrame();
  await expect(opened.getByRole('slider', { name: 'Place in the book' })).toBeVisible({ timeout: 30000 });
  await p.goBack();
  await expect(p.locator('typeset-book[full]')).toHaveCount(0);
  await p.getByRole('link', { name: 'Privacy' }).first().click();
  await expect(p.getByRole('heading', { level: 1 })).toHaveText('Privacy Policy');
  expect(errors).toEqual([]);
});

test('the examples in the guide open a book without errors or warnings', async ({ page: p }) => {
  test.setTimeout(120_000);
  const said: string[] = [];
  p.on('console', m => {
    if (m.type() === 'error' || m.type() === 'warning') said.push(m.text());
  });
  await p.goto('/guide');
  const examples = (await p.locator('pre.code code').allTextContents()).filter(c => c.includes('<typeset-'));
  expect(examples.length).toBeGreaterThan(6);
  await p.goto('/privacy');
  await p.addScriptTag({ type: 'module', url: '/typeset.js' });
  for (const code of examples) {
    const ready = p.evaluate(
      () => new Promise(done => addEventListener('typeset-ready', () => done(true), { once: true })),
    );
    await p.evaluate(html => {
      const at = document.createElement('div');
      at.innerHTML = html.replaceAll('/books/my-book.epub', '/sample.epub');
      document.querySelector('main')!.replaceChildren(...at.children);
      // An example that opens a book over the page needs a click.
      const opener = document.querySelector('typeset-open');
      (opener?.querySelector('button') ?? opener?.shadowRoot?.querySelector('button'))?.click();
    }, code);
    expect(await ready, code).toBe(true);
    await p.evaluate(() => (document.querySelector('typeset-open') as any)?.close());
  }
  expect(said).toEqual([]);
});

test("the former reading app's service worker removes itself and its caches", async ({ page: p }) => {
  await p.goto('/privacy');
  await p.evaluate(async () => {
    for (const k of ['app-0123', 'files-0123', 'of-its-own']) await (await caches.open(k)).put('/x', new Response('x'));
    await navigator.serviceWorker.register('/sw.js');
  });
  await expect.poll(() => p.evaluate(() => caches.keys())).toEqual(['of-its-own']);
  await expect.poll(() => p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});
