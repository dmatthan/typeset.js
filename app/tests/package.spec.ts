/** typeset.js on a page: what the page can ask of the reader, turn off and hear from it. */
import { type Frame, type Page } from '@playwright/test';
import { expect, test } from './base';
import { still } from './audit';
import { OTHER, barUp, heardOf, hostPage, kitSite, near, ready } from './page';

// (the pages as they come: an embed's storage is what the test of it checks; base.ts)
test.use({ motion: null });

test('the page hears the reader open and moves it: to a chapter, to a place, into a theme of its own', async ({
  page: p,
}) => {
  await hostPage(p, '<typeset-book id="b" src="/books/meditations.epub" style="height: 600px"></typeset-book>');
  await ready(p);
  expect((await heardOf(p, 'ready'))[0].chapters).toBeGreaterThan(3);
  const f = p.frameLocator('typeset-book iframe');
  await p.evaluate(() => (document.getElementById('b') as any).goTo({ chapter: 3 }));
  await expect(f.getByRole('slider', { name: 'Place in the book' })).toHaveAttribute('aria-valuetext', /Book III/, {
    timeout: 10000,
  });
  await p.evaluate(() => (document.getElementById('b') as any).goTo({ at: 1 }));
  await expect.poll(() => heardOf(p, 'progress').then(a => a.at(-1)?.at), { timeout: 10000 }).toBe(1);
  // a theme the page made, as the reader exports one: checked as any theme file is
  await p.evaluate(() =>
    (document.getElementById('b') as any).setTheme({
      format: 'typeset-theme/1',
      name: 'Shop',
      light: { paper: '#f4ecd8', ink: '#2b2118' },
      dark: { paper: '#1d1a16', ink: '#e8dcc4' },
    }),
  );
  await expect
    .poll(() => f.locator('.reader').evaluate(el => getComputedStyle(el).getPropertyValue('--paper').trim()))
    .toMatch(/^#f4ecd8|#1d1a16$/);
});

test('the page turns the pages with buttons of its own, and brings a reader back to just where they were', async ({
  page: p,
}) => {
  // (wide enough for two pages side by side, whose last is what the page hears)
  await hostPage(
    p,
    '<typeset-book id="b" ui="none" src="/books/meditations.epub" style="height: 600px"></typeset-book>',
  );
  await ready(p);
  const at = () => heardOf(p, 'progress').then(a => a.at(-1)?.at as number);
  const ask = (what: string, ...args: unknown[]) =>
    p.evaluate(([what, args]) => (document.getElementById('b') as any)[what as string](...(args as [])), [what, args]);
  await ask('goTo', { at: 0.5 });
  await expect.poll(at, { timeout: 10000 }).toBeCloseTo(0.5, 1);
  const here = await at();
  await ask('next');
  await expect.poll(at).toBeGreaterThan(here);
  await ask('prev');
  await expect.poll(at).toBe(here);
  await ask('goTo', { chapter: 1 });
  await expect.poll(at, { timeout: 10000 }).toBeLessThan(0.2);
  await ask('goTo', { at: here });
  await expect.poll(at, { timeout: 10000 }).toBe(here);
});

test('a page shows as much of the reader as it wants, and turns off what it does not offer', async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" ui="none" style="height: 600px"></typeset-book>');
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  await expect(f.locator('.col .ln').first()).toBeVisible();
  await expect(f.locator('.bar')).toHaveCount(0);

  await hostPage(p, '<typeset-book src="/books/meditations.epub" ui="minimal" style="height: 600px"></typeset-book>');
  await ready(p);
  await expect(f.getByRole('slider', { name: 'Place in the book' })).toHaveAttribute('aria-valuetext', /^Page \d+/);
  await expect(f.locator('.bar button')).toHaveCount(0);

  await hostPage(
    p,
    '<typeset-book src="/books/meditations.epub" off="contents settings find" style="height: 600px"></typeset-book>',
  );
  await ready(p);
  await expect(f.getByRole('button', { name: /^Contents$|Type and appearance|Find in the book/ })).toHaveCount(0);
  await p.locator('typeset-book').click({ position: { x: 300, y: 300 } });
  for (const k of ['m', 's', '/']) await p.keyboard.press(k);
  // (what they would open would show within two frames)
  await f.locator('body').evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(f.locator('.contents')).toHaveCount(0);
  await expect(f.locator('[role=dialog], [role=search]')).toHaveCount(0);
});

