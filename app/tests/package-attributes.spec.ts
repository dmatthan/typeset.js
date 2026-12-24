/** What a page says of a book in its HTML: where it opens and how it is set, each what the
 *  reader starts from and may change. */
import type { Page } from '@playwright/test';
import { expect, test } from './base';
import { epubOf } from './epub';
import { heardOf, hostPage, place, ready } from './page';

test.use({ motion: null });

const BOOK = '/books/meditations.epub';
const frame = (p: Page) => p.frameLocator('typeset-book iframe');
/** How the page in view is set, once it rests. */
async function set(p: Page) {
  const read = () =>
    frame(p)
      .locator('.reader')
      .evaluate(el => {
        const v = (k: string) => parseFloat(getComputedStyle(el).getPropertyValue(k));
        const paper = getComputedStyle(el).getPropertyValue('--paper');
        return { fs: v('--fs'), lh: v('--lh'), colW: v('--colW'), cols: el.querySelectorAll('.pn').length, paper };
      });
  let was = '';
  await expect.poll(async () => was === (was = JSON.stringify(await read())), { intervals: [200] }).toBe(true);
  return read();
}
const show = async (p: Page, attrs: string, width = 640) => {
  await hostPage(p, `<typeset-book src="${BOOK}" ${attrs} style="height: 560px; width: ${width}px"></typeset-book>`);
  await ready(p);
  await expect(frame(p).locator('.pn').first()).toBeAttached();
};

test('start: past the title page, or at a chapter; a place kept comes first', async ({ page: p }) => {
  await show(p, '');
  await expect(frame(p).locator('.tl-title')).toBeInViewport();
  await show(p, 'start="text"');
  await expect.poll(() => place(p)).toMatch(/^Page [2-9] of \d+, .*I\b/);
  const first = await place(p);
  await show(p, 'start="3"');
  await expect.poll(() => place(p)).toMatch(/III/);
  // more than the book has: its title page, and the page's author told
  const said: string[] = [];
  p.on('console', m => m.type() === 'warning' && said.push(m.text()));
  await show(p, 'start="99"');
  await expect(frame(p).locator('.tl-title')).toBeInViewport();
  expect(said.join()).toMatch(/start="99"; expected a chapter from 1 to \d+/);
  // read on, and come back
  await show(p, 'start="text" remember');
  await expect.poll(() => place(p)).toBe(first);
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.5 }));
  await expect.poll(() => place(p)).not.toBe(first);
  const there = await place(p);
  await show(p, 'start="text" remember');
  await expect.poll(() => place(p)).toBe(there);
});

test('size, margins, line-spacing, columns, align, appearance: each sets the book, alone', async ({ page: p }) => {
  await show(p, 'start="text"');
  const plain = await set(p);
  await show(p, 'start="text" size="2"');
  expect((await set(p)).fs).toBeGreaterThan(plain.fs);
  await show(p, 'start="text" margins="8"');
  const narrow = await set(p);
  expect(narrow.colW).toBeLessThan(plain.colW);
  expect(narrow.fs).toBe(plain.fs);
  await show(p, 'start="text" line-spacing="1.8"');
  expect((await set(p)).lh).toBe(Math.round(plain.fs * 1.8));
  await show(p, 'start="text" appearance="dark"');
  expect((await set(p)).paper).not.toBe(plain.paper);
  await show(p, 'start="text"', 1000);
  expect((await set(p)).cols).toBe(2);
  await show(p, 'start="text" columns="1"', 1000);
  expect((await set(p)).cols).toBe(1);
  // ragged: the lines end where their words do
  const ends = () =>
    frame(p)
      .locator('.col .ln')
      .evaluateAll(
        all =>
          new Set(
            all.map(l => {
              const r = document.createRange();
              r.selectNodeContents(l);
              return Math.round(r.getBoundingClientRect().right - l.closest('.col')!.getBoundingClientRect().left);
            }),
          ).size,
      );
  await show(p, 'start="text"');
  await set(p);
  const even = await ends();
  await show(p, 'start="text" align="start"');
  await set(p);
  expect(await ends()).toBeGreaterThan(even * 1.5);
});

