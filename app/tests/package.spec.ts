/** Tests typeset.js on a page: the methods of <typeset-book>, its events, and the attributes that
 *  change the reader's interface. */
import { expect, test } from './base';
import { still } from './audit';
import { OTHER, barUp, heardOf, hostPage, kitSite, near, ready, readerFrame } from './page';

// No setting is stored before the page loads (base.ts).
test.use({ motion: null });

test('goTo() moves the book to a chapter or a place, and setTheme() sets a theme', async ({ page: p }) => {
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
  // A theme made by the page.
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

test('next() and prev() turn the page, and goTo() returns to an exact place', async ({ page: p }) => {
  // The box is wide enough for two pages side by side. The progress event is about the second one.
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

test("ui and off remove parts of the reader's interface", async ({ page: p }) => {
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
  // What the keys open would show within two frames.
  await f.locator('body').evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(f.locator('.contents')).toHaveCount(0);
  await expect(f.locator('[role=dialog], [role=search]')).toHaveCount(0);
});

test("a page's paper or theme replaces Book's and adds nothing to the list of themes", async ({ page: p }) => {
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
  await expect(f.locator('.th[aria-pressed="true"] .nm')).toHaveText('Book');
  // Book's preview in the panel has the page's paper.
  const swatch = (name: string) =>
    f
      .locator('.th', { hasText: name })
      .locator('.aa')
      .evaluate(e => getComputedStyle(e).getPropertyValue('--pp').trim());
  expect(near(await swatch('Book'), '#f3ece0')).toBe(true);
  // Another theme has its own paper, and Book has the page's again.
  await f.locator('.th', { hasText: 'Slate' }).click();
  await expect.poll(async () => near(await paper(), '#f3ece0')).toBe(false);
  await f.locator('.th', { hasText: 'Book' }).click();
  await expect.poll(async () => near(await paper(), '#f3ece0')).toBe(true);
  // The page's theme takes the place of Book, so there are still six.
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
  await expect(f.locator('.th[aria-pressed="true"] .nm')).toHaveText('Harbour');
});

test("a theme object without a paper has the page's paper", async ({ page: p }) => {
  await hostPage(
    p,
    '<typeset-book src="/books/meditations.epub" paper="#203040" style="height: 600px"></typeset-book>',
  );
  await ready(p);
  const paper = () => p.locator('typeset-book').evaluate(b => (b as HTMLElement).style.getPropertyValue('--paper'));
  const theme = (colours: object) =>
    p.evaluate(
      c => (document.querySelector('typeset-book') as any).setTheme({ format: 'typeset-theme/1', name: 'M', ...c }),
      colours,
    );
  await expect.poll(paper).toBe('#203040');
  await theme({ light: { paper: '#eef2f4' }, dark: { paper: '#1b2328' } });
  await expect.poll(paper).toMatch(/#eef2f4|#1b2328/);
  await theme({ font: { family: 'Newsreader' }, light: { accent: '#2f6f8f' } });
  await expect.poll(paper).toBe('#203040');
  await p.evaluate(() => document.querySelector('typeset-book')!.setAttribute('paper', '#d0e0f0'));
  await expect.poll(paper).toBe('#d0e0f0');
});

test("the reader takes the page's paper, and has Back only with the back attribute", async ({ page: p }) => {
  // Without `back` the reader has no Back.
  await hostPage(
    p,
    '<div style="background: #f3ece0; padding: 20px"><typeset-book src="/books/meditations.epub" paper="page" style="height: 600px"></typeset-book></div>',
  );
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  await expect(f.locator('.col .ln').first()).toBeVisible();
  await expect(f.getByRole('link', { name: 'Back' })).toHaveCount(0);
  await expect(f.getByRole('button', { name: 'Back' })).toHaveCount(0);
  // A highlight can be exported.
  await p.locator('typeset-book').click({ position: { x: 300, y: 300 } });
  for (const k of ['ArrowRight', 'ArrowRight', 'v', 'h', 'Escape']) await p.keyboard.press(k);
  await p.keyboard.press('m');
  await f.getByRole('button', { name: 'Highlights' }).click();
  await expect(f.getByRole('button', { name: 'Copy as Markdown' })).toBeVisible();
  await expect(f.getByRole('button', { name: 'Export…' })).toHaveCount(1);
  await p.keyboard.press('Escape');
  // The paper is the page's own colour behind the element. It is light, so the book is set in dark
  // ink.
  const paper = () => f.locator('.reader').evaluate(el => getComputedStyle(el).getPropertyValue('--paper').trim());
  await expect.poll(async () => near(await paper(), '#f3ece0')).toBe(true);
  expect(await f.locator('.reader').evaluate(el => el.classList.contains('dark-paper'))).toBe(false);
  // On a dark paper the book is set in light ink.
  await hostPage(
    p,
    '<typeset-book src="/books/meditations.epub" paper="#1e1c19" style="height: 600px"></typeset-book>',
  );
  await ready(p);
  await expect.poll(async () => near(await paper(), '#1e1c19')).toBe(true);
  expect(await f.locator('.reader').evaluate(el => el.classList.contains('dark-paper'))).toBe(true);
  // With an address, Back is a link that opens in the page's window and not in the frame.
  await hostPage(p, '<typeset-book src="/books/meditations.epub" back="/shelf" style="height: 600px"></typeset-book>');
  await ready(p);
  await expect(f.getByRole('link', { name: 'Back' })).toHaveAttribute('href', /\/shelf$/);
  await expect(f.getByRole('link', { name: 'Back' })).toHaveAttribute('target', '_top');
  // Without an address, the page gets an event, and may prevent the default.
  await hostPage(
    p,
    '<typeset-book src="/books/meditations.epub" back style="height: 600px"></typeset-book><script>addEventListener("typeset-back", e => e.preventDefault())</script>',
  );
  await ready(p);
  await barUp(p);
  await f.getByRole('button', { name: 'Back' }).click();
  await expect.poll(() => heardOf(p, 'back')).toHaveLength(1);
  expect(p.url()).toMatch(/\/t\/page\.html$/);
  // If it does not, typeset.js goes back in the page's history.
  await p.goto('/');
  await hostPage(p, '<typeset-book src="/books/meditations.epub" back style="height: 600px"></typeset-book>');
  await ready(p);
  await barUp(p);
  await f.getByRole('button', { name: 'Back' }).click();
  await expect(p).toHaveURL(/:8791\/$/);
});

test('a file dropped on the book is refused, and the browser does not open it', async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 600px"></typeset-book>');
  await ready(p);
  const book = p.frameLocator('typeset-book iframe').getByRole('region', { name: /^Book text/ });
  const taken = await book.evaluate(el => {
    const dt = new DataTransfer();
    dt.items.add(new File(['# Notes'], 'notes.md', { type: 'text/markdown' }));
    // When an event's default is prevented, the browser does nothing with the file.
    return ['dragover', 'drop'].map(
      type => !el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true })),
    );
  });
  expect(taken).toEqual([true, true]);
});

// Keys that open something. A test below names what each opens there. All others must do nothing.
// 'F' is the same key as 'f', with Caps Lock on.
const KEYS = ['s', 'm', '/', 'Control+f', '?', 'b', 'v', 'f', 'F'];
for (const [attrs, opens] of [
  [
    '',
    {
      s: 'Type and appearance',
      m: 'contents',
      '/': 'find',
      'Control+f': 'find',
      '?': 'Keyboard shortcuts',
      b: 'a bookmark',
      v: 'a paragraph chosen',
      f: 'expanded',
      F: 'expanded',
    },
  ],
  ['ui="minimal"', {}],
  ['ui="none"', {}],
  ['off="contents settings find highlights"', { '?': 'Keyboard shortcuts', f: 'expanded', F: 'expanded' }],
] as [string, Record<string, string>][])
  test(`keys do nothing for features the page has turned off: ${attrs || 'none turned off'}`, async ({ page: p }) => {
    await hostPage(
      p,
      `<typeset-book src="/books/meditations.epub" ${attrs} style="height: 600px; width: 1180px"></typeset-book>`,
    );
    await ready(p);
    const f = readerFrame(p);
    // a page of text: B and V do nothing on the title page
    await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.03 }));
    await expect(f.locator('.col .ln[data-b]').first()).toBeVisible();
    await still(f);
    await f.locator('.stage').click({ position: { x: 5, y: 120 } });
    const open = async () => {
      const inside = await f.evaluate(() => [
        document.querySelector('[role=dialog]')?.getAttribute('aria-label'),
        document.querySelector('.contents') && 'contents',
        document.querySelector('.find') && 'find',
        document.querySelector('.pick') && 'a paragraph chosen',
        document.querySelector('.ribbon') && 'a bookmark',
        document.fullscreenElement && 'full screen',
        !document.documentElement.classList.contains('boxed') && 'expanded',
      ]);
      return inside.filter(Boolean).join(', ');
    };
    for (const key of KEYS) if (!opens[key]) await p.keyboard.press(key);
    // What a key opens shows within a few frames. No event says that a key did nothing.
    await p.waitForTimeout(300);
    expect(await open()).toBe('');
    for (const [key, what] of Object.entries(opens)) {
      await p.keyboard.press(key);
      await expect.poll(open, key).toBe(what);
      await p.keyboard.press(key === 'b' ? 'b' : 'Escape');
      await expect.poll(open, `closed after ${key}`).toBe('');
    }
  });