test("a page's paper, or a theme of its own, is a layer for the visit, not another theme: Aa offers six, Book on the page's paper; a page's theme in Book's place", async ({
  page: p,
}) => {
  await hostPage(
    p,
    '<div style="background: #f3ece0; padding: 20px"><typeset-book src="/books/meditations.epub" paper="page" style="height: 600px; width: 900px"></typeset-book></div>',
  );
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  const paper = () => f.locator('.reader').evaluate(el => getComputedStyle(el).getPropertyValue('--paper').trim());
  await expect.poll(async () => near(await paper(), '#f3ece0')).toBe(true);
  await f.locator('.stage').click({ position: { x: 5, y: 120 } });
  await p.keyboard.press('s');
  const names = () => f.locator('.panel .th .nm').allInnerTexts();
  expect(await names()).toEqual(['Book', 'Slate', 'Linen', 'Clear', 'Warm', 'Open']);
  await expect(f.locator('.th[aria-checked="true"] .nm')).toHaveText('Book');
  // Book's swatch as the book looks here: on the page's paper
  const swatch = (name: string) =>
    f
      .locator('.th', { hasText: name })
      .locator('.aa')
      .evaluate(e => getComputedStyle(e).getPropertyValue('--pp').trim());
  expect(near(await swatch('Book'), '#f3ece0')).toBe(true);
  // another theme its own paper; Book, the page's again
  await f.locator('.th', { hasText: 'Slate' }).click();
  await expect.poll(async () => near(await paper(), '#f3ece0')).toBe(false);
  await f.locator('.th', { hasText: 'Book' }).click();
  await expect.poll(async () => near(await paper(), '#f3ece0')).toBe(true);
  // a theme the page made, in Book's place: still six
  await p.evaluate(() =>
    (document.querySelector('typeset-book') as any).setTheme({
      format: 'typeset-theme/1',
      name: 'Harbour',
      font: { family: 'Charis' },
      light: { paper: '#eef2f4', ink: '#1d2b33', accent: '#2f6f8f' },
      dark: { paper: '#1b2328', ink: '#d3dde3', accent: '#7fb6d1' },
    }),
  );
  await expect.poll(names).toEqual(['Harbour', 'Slate', 'Linen', 'Clear', 'Warm', 'Open']);
  await expect(f.locator('.th[aria-checked="true"] .nm')).toHaveText('Harbour');
});

