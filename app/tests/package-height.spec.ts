/** A book's box in the browser inside a phone's app: its view grows and shrinks with the app's
 *  bars, which a browser's `vh` does not (Playwright's window, resized, is such a view). */
import { devices, type Page } from '@playwright/test';
import { expect, test } from './base';
import { hostPage, ready } from './page';

const { defaultBrowserType: _, viewport, ...phone } = devices['iPhone 13'];
const { width } = viewport;
test.use({ ...phone, viewport: { width, height: 660 } });

const height = (p: Page) => p.locator('typeset-book').evaluate(e => e.getBoundingClientRect().height);
/** How often the book has been set since it opened. */
const set = (p: Page) =>
  p
    .frames()
    .find(f => f.url().includes('embed.html'))!
    .evaluate(() => performance.getEntriesByName('open:first-layout').length);
/** The app's bars gone and back, by steps, as a scroll moves them. */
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
  test(`a box keeps its height (${whose}) and its page while an app's bars slide, and takes another once the phone is turned`, async ({
    page: p,
  }) => {
    // (a ResizeObserver's loop is told to the page, whose errors a site may collect)
    const errors: string[] = [];
    p.on('pageerror', e => errors.push(e.message));
    await hostPage(p, `<style>${style}</style><typeset-book src="/books/meditations.epub"></typeset-book>`);
    await ready(p);
    expect(await height(p)).toBeCloseTo(tall, 0);
    const before = await set(p);
    await bars(p);
    expect(await height(p)).toBeCloseTo(tall, 0);
    expect(await set(p)).toBe(before);
    // turned on its side, and back
    await p.setViewportSize({ width: 745, height: 340 });
    await expect.poll(() => height(p)).toBeLessThan(425);
    await expect.poll(() => set(p)).toBeGreaterThan(before);
    await p.setViewportSize({ width, height: 660 });
    await expect.poll(() => height(p)).toBeCloseTo(tall, 0);
    expect(errors).toEqual([]);
  });

test("a height a page gives in px is the page's to change, bars or none", async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 500px"></typeset-book>');
  await ready(p);
  await bars(p);
  await p.locator('typeset-book').evaluate((e: HTMLElement) => (e.style.height = '430px'));
  await expect.poll(() => height(p)).toBe(430);
});

test("a book in its box is at none of the screen's edges, and keeps clear of them over the window", async ({
  page: p,
}) => {
  // (the page runs to the phone's edges, as many are made to)
  await hostPage(
    p,
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><typeset-book src="/books/meditations.epub"></typeset-book>',
  );
  await ready(p);
  const corner = p.frameLocator('typeset-book iframe').locator('.corner').first();
  const foot = () => corner.evaluate(e => Math.round(innerHeight - e.getBoundingClientRect().bottom));
  const there = await foot();
  // the app's bars away: the home indicator's edge is the page's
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
