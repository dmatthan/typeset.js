/** Tests the height of a book's box in the browser inside a phone's app. There the window grows and
 *  shrinks with the app's bars and `vh` changes with it, unlike in the phone's own browser. A
 *  resized window in Playwright does the same. */
import type { Page } from '@playwright/test';
import { expect, phone, test } from './base';
import { hostPage, ready } from './page';

const { width } = phone.viewport;
test.use({ ...phone, viewport: { width, height: 660 } });

const height = (p: Page) => p.locator('typeset-book').evaluate(e => e.getBoundingClientRect().height);
/** How often the book has been laid out since the page loaded. */
const set = (p: Page) =>
  p
    .frames()
    .find(f => f.url().includes('embed.html'))!
    .evaluate(() => performance.getEntriesByName('open:first-layout').length);
/** Hides the app's bars and shows them again in steps, as scrolling does. */
async function bars(p: Page) {
  for (const h of [680, 710, 745, 720, 640, 660, 745]) {
    await p.setViewportSize({ width, height: h });
    await p.waitForTimeout(200);
  }
}

for (const [whose, style, tall] of [
  ["the element's own", '', 561],
  ["a site's, by the window", 'typeset-book { height: 80vh }', 528],
] as const)
  test(`a box keeps its height as an app's bars move, until the phone is turned (${whose})`, async ({ page: p }) => {
    await hostPage(p, `<style>${style}</style><typeset-book src="/books/meditations.epub"></typeset-book>`);
    await ready(p);
    expect(await height(p)).toBeCloseTo(tall, 0);
    const before = await set(p);
    await bars(p);
    expect(await height(p)).toBeCloseTo(tall, 0);
    expect(await set(p)).toBe(before);
    // The phone is turned on its side, and back.
    await p.setViewportSize({ width: 745, height: 340 });
    await expect.poll(() => height(p)).toBeLessThan(425);
    await expect.poll(() => set(p)).toBeGreaterThan(before);
    await p.setViewportSize({ width, height: 660 });
    await expect.poll(() => height(p)).toBeCloseTo(tall, 0);
  });

test('a page can change a height that it set in px, while the bars move or not', async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 500px"></typeset-book>');
  await ready(p);
  await bars(p);
  await p.locator('typeset-book').evaluate((e: HTMLElement) => (e.style.height = '430px'));
  await expect.poll(() => height(p)).toBe(430);
});

test("only a book that fills the window keeps clear of the screen's edges", async ({ page: p }) => {
  // The page extends to the edges of the screen (`viewport-fit=cover`), as many pages do.
  await hostPage(
    p,
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><typeset-book src="/books/meditations.epub"></typeset-book>',
  );
  await ready(p);
  const corner = p.frameLocator('typeset-book iframe').locator('.corner').first();
  const foot = () => corner.evaluate(e => Math.round(innerHeight - e.getBoundingClientRect().bottom));
  const there = await foot();
  // The app's bars are hidden, and the page reaches the edge with the home indicator.
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });
  const told = () =>
    corner.evaluate(() => {
      const d = document.body.appendChild(document.createElement('div'));
      d.style.paddingBottom = 'env(safe-area-inset-bottom)';
      const px = getComputedStyle(d).paddingBottom;
      d.remove();
      return px;
    });
  await expect.poll(told).toBe('34px');
  expect(await foot()).toBe(there);
  await p.locator('typeset-book').evaluate((e: any) => e.expand());
  await expect.poll(foot).toBeGreaterThanOrEqual(34);
});
