/** Tests a book whose pages turn from right to left, as its spine says. Keys and gestures that
 *  point left or right are reversed. Those that only mean "next" or "previous" (Space, a wheel's
 *  notch, Page Down) are not. */
import type { Page } from '@playwright/test';
import { hebrew } from './epub';
import { cur, expect, openFile, place, settled, test, turn } from './fixtures';

const open = (p: Page) => openFile(p, { name: 'he.epub', buffer: hebrew() });

// One page at a time, except where a test sets another size.
test.use({ viewport: { width: 900, height: 800 } });

test.describe('two pages side by side', () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  test('the first page is on the right and the next page on its left', async ({ page: p }) => {
    await open(p);
    const left = async (sel: string) => (await p.locator(sel).first().boundingBox())!.x;
    const cols = async (k: number) => [await left(`.col[data-col="${k}"]`), await left(`.col[data-col="${k + 1}"]`)];
    let [first, second] = await cols(0);
    expect(first).toBeGreaterThan(second + 200);
    await expect(p.locator('.pn')).toHaveText([/^\s*1\s*$/, /^\s*2\s*$/]);
    const [one, two] = await p.locator('.pn').evaluateAll(ns => ns.map(n => n.getBoundingClientRect().x));
    expect(one).toBeGreaterThan(first);
    expect(two).toBeLessThan(first);
    // The book's opening page cannot be bookmarked; the next two pages can.
    await turn(p, ' ');
    await p.keyboard.press('b');
    await expect.poll(async () => (await left('.ribbon')) > (await cols(2))[0]).toBe(true);
    // Now and then the reader positions the columns anew, so the order is also checked further on.
    for (let i = 0; i < 9; i++) await turn(p, ' ');
    expect(await cur(p)).toBe(20);
    [first, second] = await cols(20);
    expect(first).toBeGreaterThan(second + 200);
    const box = (await p.locator('.stage').boundingBox())!;
    expect(second).toBeGreaterThan(box.x);
    expect(first).toBeLessThan(box.x + box.width);
  });
});

test('Left goes forward and Right goes back; Space and Page Down go forward', async ({ page: p }) => {
  await open(p);
  let at = 0;
  for (const [key, by] of [
    ['ArrowLeft', 1],
    ['h', 1],
    ['ArrowRight', -1],
    ['l', -1],
    [' ', 1],
    ['PageDown', 1],
    ['ArrowDown', 1],
    ['j', 1],
    ['ArrowUp', -1],
    ['Shift+ ', -1],
  ] as const) {
    await turn(p, key);
    expect(await cur(p), key).toBe((at += by));
  }
  await p.keyboard.press('?');
  await expect(
    p.locator('.dialog tr, .dialog li, .dialog dl > *').filter({ hasText: 'Next or previous column' }).first(),
  ).toHaveText(/←.*→/);
});

test("a sideways wheel, a click at a side and a drag follow the pages' order", async ({ page: p }) => {
  await open(p);
  const st = (await p.locator('.stage').boundingBox())!;
  const y = st.y + st.height / 2;
  const at = async (k: number) => {
    await expect.poll(() => cur(p)).toBe(k);
    await settled(p);
  };
  await p.mouse.move(st.x + st.width / 2, y);
  await p.mouse.wheel(-120, 0);
  await at(1);
  await p.waitForTimeout(250); // after QUIET ms (wheel.ts) the next wheel event begins a new gesture
  await p.mouse.wheel(0, 120);
  await at(2);
  await p.mouse.click(st.x + 20, y);
  await at(3);
  await p.mouse.click(st.x + st.width - 20, y);
  await at(2);
  // The track follows the pointer. A drag to the right brings in the page on the left, the next
  // one.
  await p.mouse.move(st.x + 80, y);
  await p.mouse.down();
  await p.mouse.move(st.x + 200, y, { steps: 6 });
  await p.mouse.move(st.x + 420, y, { steps: 6 });
  await p.mouse.up();
  await at(3);
});

test('the progress line runs from right to left, for its keys and a drag', async ({ page: p }) => {
  await open(p);
  const line = p.getByRole('slider', { name: 'Place in the book' });
  await line.focus();
  await line.press('ArrowLeft');
  await expect.poll(() => cur(p)).toBe(1);
  await line.press('ArrowLeft');
  await expect.poll(() => cur(p)).toBe(2);
  await line.press('ArrowRight');
  await line.press('ArrowRight');
  await expect.poll(() => cur(p)).toBe(0);
  await line.press('ArrowRight'); // there is no page before the first
  await expect.poll(() => line.inputValue()).toBe('0');
  await p.mouse.move(400, 5); // shows the bar, and the progress line with it
  const b = (await line.boundingBox())!;
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width / 4, b.y + b.height / 2, { steps: 5 });
  await p.mouse.up();
  const pages = Number(/of (\d+)/.exec(await place(p))![1]);
  expect(pages).toBeGreaterThan(8);
  await expect.poll(() => cur(p)).toBe(Math.round((pages - 1) / 4));
});

test('a tap at the left edge turns to the next page, at the right to the previous', async ({ browser }, info) => {
  const ctx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    hasTouch: true,
    viewport: { width: 390, height: 800 },
  });
  const p = await ctx.newPage();
  await open(p);
  await p.touchscreen.tap(20, 400);
  await expect.poll(() => cur(p)).toBe(1);
  await p.touchscreen.tap(370, 400);
  await expect.poll(() => cur(p)).toBe(0);
  await ctx.close();
});