test('when the reader is a page of its own, Back returns to the page before it', async ({ page: p }) => {
  await p.goto('/');
  await p.goto('/typeset/embed.html#src=' + encodeURIComponent('http://127.0.0.1:8791/books/meditations.epub'));
  const back = p.getByRole('button', { name: 'Back' });
  // The bar hides soon after a book opens. The pointer at the top shows it again.
  const seekBar = async () => {
    await p.mouse.move(640, 10);
    await expect(p.locator('.bar')).not.toHaveClass(/away/);
  };
  await expect(back).toBeVisible({ timeout: 30000 });
  // There is no page around the reader to scroll, so the wheel turns the book.
  await expect(p.locator('.col .ln, .col .tl-title').first()).toBeVisible();
  await expect(p.locator('.busy')).toHaveCount(0);
  await p.mouse.move(640, 400);
  await p.mouse.wheel(0, 120);
  await expect(p.getByRole('slider', { name: 'Place in the book' })).not.toHaveAttribute('aria-valuetext', /^Page 1 /);
  await seekBar();
  await back.click();
  await expect(p).toHaveURL(/:8791\/$/);
  // With `back=history` and no page around the reader, Back uses the reader's own history.
  await p.goto(
    '/typeset/embed.html#back=history&src=' + encodeURIComponent('http://127.0.0.1:8791/books/meditations.epub'),
  );
  await expect(back).toBeVisible({ timeout: 30000 });
  await seekBar();
  await back.click();
  await expect(p).toHaveURL(/:8791\/$/);
});

