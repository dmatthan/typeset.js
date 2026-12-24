/** Tests a book opened over the page: open(), <typeset-open> with its cover or content, and how the
 *  book is closed. */
import { expect, test } from './base';
import { barUp, heardOf, hostPage, ready } from './page';

// No setting is stored before the page loads (base.ts).
test.use({ motion: null });

test('<typeset-open> fills the window with the book, and Close or Back closes it', async ({ page: p }) => {
  await hostPage(
    p,
    '<p style="height: 300px; margin: 0">Before.</p><typeset-open src="/books/meditations.epub" chapters="3"><button id="go">Read chapter three</button></typeset-open><p style="height: 1400px">After.</p>',
  );
  await p.evaluate(() => scrollTo(0, 120));
  const vp = p.viewportSize()!,
    book = p.locator('typeset-book'),
    f = p.frameLocator('typeset-book iframe');
  await expect(book).toHaveCount(0);
  await p.locator('#go').click();
  // The book covers the whole window, and the page behind it does not scroll.
  await ready(p);
  await expect
    .poll(async () => {
      const b = (await book.boundingBox())!;
      return [b.x, b.y, b.width, b.height].map(Math.round);
    })
    .toEqual([0, 0, vp.width, vp.height]);
  expect(await p.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe('hidden');
  // Close restores the page and focuses the button that opened the book.
  await barUp(p);
  await f.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(book).toHaveCount(0);
  expect(
    await p.evaluate(() => [scrollY, getComputedStyle(document.documentElement).overflow, document.activeElement?.id]),
  ).toEqual([120, 'visible', 'go']);
  expect(p.url()).toMatch(/\/t\/page\.html$/);
  // The browser's Back, or a phone's back gesture, also closes the book, and goes no further.
  await p.locator('#go').click();
  await expect.poll(() => heardOf(p, 'ready')).toHaveLength(2);
  await expect(book).toHaveCount(1);
  await p.goBack();
  await expect(book).toHaveCount(0);
  expect(p.url()).toMatch(/\/t\/page\.html$/);
});

test('with ui="none" there is no Close button, and Escape closes the book', async ({ page: p }) => {
  await hostPage(
    p,
    '<typeset-open src="/books/meditations.epub" ui="none"><button id="go">Read</button></typeset-open>',
  );
  await p.locator('#go').click();
  await ready(p);
  await expect(p.frameLocator('typeset-book iframe').getByRole('button', { name: 'Close' })).toHaveCount(0);
  await p.keyboard.press('Escape');
  await expect(p.locator('typeset-book')).toHaveCount(0);
});

test("an empty <typeset-open> shows the book's cover, and open() returns a handle", async ({ page: p }) => {
  await hostPage(p, '<typeset-open src="/books/meditations.epub" title="Meditations"></typeset-open>');
  const cover = p.getByRole('button', { name: 'Read Meditations' });
  await expect(cover).toBeVisible();
  // The cover is read from the EPUB file.
  await expect
    .poll(() => cover.evaluate(b => getComputedStyle(b.querySelector('.c')!).backgroundImage))
    .toMatch(/^url\(/);
  await cover.click();
  await ready(p);
  await expect(p.locator('typeset-book')).toHaveCount(1);
  await p.goBack();
  await expect(p.locator('typeset-book')).toHaveCount(0);
  // open() does the same from a page's script. It returns an object that can close the book.
  await p.evaluate(async () => {
    const { open } = await import('/typeset/typeset.js' as string);
    (window as any).h = open({ src: '/books/meditations.epub', chapters: '3' });
  });
  await expect(p.locator('typeset-book')).toHaveCount(1);
  await expect.poll(() => heardOf(p, 'ready')).toHaveLength(2);
  await p.evaluate(() => (window as any).h.close());
  await expect(p.locator('typeset-book')).toHaveCount(0);
});

test('open() works as the first call of a script, right after its import', async ({ page: p }) => {
  await p.route('**/t/own.html', r =>
    r.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><script type="module">
        import { open } from '/typeset/typeset.js';
        const { book } = open({ src: '/books/meditations.epub' });
        book.addEventListener('typeset-ready', () => (document.title = book.place));
      </script>`,
    }),
  );
  await p.goto('/t/own.html');
  await expect(p).toHaveTitle('window', { timeout: 20_000 });
});

test('expand() and collapse() resize a book, and close() closes one over the page', async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" ui="none" style="height: 460px"></typeset-book>');
  await ready(p);
  const height = () => p.locator('typeset-book iframe').evaluate(f => f.getBoundingClientRect().height);
  const box = await height();
  await p.evaluate(() => (document.querySelector('typeset-book') as any).expand());
  await expect.poll(height).toBe(p.viewportSize()!.height);
  await p.evaluate(() => (document.querySelector('typeset-book') as any).collapse());
  await expect.poll(height).toBe(box);
  expect((await heardOf(p, 'place')).map((d: { place: string }) => d.place)).toEqual(['window', 'box']);
  // A new title is set on the frame, for screen readers. The book is not opened again.
  await p.evaluate(() => document.querySelector('typeset-book')!.setAttribute('title', 'Meditations'));
  await expect(p.locator('typeset-book iframe')).toHaveAttribute('title', 'Meditations');
  expect(await heardOf(p, 'ready')).toHaveLength(1);
  await hostPage(
    p,
    '<typeset-open src="/books/meditations.epub" ui="none"><button id="go">Read</button></typeset-open>',
  );
  await p.locator('#go').click();
  await ready(p);
  await p.evaluate(() => (document.querySelector('typeset-open') as any).close());
  await expect(p.locator('typeset-book')).toHaveCount(0);
});

test('a book opened while another closes stays open, and Back closes only that book', async ({ page: p }) => {
  await p.goto('/');
  await hostPage(p, '<p>The page.</p>');
  const book = p.locator('typeset-book');
  // A book that closes takes the browser one step back. That step ends after the next book has
  // opened.
  await p.evaluate(() => addEventListener('popstate', () => (window as any).landed++));
  const open = (how: string) =>
    p.evaluate(async how => {
      const w = window as any;
      const { open } = await import('/typeset/typeset.js' as string);
      const next = () => (w.next = open({ src: '/books/tables.epub' }));
      w.landed = 0;
      const first = open({ src: '/books/meditations.epub' }, how === 'onclose' ? next : undefined);
      first.close();
      if (how !== 'onclose') next();
      if (how === 'closed at once') w.next.close();
    }, how);
  for (const how of ['onclose', 'after close()']) {
    await open(how);
    await expect.poll(() => p.evaluate(() => (window as any).landed)).toBe(1);
    await expect(book, how).toHaveCount(1);
    await expect(book).toHaveAttribute('src', '/books/tables.epub');
    await p.goBack();
    await expect(book).toHaveCount(0);
    expect(p.url(), how).toMatch(/\/t\/page\.html$/);
  }
  // The second book is closed before that step has ended. The browser goes back one step and not
  // two, so the page stays.
  await open('closed at once');
  await expect.poll(() => p.evaluate(() => (window as any).landed)).toBe(1);
  await expect(book).toHaveCount(0);
  // A second step would leave the page. No event says that it did not happen, so the test waits.
  await p.waitForTimeout(500);
  expect(p.url()).toMatch(/\/t\/page\.html$/);
});

test('an open book that is removed from the page is closed', async ({ page: p }) => {
  await p.goto('/');
  await hostPage(p, '<typeset-open src="/books/tables.epub"><button id="go">Read</button></typeset-open>');
  const book = p.locator('typeset-book');
  const remove = (then?: string) =>
    p.evaluate(then => {
      document.querySelector('typeset-book')!.remove();
      if (then) history.pushState({ own: true }, '', then);
    }, then);
  const state = () => p.evaluate(() => [history.state, getComputedStyle(document.documentElement).overflow]);
  await p.locator('#go').click();
  await expect(book).toHaveCount(1);
  await remove();
  await expect.poll(state).toEqual([null, 'visible']);
  await p.locator('#go').click();
  await expect(book).toHaveCount(1);
  // A router removes the book as it goes to another address. That address stays.
  await remove('/t/elsewhere.html');
  await expect(book).toHaveCount(0);
  await p.waitForTimeout(300);
  expect([p.url(), await state()]).toEqual([expect.stringMatching(/elsewhere\.html$/), [{ own: true }, 'visible']]);
});

test('a second book opened over the window replaces the first, and one Back closes it', async ({ page: p }) => {
  await p.goto('/');
  await hostPage(p, '<button id="go">Read</button>');
  const book = p.locator('typeset-book');
  await p.locator('#go').focus();
  await p.evaluate(async () => {
    const { open } = await import('/typeset/typeset.js' as string);
    const w = window as any;
    w.shut = [];
    open({ src: '/books/meditations.epub' }, () => w.shut.push('first'));
    open({ src: '/books/tables.epub' }, () => w.shut.push('second'));
  });
  await expect(book).toHaveCount(1);
  await expect(book).toHaveAttribute('src', '/books/tables.epub');
  expect(await p.evaluate(() => (window as any).shut)).toEqual(['first']);
  // The second book's step in the history is added after the first book's has been removed.
  await expect.poll(() => p.evaluate(() => history.state)).toEqual({ typeset: 'place' });
  await p.goBack();
  await expect(book).toHaveCount(0);
  expect(p.url()).toMatch(/\/t\/page\.html$/);
  expect(
    await p.evaluate(() => [
      (window as any).shut,
      getComputedStyle(document.documentElement).overflow,
      document.activeElement?.id,
      history.state,
    ]),
  ).toEqual([['first', 'second'], 'visible', 'go', null]);
});

test('the cover in <typeset-open> changes with its src, title and cover attributes', async ({ page: p }) => {
  await hostPage(p, '<typeset-open src="/books/meditations.epub" title="Meditations"></typeset-open>');
  const board = p.locator('typeset-open .c');
  const shown = () => board.evaluate((c: HTMLElement) => [c.style.backgroundImage.slice(0, 9), c.textContent]);
  await expect.poll(shown).toEqual(['url("blob', '']);
  const set = (attrs: Record<string, string>) =>
    p.evaluate(attrs => {
      for (const [k, v] of Object.entries(attrs)) document.querySelector('typeset-open')!.setAttribute(k, v);
    }, attrs);
  // This book has no cover of its own.
  await set({ src: '/books/tables.epub', title: 'Tables' });
  await expect.poll(shown).toEqual(['', 'Tables']);
  await expect(p.getByRole('button', { name: 'Read Tables' })).toBeVisible();
  await set({ cover: '/books/cover.png' });
  await expect.poll(() => board.evaluate((c: HTMLElement) => c.style.backgroundImage)).toContain('/books/cover.png');
});

test('<typeset-open> shows the cover only when it is empty or has only white space', async ({ page: p }) => {
  await hostPage(
    p,
    '<typeset-open src="/books/meditations.epub" title="Meditations">\n  </typeset-open><typeset-open src="/books/tables.epub" title="Tables"> Read it </typeset-open>',
  );
  await expect(p.getByRole('button', { name: 'Read Meditations' })).toBeVisible();
  await expect(p.getByRole('button', { name: 'Read Tables' })).toBeHidden();
  await p.getByText('Read it').click();
  await expect(p.locator('typeset-book')).toHaveCount(1);
});

test('a link in <typeset-open> opens the book, and with Ctrl or ⌘ a new tab', async ({ page: p }) => {
  await hostPage(
    p,
    '<typeset-open src="/books/meditations.epub"><a href="/books/meditations.epub?file">Read</a></typeset-open>',
  );
  const link = p.getByRole('link', { name: 'Read' }),
    book = p.locator('typeset-book');
  const followed: string[] = [];
  p.on('request', r => r.url().endsWith('?file') && followed.push(r.url()));
  await link.click();
  await ready(p);
  await expect(book).toHaveCount(1);
  expect(followed).toEqual([]);
  await p.goBack();
  await expect(book).toHaveCount(0);
  const tab = p.context().waitForEvent('page');
  await link.click({ modifiers: ['ControlOrMeta'] });
  await tab;
  await expect(book).toHaveCount(0);
});
