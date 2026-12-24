/** A book opened over the page: open(), <typeset-open>, its cover or content, and closing it. */
import { expect, test } from './base';
import { barUp, heardOf, hostPage, ready } from './page';

// (the storage as a visitor's: base.ts)
test.use({ motion: null });

test("a book opened from the page's own button: the reader over the whole window, Close (or the browser's Back) gives the page back as it was", async ({
  page: p,
}) => {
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
  // over the whole window, the page held still behind it
  await ready(p);
  await expect
    .poll(async () => {
      const b = (await book.boundingBox())!;
      return [b.x, b.y, b.width, b.height].map(Math.round);
    })
    .toEqual([0, 0, vp.width, vp.height]);
  expect(await p.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe('hidden');
  // the reader's Close: the page as it was, the button that opened the book focused
  await barUp(p);
  await f.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(book).toHaveCount(0);
  expect(
    await p.evaluate(() => [scrollY, getComputedStyle(document.documentElement).overflow, document.activeElement?.id]),
  ).toEqual([120, 'visible', 'go']);
  expect(p.url()).toMatch(/\/t\/page\.html$/);
  // the browser's back (a phone's back gesture) closes it too, and goes no further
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

test("a book's cover that opens it (the element with nothing in it), and open() for a page's own code", async ({
  page: p,
}) => {
  await hostPage(p, '<typeset-open src="/books/meditations.epub" title="Meditations"></typeset-open>');
  const cover = p.getByRole('button', { name: 'Read Meditations' });
  await expect(cover).toBeVisible();
  // the EPUB's own cover, read from the file
  await expect
    .poll(() => cover.evaluate(b => getComputedStyle(b.querySelector('.c')!).backgroundImage))
    .toMatch(/^url\(/);
  await cover.click();
  await ready(p);
  await expect(p.locator('typeset-book')).toHaveCount(1);
  await p.goBack();
  await expect(p.locator('typeset-book')).toHaveCount(0);
  // the same from a page's script: a handle to close it by
  await p.evaluate(async () => {
    const { open } = await import('/typeset/typeset.js' as string);
    (window as any).h = open({ src: '/books/meditations.epub', chapters: '3' });
  });
  await expect(p.locator('typeset-book')).toHaveCount(1);
  await expect.poll(() => heardOf(p, 'ready')).toHaveLength(2);
  await p.evaluate(() => (window as any).h.close());
  await expect(p.locator('typeset-book')).toHaveCount(0);
});

test('open() as the first thing a script does, beside its import', async ({ page: p }) => {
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

test("a page's own buttons expand a book and bring it back, and close one opened over the page", async ({
  page: p,
}) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" ui="none" style="height: 460px"></typeset-book>');
  await ready(p);
  const height = () => p.locator('typeset-book iframe').evaluate(f => f.getBoundingClientRect().height);
  const box = await height();
  await p.evaluate(() => (document.querySelector('typeset-book') as any).expand());
  await expect.poll(height).toBe(p.viewportSize()!.height);
  await p.evaluate(() => (document.querySelector('typeset-book') as any).collapse());
  await expect.poll(height).toBe(box);
  expect((await heardOf(p, 'place')).map((d: { place: string }) => d.place)).toEqual(['window', 'box']);
  // its title told to screen readers in place: the book is not opened again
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

test("a book opened as another closes stays open, and the browser's Back closes it, no further", async ({
  page: p,
}) => {
  await p.goto('/');
  await hostPage(p, '<p>The page.</p>');
  const book = p.locator('typeset-book');
  // (the step back a closing book asks of the browser lands after the next has opened)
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
  // closed again before that step has landed: the page stays, one step taken back, not two
  await open('closed at once');
  await expect.poll(() => p.evaluate(() => (window as any).landed)).toBe(1);
  await expect(book).toHaveCount(0);
  // (a second step back leaves nothing to wait for but the page gone)
  await p.waitForTimeout(500);
  expect(p.url()).toMatch(/\/t\/page\.html$/);
});

test('an open book taken out of the page is closed: its element opens again, and Back leaves the page', async ({
  page: p,
}) => {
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
  // by a router, which goes to an address of its own as it takes the book away: that stays
  await remove('/t/elsewhere.html');
  await expect(book).toHaveCount(0);
  await p.waitForTimeout(300);
  expect([p.url(), await state()]).toEqual([expect.stringMatching(/elsewhere\.html$/), [{ own: true }, 'visible']]);
});

test('a book opened over the window while another is there takes its place, and one Back closes it', async ({
  page: p,
}) => {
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
  // (its step in the history comes once the first book's has been taken back)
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

test('a cover follows its element: another book, title or picture', async ({ page: p }) => {
  await hostPage(p, '<typeset-open src="/books/meditations.epub" title="Meditations"></typeset-open>');
  const board = p.locator('typeset-open .c');
  const shown = () => board.evaluate((c: HTMLElement) => [c.style.backgroundImage.slice(0, 9), c.textContent]);
  await expect.poll(shown).toEqual(['url("blob', '']);
  const set = (attrs: Record<string, string>) =>
    p.evaluate(attrs => {
      for (const [k, v] of Object.entries(attrs)) document.querySelector('typeset-open')!.setAttribute(k, v);
    }, attrs);
  // (this one has no cover of its own)
  await set({ src: '/books/tables.epub', title: 'Tables' });
  await expect.poll(shown).toEqual(['', 'Tables']);
  await expect(p.getByRole('button', { name: 'Read Tables' })).toBeVisible();
  await set({ cover: '/books/cover.png' });
  await expect.poll(() => board.evaluate((c: HTMLElement) => c.style.backgroundImage)).toContain('/books/cover.png');
});

test('an element with only white space in it shows the cover, one with something in it that alone', async ({
  page: p,
}) => {
  await hostPage(
    p,
    '<typeset-open src="/books/meditations.epub" title="Meditations">\n  </typeset-open><typeset-open src="/books/tables.epub" title="Tables"> Read it </typeset-open>',
  );
  await expect(p.getByRole('button', { name: 'Read Meditations' })).toBeVisible();
  await expect(p.getByRole('button', { name: 'Read Tables' })).toBeHidden();
  await p.getByText('Read it').click();
  await expect(p.locator('typeset-book')).toHaveCount(1);
});

test('a link that opens a book is not followed too, but in a tab of its own when the reader asks', async ({
  page: p,
}) => {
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
