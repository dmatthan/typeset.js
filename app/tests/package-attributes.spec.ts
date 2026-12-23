/** What a page says of a book in its HTML: where it opens and how it is set, each what the
 *  reader starts from and may change. */
import type { Page } from '@playwright/test';
import { expect, test } from './base';
import { hostPage, ready } from './page';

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
const at = (p: Page) => frame(p).getByRole('slider', { name: 'Place in the book' }).getAttribute('aria-valuetext');
const show = async (p: Page, attrs: string, width = 640) => {
  await hostPage(p, `<typeset-book src="${BOOK}" ${attrs} style="height: 560px; width: ${width}px"></typeset-book>`);
  await ready(p);
  await expect(frame(p).locator('.pn').first()).toBeAttached();
};

test('start: past the title page, or at a chapter; a place kept comes first', async ({ page: p }) => {
  await show(p, '');
  await expect(frame(p).locator('.tl-title')).toBeInViewport();
  await show(p, 'start="text"');
  await expect.poll(() => at(p)).toMatch(/^Page [2-9] of \d+, .*I\b/);
  const first = await at(p);
  await show(p, 'start="3"');
  await expect.poll(() => at(p)).toMatch(/III/);
  // more than the book has: its title page, and the page's author told
  const said: string[] = [];
  p.on('console', m => m.type() === 'warning' && said.push(m.text()));
  await show(p, 'start="99"');
  await expect(frame(p).locator('.tl-title')).toBeInViewport();
  expect(said.join()).toMatch(/start="99".*chapters/);
  // read on, and come back
  await show(p, 'start="text" remember');
  await expect.poll(() => at(p)).toBe(first);
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.5 }));
  await expect.poll(() => at(p)).not.toBe(first);
  const there = await at(p);
  await p.waitForTimeout(1000); // (the place is kept a moment after the page rests)
  await show(p, 'start="text" remember');
  await expect.poll(() => at(p)).toBe(there);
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
  await p.waitForTimeout(1000); // (kept a moment later)
  await show(p, 'start="text" size="1" margins="5" remember');
  const back = await set(p);
  expect(back.fs).toBe(fs);
  // (the page's margins too: a line of as many letters, to within one)
  expect(back.colW / back.fs).toBeLessThanOrEqual(asked.colW / asked.fs + 1);
});

test('a value an attribute does not take is left out, and the console says what it takes', async ({ page: p }) => {
  const said: string[] = [];
  p.on('console', m => m.type() === 'warning' && said.push(m.text()));
  await show(p, 'start="text"');
  const plain = await set(p);
  expect(said).toEqual([]);
  await show(p, 'start="text" size="huge" margins="40" line-spacing="0" columns="1.5" align="left" appearance="night"');
  expect(await set(p)).toEqual(plain);
  for (const k of [
    'size="huge"',
    'margins="40"',
    'line-spacing="0"',
    'columns="1.5"',
    'align="left"',
    'appearance="night"',
  ])
    expect(
      said.filter(s => s.includes(k) && s.includes('it takes')),
      k,
    ).toHaveLength(1);
});

test('<typeset-open>, open() and <typeset-library> set their books the same', async ({ page: p }) => {
  await hostPage(p, `<typeset-open src="${BOOK}" start="3" size="2"><button id="go">Read</button></typeset-open>`);
  await p.locator('#go').click();
  await ready(p);
  await expect.poll(() => at(p)).toMatch(/III/);
  const big = (await set(p)).fs;
  await hostPage(p, '<p>A page.</p>');
  await p.evaluate(async src => {
    const { open } = await import('/typeset/typeset.js' as string);
    open({ src, start: 3, size: 2, lineSpacing: 1.6 });
  }, BOOK);
  await ready(p);
  await expect.poll(() => at(p)).toMatch(/III/);
  const by = await set(p);
  expect([by.fs, by.lh]).toEqual([big, Math.round(big * 1.6)]);
  await p.route('**/shelf.json', r => r.fulfill({ json: [{ title: 'Meditations', src: BOOK }] }));
  await hostPage(p, '<typeset-library src="/shelf.json" start="3" size="2"></typeset-library>');
  await p.getByRole('button', { name: 'Meditations' }).click();
  await expect.poll(() => at(p), { timeout: 20_000 }).toMatch(/III/);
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