test("on an author's page: the page's own paper, Back only when asked for, full screen; nothing of the site's own", async ({
  page: p,
}) => {
  // inline, as most pages have it: the page is the way back, and the reader carries no brand
  await hostPage(
    p,
    '<div style="background: #f3ece0; padding: 20px"><typeset-book src="/books/meditations.epub" paper="page" style="height: 600px"></typeset-book></div>',
  );
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  await expect(f.locator('.col .ln').first()).toBeVisible();
  await expect(f.locator('a[href*="volumen.page"]')).toHaveCount(0);
  await expect(f.getByRole('link', { name: 'Back' })).toHaveCount(0);
  await expect(f.getByRole('button', { name: 'Back' })).toHaveCount(0);
  // a highlight's exports
  await p.locator('typeset-book').click({ position: { x: 300, y: 300 } });
  for (const k of ['ArrowRight', 'ArrowRight', 'v', 'h', 'Escape']) await p.keyboard.press(k);
  await p.keyboard.press('m');
  await f.getByRole('tab', { name: 'Highlights' }).click();
  await expect(f.getByRole('button', { name: 'Copy as Markdown' })).toBeVisible();
  await expect(f.getByRole('button', { name: 'Export…' })).toHaveCount(1);
  await p.keyboard.press('Escape');
  // the paper the book sits on is the page's own, behind the element (read light on it)
  const paper = () => f.locator('.reader').evaluate(el => getComputedStyle(el).getPropertyValue('--paper').trim());
  await expect.poll(async () => near(await paper(), '#f3ece0')).toBe(true);
  expect(await f.locator('.reader').evaluate(el => el.classList.contains('dark-paper'))).toBe(false);
  // a dark page's: the book reads dark on it, its ink light enough to read
  await hostPage(
    p,
    '<typeset-book src="/books/meditations.epub" paper="#1e1c19" style="height: 600px"></typeset-book>',
  );
  await ready(p);
  await expect.poll(async () => near(await paper(), '#1e1c19')).toBe(true);
  expect(await f.locator('.reader').evaluate(el => el.classList.contains('dark-paper'))).toBe(true);
  // Back to an address the page names: a link out of the frame, in the page's own window
  await hostPage(p, '<typeset-book src="/books/meditations.epub" back="/shelf" style="height: 600px"></typeset-book>');
  await ready(p);
  await expect(f.getByRole('link', { name: 'Back' })).toHaveAttribute('href', /\/shelf$/);
  await expect(f.getByRole('link', { name: 'Back' })).toHaveAttribute('target', '_top');
  // Back where the reader came from: the page is told, and may go its own way ...
  await hostPage(
    p,
    '<typeset-book src="/books/meditations.epub" back style="height: 600px"></typeset-book><script>addEventListener("typeset-back", e => e.preventDefault())</script>',
  );
  await ready(p);
  await barUp(p);
  await f.getByRole('button', { name: 'Back' }).click();
  await expect.poll(() => heardOf(p, 'back')).toHaveLength(1);
  expect(p.url()).toMatch(/\/t\/page\.html$/);
  // ... or, left to typeset.js, it goes back in the page's history
  await p.goto('/');
  await hostPage(p, '<typeset-book src="/books/meditations.epub" back style="height: 600px"></typeset-book>');
  await ready(p);
  await barUp(p);
  await f.getByRole('button', { name: 'Back' }).click();
  await expect(p).toHaveURL(/:8791\/$/);
});

test('a file dropped on the book is refused, and the browser opens none in its place', async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 600px"></typeset-book>');
  await ready(p);
  const book = p.frameLocator('typeset-book iframe').getByRole('region', { name: /^Book text/ });
  const taken = await book.evaluate(el => {
    const dt = new DataTransfer();
    dt.items.add(new File(['# Notes'], 'notes.md', { type: 'text/markdown' }));
    // (an event whose default is prevented is not the browser's to act on)
    return ['dragover', 'drop'].map(
      type => !el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true })),
    );
  });
  expect(taken).toEqual([true, true]);
});

test('what a page does not show, its reader does not open: no key reaches what `ui` hid or `off` turned off', async ({
  page: p,
}) => {
  test.setTimeout(240000);
  const KEYS = ['s', 'c', 'm', '/', 'Control+f', '?', 'b', 'v', 'f'];
  // what each key may open, as the reader sees it
  const opened = (f: Frame) =>
    f.evaluate(() =>
      [
        document.querySelector('[role=dialog]')?.getAttribute('aria-label') ?? '',
        document.querySelector('.contents') ? 'contents' : '',
        document.querySelector('.find') ? 'find' : '',
        document.querySelector('.pick') ? 'a paragraph chosen' : '',
        document.querySelector('.ribbon') ? 'a bookmark' : '',
        document.fullscreenElement ? 'full screen' : '',
      ]
        .filter(Boolean)
        .join(', '),
    );
  const got: Record<string, string> = {};
  for (const attrs of ['', 'ui="minimal"', 'ui="none"', 'off="contents settings find highlights"']) {
    for (const key of KEYS) {
      await hostPage(
        p,
        `<typeset-book src="/books/meditations.epub" ${attrs} style="height: 600px; width: 1180px"></typeset-book>`,
      );
      await ready(p);
      const fr = p.frames().find(f => f.url().includes('embed'))!;
      // (a page of text: B, V and ; have nothing to do on the title page)
      await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.03 }));
      await expect(fr.locator('.col .ln[data-b]').first()).toBeVisible();
      await still(fr);
      await fr.locator('.stage').click({ position: { x: 5, y: 120 } });
      await p.keyboard.press(key);
      // (a key's work is done in the frame it reaches, at once; a moment for what it opens to show)
      await p.waitForTimeout(300);
      // (and F's: the book filling the page's window, which the page's element knows)
      const big = await p.evaluate(() => (document.querySelector('typeset-book') as any).place === 'window');
      const what = [await opened(fr), big ? 'expanded' : ''].filter(Boolean).join(', ');
      if (what) got[`${attrs || 'everything'} ${key}`] = what;
    }
  }
  // all of the reader where the page shows all of it (the test sees what opens); with
  // features off, the full interface's Help and full screen still; with less interface, none
  expect(got).toEqual({
    'everything s': 'Type and appearance',
    'everything m': 'contents',
    'everything /': 'find',
    'everything Control+f': 'find',
    'everything ?': 'Keyboard shortcuts',
    'everything b': 'a bookmark',
    'everything v': 'a paragraph chosen',
    'everything f': 'expanded',
    'off="contents settings find highlights" ?': 'Keyboard shortcuts',
    'off="contents settings find highlights" f': 'expanded',
  });
});