test("the reader's own change stays over the page's, and a theme's change keeps the page's", async ({ page: p }) => {
  await show(p, 'start="text" size="1" margins="5" remember');
  const asked = await set(p);
  await p.evaluate(() => (document.querySelector('typeset-book') as any).setTheme('linen'));
  await expect.poll(async () => (await set(p)).paper).not.toBe(asked.paper);
  await p.evaluate(() => (document.querySelector('typeset-book') as any).setTheme('book'));
  await expect.poll(() => set(p)).toEqual(asked);
  // in Aa, as a reader does
  await frame(p).locator('.stage').focus();
  await p.keyboard.press('s');
  await frame(p).getByRole('button', { name: 'Larger type' }).click();
  await expect.poll(async () => (await set(p)).fs).toBeGreaterThan(asked.fs);
  const { fs } = await set(p);
  await show(p, 'start="text" size="1" margins="5" remember');
  const back = await set(p);
  expect(back.fs).toBe(fs);
  // (the page's margins too: a line of as many letters, to within one)
  expect(back.colW / back.fs).toBeLessThanOrEqual(asked.colW / asked.fs + 1);
});

test('how the book is set, changed by the page: applied where the book is, all at once, in the same frame', async ({
  page: p,
}) => {
  await show(p, 'start="text"');
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.5 }));
  await expect.poll(() => place(p)).toMatch(/Page \d{2,}/);
  const plain = await set(p);
  const chapter = (await place(p)).split(', ')[1];
  // (every way the page looks, from one to the next; and that the frame is the one there was)
  await frame(p)
    .locator('.reader')
    .evaluate(el => {
      const w = window as any;
      w.looks = [];
      const look = () => {
        const v = (k: string) => getComputedStyle(el).getPropertyValue(k).trim();
        const now = [v('--paper'), v('--fs'), v('--lh')].join(' ');
        if (w.looks.at(-1) !== now) w.looks.push(now);
        requestAnimationFrame(look);
      };
      look();
    });
  const looks = () => p.frames()[1].evaluate(() => (window as any).looks as string[]);
  await p.evaluate(() => {
    const b = document.querySelector('typeset-book')!;
    b.setAttribute('appearance', 'dark');
    b.setAttribute('theme', 'linen');
    b.setAttribute('size', '2');
    b.setAttribute('line-spacing', '1.8');
  });
  await expect.poll(async () => (await set(p)).fs).toBeGreaterThan(plain.fs);
  const dark = await set(p);
  expect(dark.lh).toBe(Math.round(dark.fs * 1.8));
  expect(dark.paper).not.toBe(plain.paper);
  expect(await looks(), 'one look, then the other').toHaveLength(2);
  expect((await place(p)).split(', ')[1]).toBe(chapter);
  // the colours alone: nothing set again; a paper, and the attributes taken away
  await p.evaluate(() => document.querySelector('typeset-book')!.setAttribute('appearance', 'light'));
  await expect.poll(async () => (await set(p)).paper).not.toBe(dark.paper);
  expect((await set(p)).fs).toBe(dark.fs);
  await p.evaluate(() => document.querySelector('typeset-book')!.setAttribute('paper', '#102030'));
  await expect.poll(async () => (await set(p)).paper.trim()).toBe('#102030');
  await p.evaluate(() => {
    const b = document.querySelector('typeset-book')!;
    for (const k of ['appearance', 'theme', 'size', 'line-spacing', 'paper']) b.removeAttribute(k);
  });
  await expect.poll(() => set(p)).toEqual(plain);
  expect((await place(p)).split(', ')[1]).toBe(chapter);
  expect(await heardOf(p, 'ready')).toHaveLength(1);
  // another part of the book is the book opened again
  await p.evaluate(() => document.querySelector('typeset-book')!.setAttribute('chapters', '2'));
  await expect.poll(() => heardOf(p, 'ready')).toHaveLength(2);
});