test("Ctrl+F is left to the browser when the page has turned the reader's find off", async ({ page: p }) => {
  for (const [off, taken] of [
    ['', true],
    ['off="find"', false],
  ] as const) {
    await hostPage(p, `<typeset-book src="/books/meditations.epub" ${off} style="height: 600px"></typeset-book>`);
    await ready(p);
    const fr = readerFrame(p);
    const kept = await fr
      .locator('.stage')
      .evaluate(el =>
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true })),
      );
    expect(!kept, off).toBe(taken);
  }
});

test('the help lists the keys of the features that the page offers, and no others', async ({ page: p }) => {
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
  // The keys themselves do nothing either. C would change the number of columns in view. Columns
  // out of view are not counted, because the reader builds some beside the page while nothing
  // moves.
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
  // No event says that a key was ignored. The effect of a key shows within tens of milliseconds.
  await p.waitForTimeout(500);
  await expect(f.locator('.toast.show')).toHaveCount(0);
  expect(await inView()).toBe(before);
});

test('a loading message is in the middle of the frame until the first page fades in', async ({ page: p }) => {
  let release!: () => void;
  const held = new Promise<void>(r => (release = r));
  await p.route('**/books/meditations.epub', async r => {
    await held;
    await r.continue();
  });
  // Records every loading message in the frame, and counts the fades of the reader's track.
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
  // The message is in the middle of the frame. It shows after a delay, so that a book that opens
  // quickly shows none.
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
  const fr = readerFrame(p);
  expect(await fr.evaluate(() => (window as any).__said)).toEqual(['Opening the book…']);
  expect(await fr.evaluate(() => (window as any).__faded)).toBeGreaterThan(0);
});