test('the reader opened as a page of its own: Back goes where the reader came from', async ({ page: p }) => {
  await p.goto('/');
  await p.goto('/typeset/embed.html#src=' + encodeURIComponent('http://127.0.0.1:8791/books/meditations.epub'));
  const back = p.getByRole('button', { name: 'Back' });
  // (the bar steps aside soon after a book opens: the pointer to its band first, as a reader's)
  const seekBar = async () => {
    await p.mouse.move(640, 10);
    await expect(p.locator('.bar')).not.toHaveClass(/away/);
  };
  await expect(back).toBeVisible({ timeout: 30000 });
  // (no page around it to scroll: the wheel turns it)
  await expect(p.locator('.col .ln, .col .tl-title').first()).toBeVisible();
  await expect(p.locator('.busy')).toHaveCount(0);
  await p.mouse.move(640, 400);
  await p.mouse.wheel(0, 120);
  await expect(p.getByRole('slider', { name: 'Place in the book' })).not.toHaveAttribute('aria-valuetext', /^Page 1 /);
  await seekBar();
  await back.click();
  await expect(p).toHaveURL(/:8791\/$/);
  // the same with `back` asked for and no page around it to ask: its own history
  await p.goto(
    '/typeset/embed.html#back=history&src=' + encodeURIComponent('http://127.0.0.1:8791/books/meditations.epub'),
  );
  await expect(back).toBeVisible({ timeout: 30000 });
  await seekBar();
  await back.click();
  await expect(p).toHaveURL(/:8791\/$/);
});

test("Ctrl+F is the browser's own where the page has turned the reader's Find off", async ({ page: p }) => {
  for (const [off, taken] of [
    ['', true],
    ['off="find"', false],
  ] as const) {
    await hostPage(p, `<typeset-book src="/books/meditations.epub" ${off} style="height: 600px"></typeset-book>`);
    await ready(p);
    const fr = p.frames().find(f => f.url().includes('embed'))!;
    const kept = await fr
      .locator('.stage')
      .evaluate(el =>
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true })),
      );
    expect(!kept, off).toBe(taken);
  }
});

test('Help lists the keys of what the page offers, and only those', async ({ page: p }) => {
  await hostPage(
    p,
    '<typeset-book src="/books/meditations.epub" off="contents settings find highlights" style="height: 600px"></typeset-book>',
  );
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  await p.locator('typeset-book').click({ position: { x: 300, y: 300 } });
  await p.keyboard.press('?');
  const help = f.getByRole('dialog');
  await expect(help).toBeVisible();
  await expect(help).toContainText('Next or previous column');
  for (const gone of ['Contents', 'Find in the book', 'Columns', 'Highlight', 'Select a paragraph'])
    await expect(help).not.toContainText(gone);
  // and the keys themselves do nothing (C changes the columns, a setting): the columns in
  // view stay as they were (all the columns would not: those either side are built at rest)
  await p.keyboard.press('Escape');
  const inView = () =>
    f.locator('.col').evaluateAll(
      cs =>
        cs.filter(c => {
          const r = c.getBoundingClientRect();
          return r.width > 0 && r.right > 1 && r.left < innerWidth - 1;
        }).length,
    );
  const before = await inView();
  await p.keyboard.press('c');
  // (an ignored key leaves nothing to wait for: a heard one shows in tens of milliseconds)
  await p.waitForTimeout(500);
  await expect(f.locator('.toast.show')).toHaveCount(0);
  expect(await inView()).toBe(before);
});