test('what the reader changed stays theirs as the page changes it; a command after a change follows it', async ({
  page: p,
}) => {
  await show(p, 'start="text" size="1"');
  await frame(p).locator('.stage').focus();
  await p.keyboard.press('s');
  await frame(p).getByRole('button', { name: 'Larger type' }).click();
  await frame(p).locator('.th', { hasText: 'Linen' }).click();
  await p.keyboard.press('Escape');
  const asked = await set(p);
  await p.evaluate(() => {
    const b = document.querySelector('typeset-book') as any;
    b.setAttribute('size', '-3');
    b.setAttribute('margins', '9');
  });
  await expect.poll(async () => (await set(p)).colW).toBeLessThan(asked.colW);
  expect((await set(p)).fs).toBe(asked.fs);
  // (a theme set by the method is shown over theirs, and another attribute leaves it)
  await p.evaluate(() => (document.querySelector('typeset-book') as any).setTheme('slate'));
  await expect.poll(async () => (await set(p)).paper).not.toBe(asked.paper);
  const slate = await set(p);
  await p.evaluate(() => {
    const b = document.querySelector('typeset-book') as any;
    b.setAttribute('margins', '0');
    b.goTo({ chapter: 4 });
  });
  await expect.poll(async () => (await set(p)).colW).toBeGreaterThan(slate.colW);
  expect((await set(p)).paper).toBe(slate.paper);
  await expect.poll(() => place(p)).toMatch(/IV/);
});

test('with off="links", a link out of the book does nothing', async ({ page: p }) => {
  const text = '<p>See <a href="https://example.org/">the other site</a> for more.</p>';
  const body = epubOf('Links', '', [`<h1>One</h1>${text}`]);
  await p.route('**/books/links.epub', r => r.fulfill({ body }));
  const press = async (off: string) => {
    await hostPage(p, `<typeset-book src="/books/links.epub" start="1" off="${off}"></typeset-book>`);
    await ready(p);
    await frame(p).locator('.col').getByText('the other site').click();
  };
  await press('');
  await expect(frame(p).getByRole('dialog', { name: 'Open this link' })).toBeVisible();
  await press('links');
  // (the dialog would be there within a frame or two)
  await frame(p)
    .locator('body')
    .evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(frame(p).getByRole('dialog')).toHaveCount(0);
});

test('a book opened from a shelf or over the page is set again with the element it came from', async ({ page: p }) => {
  await p.route('**/shelf.json', r => r.fulfill({ json: [{ title: 'Meditations', src: BOOK }] }));
  await hostPage(p, '<typeset-library src="/shelf.json" appearance="light"></typeset-library>');
  await p.getByRole('button', { name: 'Meditations' }).click();
  await ready(p);
  const light = await set(p);
  await p.evaluate(() => document.querySelector('typeset-library')!.setAttribute('appearance', 'dark'));
  await expect.poll(async () => (await set(p)).paper).not.toBe(light.paper);
  const dark = await set(p);
  await hostPage(p, `<typeset-open src="${BOOK}" appearance="light"><button id="go">Read</button></typeset-open>`);
  await p.locator('#go').click();
  await ready(p);
  await p.evaluate(() => document.querySelector('typeset-open')!.setAttribute('appearance', 'dark'));
  await expect.poll(async () => (await set(p)).paper).toBe(dark.paper);
  expect(await heardOf(p, 'ready')).toHaveLength(1);
});

