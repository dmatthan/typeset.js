/** A page scrolled past a book in its box: up and down is the page's, across is the book's;
 *  bigger than its box, both are the book's again. And a book not yet scrolled to. */
import type { Page } from '@playwright/test';
import { expect, test } from './base';
import { fullButton, heardOf, hostPage, ready } from './page';

const BOOK = '<typeset-book src="/books/meditations.epub" style="height: 500px"></typeset-book>';
/** The book with 600 px of page above it and plenty below. */
const open = async (p: Page) => {
  await hostPage(p, `<div style="height: 600px"></div>${BOOK}<div style="height: 3000px"></div>`);
  await ready(p);
  await p.evaluate(() => scrollTo(0, 500));
  // (a page of text, away from either end)
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.3 }));
  await expect.poll(() => page(p)).toBeGreaterThan(20);
};
const place = (p: Page) =>
  p
    .frameLocator('typeset-book iframe')
    .getByRole('slider', { name: 'Place in the book' })
    .getAttribute('aria-valuetext')
    .then(t => (/^Page (\d+) of (\d+)/.exec(t ?? '') ?? []).slice(1).map(Number));
const page = async (p: Page) => (await place(p))[0];
const scrolled = (p: Page) => p.evaluate(() => scrollY);
const middle = async (p: Page) => {
  const b = (await p.locator('typeset-book').boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2] as const;
};

test('the wheel down over a book in its box scrolls the page; across, it turns the book', async ({ page: p }) => {
  await open(p);
  const at = await page(p);
  await p.mouse.move(...(await middle(p)));
  await p.mouse.wheel(0, 120);
  await expect.poll(() => scrolled(p)).toBe(620);
  await p.waitForTimeout(250); // (that gesture over: input.ts, GESTURE)
  await p.mouse.wheel(120, 0);
  await expect.poll(() => page(p)).toBe(at + 1);
  expect(await scrolled(p)).toBe(620);
  // a scroll begun on the page above goes on when the book comes under the pointer
  await p.evaluate(() => scrollTo(0, 0));
  await p.mouse.move(400, 500);
  for (let y = 120; y <= 720; y += 120) {
    await p.mouse.wheel(0, 120);
    await expect.poll(() => scrolled(p)).toBe(y);
  }
  expect(await page(p)).toBe(at + 1);
});

test("a trackpad's scroll that wavers sideways goes on scrolling, and turns nothing", async ({ page: p }) => {
  await open(p);
  const at = await page(p);
  await p.mouse.move(...(await middle(p)));
  // (one gesture: its events a few ms apart)
  for (const [x, y] of [
    [4, 40],
    [0, 30],
    [60, 20],
    [60, 10],
    [0, 40],
  ])
    await p.mouse.wheel(x, y);
  await expect.poll(() => scrolled(p)).toBe(640);
  await p.waitForTimeout(300); // (nothing comes: no event says so)
  expect(await page(p)).toBe(at);
});

test('filling the window, the wheel turns the book; back in its box it scrolls the page again', async ({ page: p }) => {
  await open(p);
  const [, pages] = await place(p);
  await fullButton(p, 'Expand');
  await p.mouse.move(640, 400);
  // (its pages are other ones there, two side by side)
  await expect.poll(async () => (await place(p))[1]).not.toBe(pages);
  const wide = await page(p);
  await p.mouse.wheel(0, 120);
  await expect.poll(() => page(p)).toBe(wide + 1);
  // (the bar gone by itself, so that it is the pointer that brings it back)
  await expect(p.frameLocator('typeset-book iframe').locator('.bar')).toHaveClass(/away/);
  await fullButton(p, 'Close');
  await expect.poll(() => scrolled(p)).toBe(500);
  await expect.poll(async () => (await place(p))[1]).toBe(pages);
  const then = await page(p);
  await p.mouse.move(...(await middle(p)));
  await p.mouse.wheel(0, 120);
  await expect.poll(() => scrolled(p)).toBe(620);
  expect(await page(p)).toBe(then);
});

test.describe('a finger', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });

  /** A finger's drag as the system sends it (events made in the page would skip what the
   *  browser itself takes for a scroll). */
  const drag = async (p: Page, dx: number, dy: number) => {
    const [x, y] = await middle(p);
    const cdp = await p.context().newCDPSession(p);
    const send = (type: string, touchPoints: { x: number; y: number }[]) =>
      cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints });
    await send('touchStart', [{ x, y }]);
    for (let i = 1; i <= 12; i++) await send('touchMove', [{ x: x + (dx * i) / 12, y: y + (dy * i) / 12 }]);
    await send('touchEnd', []);
  };

  test('up and down over a book in its box scrolls the page, and leaves what is selected; across, it turns', async ({
    page: p,
  }) => {
    await open(p);
    const at = await page(p);
    const fr = p.frames().find(f => f.url().includes('embed.html'))!;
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
    // (a flick glides on, the book out of the window: at rest, and back to it)
    let y = -1;
    await expect.poll(async () => y === (y = await scrolled(p)), { intervals: [100] }).toBe(true);
    await p.evaluate(() => scrollTo(0, 500));
    await drag(p, -150, -10);
    await expect.poll(() => page(p)).toBe(at + 1);
    expect(await scrolled(p)).toBe(500);
  });
});

test('a book far down a page is fetched as the reader nears it, and opens as any other', async ({ page: p }) => {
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