test('while a book is on its way: one waiting text in the middle of the frame, in its own words throughout, after a beat; the first page fading in', async ({
  page: p,
}) => {
  let release!: () => void;
  const held = new Promise<void>(r => (release = r));
  await p.route('**/books/meditations.epub', async r => {
    await held;
    await r.continue();
  });
  // (every waiting text the frame shows, and every fade begun on the reader's track)
  await p.addInitScript(() => {
    if (window === window.top) return;
    (window as any).__said = [];
    new MutationObserver(() => {
      for (const b of document.querySelectorAll('.busy'))
        if (!(window as any).__said.includes(b.textContent)) (window as any).__said.push(b.textContent);
    }).observe(document, { subtree: true, childList: true, characterData: true });
    const animate = Element.prototype.animate;
    (window as any).__faded = 0;
    Element.prototype.animate = function (this: Element, k: any, o: any) {
      if (this.classList.contains('track') && JSON.stringify(k).includes('opacity')) (window as any).__faded++;
      return animate.call(this, k, o);
    };
  });
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 460px"></typeset-book>');
  const f = p.frameLocator('typeset-book iframe');
  const busy = f.locator('.busy');
  await expect(busy).toHaveText('Opening the book…');
  // in the middle of the frame, not its corner; after a beat (a quick open shows nothing)
  const at = await busy.evaluate(b => {
    const r = b.getBoundingClientRect();
    return [r.left + r.width / 2 - innerWidth / 2, r.top + r.height / 2 - innerHeight / 2].map(Math.round);
  });
  expect(at.every(d => Math.abs(d) <= 2)).toBe(true);
  expect(
    await busy.evaluate(b =>
      b.getAnimations().some(a => Number((a.effect as KeyframeEffect).getTiming().delay) >= 300),
    ),
  ).toBe(true);
  release();
  await ready(p);
  await expect(busy).toHaveCount(0);
  const fr = p.frames().find(x => x.url().includes('embed.html'))!;
  expect(await fr.evaluate(() => (window as any).__said)).toEqual(['Opening the book…']);
  expect(await fr.evaluate(() => (window as any).__faded)).toBeGreaterThan(0);
});

test('a book that cannot be read is said so, to the reader and the page', async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/missing.epub" style="height: 400px"></typeset-book>');
  await expect.poll(() => heardOf(p, 'error'), { timeout: 30000 }).toHaveLength(1);
  expect((await heardOf(p, 'error'))[0].message).toMatch(/answered 404/);
  await expect(p.frameLocator('typeset-book iframe').locator('.embed-wait')).toHaveText(/answered 404/);
});

test('across sites: the page hears its reader, and a reader obeys only the page it was told of', async ({
  page: p,
}) => {
  await kitSite(p);
  await hostPage(
    p,
    `<typeset-book id="b" src="${OTHER}/books/meditations.epub" style="height: 600px"></typeset-book>`,
    'http://host.test',
  );
  await ready(p);
  await p.evaluate(() => (document.getElementById('b') as any).goTo({ chapter: 3 }));
  await expect(
    p.frameLocator('typeset-book iframe').getByRole('slider', { name: 'Place in the book' }),
  ).toHaveAttribute('aria-valuetext', /Book III/, { timeout: 10000 });
  // a frame that names another page: it says nothing to this one, and takes no orders from it
  const said = await p.evaluate(
    site =>
      new Promise<number>(res => {
        let n = 0;
        const f = document.createElement('iframe');
        addEventListener('message', e => {
          if (e.source === f.contentWindow) n++;
        });
        f.id = 'other';
        f.style.cssText = 'width: 900px; height: 600px';
        f.src =
          `${site}/typeset/embed.html#` +
          new URLSearchParams({ src: `${site}/books/meditations.epub`, host: 'https://elsewhere.example' });
        document.body.append(f);
        setTimeout(() => res(n), 8000);
      }),
    OTHER,
  );
  expect(said).toBe(0);
  const other = p.frameLocator('#other');
  await expect(other.getByRole('slider', { name: 'Place in the book' })).toHaveAttribute(
    'aria-valuetext',
    /^Page \d+/,
    { timeout: 30000 },
  );
  const before = await other.getByRole('slider', { name: 'Place in the book' }).getAttribute('aria-valuetext');
  await p.evaluate(() =>
    (document.getElementById('other') as HTMLIFrameElement).contentWindow!.postMessage(
      { typeset: 1, type: 'goto', chapter: 3 },
      '*',
    ),
  );
  // (an ignored command leaves nothing to wait for: the time one heard takes to move it)
  await p.waitForTimeout(1500);
  await expect(other.getByRole('slider', { name: 'Place in the book' })).toHaveAttribute('aria-valuetext', before!);
});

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