test('a shelf follows its src, and tells the page of a list it cannot read', async ({ page: p }) => {
  const cover = '/books/cover.png';
  await p.route('**/one.json', r => r.fulfill({ json: [{ title: 'Meditations', src: BOOK, cover }] }));
  await p.route('**/two.json', r => r.fulfill({ json: { books: [{ title: 'Tables', src: '/books/tables.epub' }] } }));
  await p.route('**/gone.json', r => r.fulfill({ status: 404, json: [] }));
  await hostPage(p, '<typeset-library src="/one.json"></typeset-library>');
  await expect(p.getByRole('button', { name: 'Meditations' })).toBeVisible();
  const pictures = () =>
    p.locator('typeset-library .c').evaluateAll(all => all.map(c => (c as HTMLElement).style.backgroundImage));
  await expect.poll(async () => (await pictures()).join()).toContain(cover);
  const list = (src: string) =>
    p.evaluate(src => document.querySelector('typeset-library')!.setAttribute('src', src), src);
  await list('/two.json');
  await expect(p.getByRole('button', { name: 'Tables' })).toBeVisible();
  await expect(p.getByRole('button', { name: 'Meditations' })).toHaveCount(0);
  await list('/gone.json');
  await expect.poll(() => heardOf(p, 'error')).toHaveLength(1);
  await expect(p.locator('typeset-library')).toContainText('could not be read');
});

test('a value an attribute does not take is left out, and the console says what it takes', async ({ page: p }) => {
  const said: string[] = [];
  p.on('console', m => m.type() === 'warning' && said.push(m.text()));
  await show(p, 'start="text"');
  const plain = await set(p);
  expect(said).toEqual([]);
  await show(
    p,
    'start="text" size="huge" margins="40" line-spacing="0" columns="1.5" align="left" appearance="night" theme="sepia" ui="tiny" chapters="3,5" paper="parchment" off="links arrow"',
  );
  expect(await set(p)).toEqual(plain);
  for (const k of [
    'size="huge"',
    'margins="40"',
    'line-spacing="0"',
    'columns="1.5"',
    'align="left"',
    'appearance="night"',
    'theme="sepia"',
    'ui="tiny"',
    'chapters="3,5"',
    'paper="parchment"',
    'off="arrow"',
  ])
    expect(
      said.filter(s => s.includes(k) && s.includes('expected')),
      k,
    ).toHaveLength(1);
});

test('<typeset-open>, open() and <typeset-library> set their books the same', async ({ page: p }) => {
  await hostPage(p, `<typeset-open src="${BOOK}" start="3" size="2"><button id="go">Read</button></typeset-open>`);
  await p.locator('#go').click();
  await ready(p);
  await expect.poll(() => place(p)).toMatch(/III/);
  const big = (await set(p)).fs;
  await hostPage(p, '<p>A page.</p>');
  await p.evaluate(async src => {
    const { open } = await import('/typeset/typeset.js' as string);
    open({ src, start: 3, size: 2, lineSpacing: 1.6 });
  }, BOOK);
  await ready(p);
  await expect.poll(() => place(p)).toMatch(/III/);
  const by = await set(p);
  expect([by.fs, by.lh]).toEqual([big, Math.round(big * 1.6)]);
  await p.route('**/shelf.json', r => r.fulfill({ json: [{ title: 'Meditations', src: BOOK }] }));
  await hostPage(p, '<typeset-library src="/shelf.json" start="3" size="2"></typeset-library>');
  await p.getByRole('button', { name: 'Meditations' }).click();
  await expect.poll(() => place(p), { timeout: 20_000 }).toMatch(/III/);
  // (in its place on the page, where the type is a box's)
  const shelved = (await set(p)).fs;
  await show(p, 'start="3" size="2"');
  expect(shelved).toBe((await set(p)).fs);
  // (its paper too)
  const paper = () => p.locator('typeset-book').evaluate(b => b.style.getPropertyValue('--paper'));
  await show(p, 'paper="#f3ece0"');
  const own = await paper();
  await hostPage(p, '<typeset-library src="/shelf.json" paper="#f3ece0"></typeset-library>');
  await p.getByRole('button', { name: 'Meditations' }).click();
  await expect.poll(paper, { timeout: 20_000 }).toBe(own);
  expect(shelved).toBeLessThan(big);
});
