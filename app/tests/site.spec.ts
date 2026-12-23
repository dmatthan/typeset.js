import { test, expect } from './base';

// volumen.page as it is built (scripts/site.sh): its own pages, with the reader beside them.

test('the page shows the reader on it, at the book’s Imprint, and opens it from a button; its links lead where they say', async ({
  page: p,
}) => {
  const errors: string[] = [];
  p.on('console', m => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await p.goto('/');
  await expect(p.getByRole('heading', { level: 1 })).toHaveText('Web e-reader that you can deploy anywhere');
  await expect(p.locator('.mark i')).toHaveText('[voˈlu.men]');
  // the page's own script and the elements; the reader itself runs only in the book's frame
  expect(await p.evaluate(() => [...document.scripts].map(s => new URL(s.src, location.href).pathname))).toEqual([
    '/site.js',
    '/typeset.js',
  ]);
  // the book on the page is the reader itself, from this site, opened at its Imprint, the
  // picture and the heading at the top of the page (a change to the engine that moves it
  // fails here)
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
  // a press opens the reader over the window, and the browser's Back comes back to the page
  await p.getByRole('button', { name: 'Preview' }).click();
  const opened = p.locator('typeset-book[full] iframe').contentFrame();
  await expect(opened.getByRole('slider', { name: 'Place in the book' })).toBeVisible({ timeout: 30000 });
  await p.goBack();
  await expect(p.locator('typeset-book[full]')).toHaveCount(0);
  await p.getByRole('link', { name: 'Privacy' }).first().click();
  await expect(p.getByRole('heading', { level: 1 })).toHaveText('Privacy Policy');
  expect(errors).toEqual([]);
});

test('the reading app’s offline worker, where a browser still has it, is ended, and what it kept deleted', async ({
  page: p,
}) => {
  await p.goto('/privacy');
  await p.evaluate(async () => {
    for (const k of ['app-0123', 'files-0123', 'of-its-own']) await (await caches.open(k)).put('/x', new Response('x'));
    await navigator.serviceWorker.register('/sw.js');
  });
  await expect.poll(() => p.evaluate(() => caches.keys())).toEqual(['of-its-own']);
  await expect.poll(() => p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});