test('a book changed on the page (its src, by a script or a framework) opens in place of the last, and is moved again', async ({
  page: p,
}) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 460px"></typeset-book>');
  await ready(p);
  const steps = await p.evaluate(() => history.length);
  await p.evaluate(() => document.querySelector('typeset-book')!.setAttribute('src', '/books/tables.epub'));
  await expect.poll(() => heardOf(p, 'ready'), { timeout: 30000 }).toHaveLength(2);
  expect((await heardOf(p, 'ready')).map((d: any) => d.title)).toEqual(['Meditations', 'Tables and Figures']);
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 1 }));
  await expect.poll(() => heardOf(p, 'progress').then(a => a.at(-1)?.at), { timeout: 10000 }).toBe(1);
  // the browser's Back is still the page's own
  expect(await p.evaluate(() => history.length)).toBe(steps);
});

test('a book that is read but cannot be set (its faces do not come) is an error to the page, never ready', async ({
  page: p,
}) => {
  await p.route('**/typeset/fonts/**', r => r.abort());
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 400px"></typeset-book>');
  await expect
    .poll(async () => [await heardOf(p, 'ready'), await heardOf(p, 'error')].map(a => a.length), { timeout: 30000 })
    .toEqual([0, 1]);
  expect((await heardOf(p, 'error'))[0].message).toMatch(/^The book could not be opened \(.+\)\.$/);
  await expect(p.frameLocator('typeset-book iframe').locator('.embed-wait')).toHaveText(/could not be opened/);
});

test('a book whose file name has a bare % in it opens', async ({ page: p }) => {
  await p.route('**/books/100%.epub', async r =>
    r.fulfill({ response: await r.fetch({ url: 'http://127.0.0.1:8791/books/meditations.epub' }) }),
  );
  await hostPage(p, '<typeset-book src="/books/100%.epub" style="height: 400px"></typeset-book>');
  await expect
    .poll(async () => [...(await heardOf(p, 'ready')), ...(await heardOf(p, 'error'))], { timeout: 30000 })
    .toEqual([expect.objectContaining({ title: 'Meditations' })]);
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

/** The books kept in this site's storage: their ids. */
const kept = (p: Page) =>
  p.evaluate(async () => {
    const req = indexedDB.open('typeset');
    const d: IDBDatabase = await new Promise(r => (req.onsuccess = () => r(req.result)));
    const got = d.transaction(['meta', 'books']).objectStore('meta').get('library');
    await new Promise(r => (got.onsuccess = r));
    d.close();
    return (got.result ?? []).map((e: any) => e.id as string);
  });

test('a book its author changed: a reader who is remembered keeps their place, highlights and bookmarks', async ({
  page: p,
}) => {
  const para = (i: number) =>
    `Paragraph ${i} of the story, which has words of its own to be known by, ${i * 7919}. `.repeat(4);
  const book = (more: string) => `# One\n\n${more}${Array.from({ length: 60 }, (_, i) => para(i)).join('\n\n')}\n`;
  let text = book('');
  await p.route('**/books/story.md', r =>
    r.fulfill({ body: text, contentType: 'text/markdown', headers: { etag: `"${text.length}"` } }),
  );
  const body = '<typeset-book src="/books/story.md" remember style="height: 500px"></typeset-book>';
  await hostPage(p, body);
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  const slider = f.getByRole('slider', { name: 'Place in the book' });
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.5 }));
  await expect(slider).not.toHaveAttribute('aria-valuetext', /^Page [12] /);
  await f.locator('.reader').press('b');
  /** The paragraphs that begin on the page in view. */
  const seen = () =>
    f.locator('.ln').evaluateAll(ls => {
      const seen = ls.filter(l => l.getBoundingClientRect().left > 0 && l.getBoundingClientRect().left < innerWidth);
      return [
        ...seen
          .map(l => l.textContent)
          .join(' ')
          .matchAll(/Paragraph (\d+)/g),
      ].map(m => Number(m[1]));
    });
  const was = (await seen())[0];
  expect(was).toBeGreaterThan(10);
  const own = (k: string) =>
    p.evaluate(
      k =>
        Object.entries(localStorage)
          .filter(([n]) => n.startsWith('typeset.' + k))
          .map(([, v]) => JSON.parse(v)),
      k,
    );
  await expect.poll(() => own('bm.')).toHaveLength(1);
  await expect.poll(() => own('pos.')).toHaveLength(1);
  text = book('A new beginning, which the author added later on.\n\n'.repeat(3));
  await p.goto('about:blank');
  await hostPage(p, body);
  await ready(p);
  // (the page begins with the same words, or has them further down)
  await expect.poll(async () => (await seen()).some(n => Math.abs(n - was) <= 1), { timeout: 10000 }).toBe(true);
  // (one book, one bookmark: what was kept of the earlier text is not kept twice)
  expect(await kept(p)).toHaveLength(1);
  expect((await own('bm.')).flat()).toHaveLength(1);
});

