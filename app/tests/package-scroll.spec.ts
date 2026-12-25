/** Tests a book on a page that scrolls. Over a book in its box, a vertical scroll moves the page
 *  and a horizontal one turns the book. Over a book that fills the window, both turn the book. A
 *  book far down the page loads when the user scrolls near it. */
import type { Page } from '@playwright/test';
import { expect, test } from './base';
import { fullButton, heardOf, hostPage, place, ready, readerFrame } from './page';

const BOOK = '<typeset-book src="/books/meditations.epub" style="height: 500px"></typeset-book>';
/** Opens the book on a page with 600 px above it and 3000 px below it, and scrolls to it. */
const open = async (p: Page) => {
  await hostPage(p, `<div style="height: 600px"></div>${BOOK}<div style="height: 3000px"></div>`);
  await ready(p);
  await p.evaluate(() => scrollTo(0, 500));
  // Goes to a page of text that is far from both ends of the book.
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.3 }));
  await expect.poll(() => page(p)).toBeGreaterThan(20);
};
/** The page in view, and the number of pages. */
const pages = async (p: Page) =>
  /^Page (\d+) of (\d+)/
    .exec(await place(p))!
    .slice(1)
    .map(Number);
const page = async (p: Page) => (await pages(p))[0];
const scrolled = (p: Page) => p.evaluate(() => scrollY);
const middle = async (p: Page) => {
  const b = (await p.locator('typeset-book').boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2] as const;
};

test('over a book in its box the wheel scrolls the page, and sideways it turns pages', async ({ page: p }) => {
  await open(p);
  const at = await page(p);
  await p.mouse.move(...(await middle(p)));
  await p.mouse.wheel(0, 120);
  await expect.poll(() => scrolled(p)).toBe(620);
  await p.waitForTimeout(250); // after GESTURE ms (input.ts) the next wheel event begins a new gesture
  await p.mouse.wheel(120, 0);
  await expect.poll(() => page(p)).toBe(at + 1);
  expect(await scrolled(p)).toBe(620);
  // A scroll that begins above the book continues when the book moves under the pointer.
  await p.waitForTimeout(250); // the sideways gesture ends first, as above
  await p.evaluate(() => scrollTo(0, 0));
  await p.mouse.move(400, 500);
  for (let y = 120; y <= 720; y += 120) {
    await p.mouse.wheel(0, 120);
    await expect.poll(() => scrolled(p)).toBe(y);
  }
  expect(await page(p)).toBe(at + 1);
});

test("a trackpad's scroll that drifts sideways scrolls the page and turns nothing", async ({ page: p }) => {
  await open(p);
  const at = await page(p);
  await p.mouse.move(...(await middle(p)));
  // The events are a few milliseconds apart, so they belong to one gesture.
  for (const [x, y] of [
    [4, 40],
    [0, 30],
    [60, 20],
    [60, 10],
    [0, 40],
  ])
    await p.mouse.wheel(x, y);
  await expect.poll(() => scrolled(p)).toBe(640);
  await p.waitForTimeout(300); // no event says that the page was not turned
  expect(await page(p)).toBe(at);
});

test('the wheel turns a book that fills the window, until it is back in its box', async ({ page: p }) => {
  await open(p);
  const [, count] = await pages(p);
  await fullButton(p, 'Expand');
  await p.mouse.move(640, 400);
  // In the window the book has other pages, two side by side.
  await expect.poll(async () => (await pages(p))[1]).not.toBe(count);
  const wide = await page(p);
  await p.mouse.wheel(0, 120);
  await expect.poll(() => page(p)).toBe(wide + 1);
  // Waits until the bar has hidden, so that the pointer can show it again.
  await expect(p.frameLocator('typeset-book iframe').locator('.bar')).toHaveClass(/away/);
  await fullButton(p, 'Close');
  await expect.poll(() => scrolled(p)).toBe(500);
  await expect.poll(async () => (await pages(p))[1]).toBe(count);
  const then = await page(p);
  await p.mouse.move(...(await middle(p)));
  await p.mouse.wheel(0, 120);
  await expect.poll(() => scrolled(p)).toBe(620);
  expect(await page(p)).toBe(then);
});

test.describe('a finger', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });

  /** Drags a finger with events that come from the system, because the browser does not scroll for
   *  touch events that are made in the page. */
  const drag = async (p: Page, dx: number, dy: number) => {
    const [x, y] = await middle(p);
    const cdp = await p.context().newCDPSession(p);
    const send = (type: string, touchPoints: { x: number; y: number }[]) =>
      cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints });
    await send('touchStart', [{ x, y }]);
    for (let i = 1; i <= 12; i++) await send('touchMove', [{ x: x + (dx * i) / 12, y: y + (dy * i) / 12 }]);
    await send('touchEnd', []);
  };

  test('a vertical drag over a book in its box scrolls the page, a sideways one turns it', async ({ page: p }) => {
    await open(p);
    const at = await page(p);
    const fr = readerFrame(p);
    const selected = () => fr.evaluate(() => getSelection()!.toString().length);
    await fr.evaluate(() => {
      const ln = [...document.querySelectorAll('.col .ln[data-b]')].find(e => {
        const b = e.getBoundingClientRect();
        return b.left > 0 && b.right < innerWidth;
      })!;
      getSelection()!.selectAllChildren(ln);
    });
    expect(await selected()).toBeGreaterThan(5);
    await drag(p, 0, -200);
    await expect.poll(() => scrolled(p)).toBeGreaterThan(600);
    expect(await selected()).toBeGreaterThan(5);
    expect(await page(p)).toBe(at);
    await fr.evaluate(() => getSelection()!.removeAllRanges());
    // The page glides on after the drag, until the book is out of the window. The test waits for
    // the end of that and scrolls back.
    let y = -1;
    await expect.poll(async () => y === (y = await scrolled(p)), { intervals: [100] }).toBe(true);
    await p.evaluate(() => scrollTo(0, 500));
    await drag(p, -150, -10);
    await expect.poll(() => page(p)).toBe(at + 1);
    expect(await scrolled(p)).toBe(500);
  });
});

test('a book far down a page loads only when the user scrolls near it', async ({ page: p }) => {
  const asked: string[] = [];
  p.on('request', r => {
    if (/\/typeset\/(?!(typeset|steady)\.js)|\/books\//.test(r.url())) asked.push(r.url());
  });
  await hostPage(
    p,
    '<div style="height: 20000px">A long page.</div><typeset-book src="/books/meditations.epub" style="height: 600px"></typeset-book>',
  );
  await p.waitForLoadState('networkidle');
  expect(asked).toEqual([]);
  expect(await heardOf(p, 'error')).toEqual([]);
  await p.locator('typeset-book').scrollIntoViewIfNeeded();
  await ready(p);
  await expect(p.frameLocator('typeset-book iframe').locator('.ln').first()).toBeVisible();
});