test('a book that cannot be read is reported to the user and to the page', async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/missing.epub" style="height: 400px"></typeset-book>');
  await expect.poll(() => heardOf(p, 'error'), { timeout: 30000 }).toHaveLength(1);
  expect((await heardOf(p, 'error'))[0].message).toMatch(/answered 404/);
  await expect(p.frameLocator('typeset-book iframe').locator('.embed-wait')).toHaveText(/answered 404/);
});

test('a reader on another site answers only the page that is named as its host', async ({ page: p }) => {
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
  // This frame names another page as its host. It sends this page nothing and ignores its commands.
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
  // No event says that a command was ignored. The wait is as long as a command takes to move the
  // book.
  await p.waitForTimeout(1500);
  await expect(other.getByRole('slider', { name: 'Place in the book' })).toHaveAttribute('aria-valuetext', before!);
});

test('a new src opens another book in place of the last', async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 460px"></typeset-book>');
  await ready(p);
  const steps = await p.evaluate(() => history.length);
  await p.evaluate(() => document.querySelector('typeset-book')!.setAttribute('src', '/books/tables.epub'));
  await expect.poll(() => heardOf(p, 'ready'), { timeout: 30000 }).toHaveLength(2);
  expect((await heardOf(p, 'ready')).map((d: any) => d.title)).toEqual(['Meditations', 'Tables and Figures']);
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 1 }));
  await expect.poll(() => heardOf(p, 'progress').then(a => a.at(-1)?.at), { timeout: 10000 }).toBe(1);
  // The history has no new step, so the browser's Back is still the page's.
  expect(await p.evaluate(() => history.length)).toBe(steps);
});

test('a book whose fonts do not load is an error for the page, and is never ready', async ({ page: p }) => {
  await p.route('**/typeset/fonts/**', r => r.abort());
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 400px"></typeset-book>');
  await expect
    .poll(async () => [await heardOf(p, 'ready'), await heardOf(p, 'error')].map(a => a.length), { timeout: 30000 })
    .toEqual([0, 1]);
  expect((await heardOf(p, 'error'))[0].message).toMatch(/^The book could not be opened \(.+\)\.$/);
  await expect(p.frameLocator('typeset-book iframe').locator('.embed-wait')).toHaveText(/could not be opened/);
});

test('a book whose file name contains a bare % opens', async ({ page: p }) => {
  await p.route('**/books/100%.epub', async r =>
    r.fulfill({ response: await r.fetch({ url: 'http://127.0.0.1:8791/books/meditations.epub' }) }),
  );
  await hostPage(p, '<typeset-book src="/books/100%.epub" style="height: 400px"></typeset-book>');
  await expect
    .poll(async () => [...(await heardOf(p, 'ready')), ...(await heardOf(p, 'error'))], { timeout: 30000 })
    .toEqual([expect.objectContaining({ title: 'Meditations' })]);
});

test('a book that opens in its box leaves the focus where it is on the page', async ({ page: p }) => {
  await hostPage(p, '<input id="q"><typeset-book src="/books/meditations.epub" style="height: 600px"></typeset-book>');
  await p.locator('#q').focus();
  await ready(p);
  await expect(p.frameLocator('typeset-book iframe').locator('.stage')).toBeVisible();
  await expect(p.locator('#q')).toBeFocused();
  await p.keyboard.type('virtue');
  await expect(p.locator('#q')).toHaveValue('virtue');
});