test('a remembered book read by an earlier version of the reader is read again, its place and marks kept', async ({
  page: p,
}) => {
  const body = '<typeset-book src="/books/meditations.epub" remember style="height: 500px"></typeset-book>';
  await hostPage(p, body);
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.5 }));
  await expect(f.getByRole('slider', { name: 'Place in the book' })).not.toHaveAttribute(
    'aria-valuetext',
    /^Page [12] /,
  );
  const place = () =>
    p.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('typeset.pos.'))?.[1] ?? '');
  await expect.poll(place).toContain('key');
  const was = await place();
  // (as a version before this one left it)
  const importer = (to?: number) =>
    p.evaluate(
      to =>
        new Promise<number>((done, no) => {
          const open = indexedDB.open('typeset');
          open.onerror = () => no(open.error);
          open.onsuccess = () => {
            const s = open.result.transaction('meta', 'readwrite').objectStore('meta');
            const got = s.get('library');
            got.onsuccess = () => {
              const [e] = got.result;
              if (to !== undefined) s.put([{ ...e, importer: to }], 'library');
              s.transaction.oncomplete = () => (open.result.close(), done(e.importer));
            };
          };
        }),
      to,
    );
  const now = await importer(1);
  expect(now).toBeGreaterThan(1);
  await p.goto('about:blank');
  await hostPage(p, body);
  await ready(p);
  await expect.poll(() => importer()).toBe(now);
  expect(await place()).toBe(was);
  expect(await kept(p)).toHaveLength(1);
});

test('a book on a page that does not remember its reader is not kept for good', async ({ page: p }) => {
  const open = async (src: string, more = '') => {
    await hostPage(p, `<typeset-book src="/books/${src}.epub" ${more} style="height: 460px"></typeset-book>`);
    await ready(p);
  };
  await open('tables');
  const [tables] = await kept(p);
  // two days later
  await p.addInitScript(() => {
    const now = Date.now;
    Date.now = () => now() + 2 * 86_400_000;
  });
  await open('meditations', 'remember');
  await expect.poll(() => kept(p)).not.toContain(tables);
  const [meditations, ...others] = await kept(p);
  expect(others).toEqual([]);
  await p.addInitScript(() => {
    const now = Date.now;
    Date.now = () => now() + 2 * 86_400_000;
  });
  // (a remembered one is, though it is read again on a page that does not)
  await open('meditations');
  await open('tables');
  await expect.poll(() => kept(p)).toEqual([meditations, tables]);
});
