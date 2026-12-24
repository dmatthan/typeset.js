/** Tests the foot of a book in its box on a page: the arrows, the row that they form with the bar,
 *  and when the bar shows and hides. */
import { hebrew } from './epub';
import { expect, phone, test } from './base';
import { still } from './audit';
import { barUp, counted, fullButton, hostPage, place, ready, readerFrame } from './page';

// No setting is stored before the page loads (base.ts).
test.use({ motion: null });

test('in its box a book has arrows under the text, which turn the page', async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 560px; width: 640px"></typeset-book>');
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  const prev = f.getByRole('button', { name: 'Previous page' }),
    next = f.getByRole('button', { name: 'Next page' });
  await expect(next).toBeVisible();
  await expect(prev).toBeDisabled();
  // The arrows are under the text, not beside it.
  const foot = await f.locator('.reader').evaluate(el => {
    const s = getComputedStyle(el);
    return parseFloat(s.getPropertyValue('--y0')) + parseFloat(s.getPropertyValue('--colH'));
  });
  for (const b of [prev, next])
    expect(await b.locator('svg').evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(foot);
  // Each arrow turns one page, as an arrow key does.
  const first = await place(p);
  await next.click();
  await expect.poll(() => place(p)).toMatch(/^Page 2 of/);
  await expect(prev).toBeEnabled();
  await prev.click();
  await expect.poll(() => place(p)).toBe(first);
  // On the last page, the arrow to the next page is disabled.
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 1 }));
  await expect(next).toBeDisabled();
  await expect(prev).toBeEnabled();
  const measure = () => f.locator('.reader').evaluate(el => getComputedStyle(el).getPropertyValue('--colW'));
  const wide = await measure();
  // A book that fills the window has no arrows.
  await fullButton(p, 'Expand');
  await expect(next).toHaveCount(0);
  await fullButton(p, 'Close');
  await expect(next).toBeVisible();
  await expect.poll(measure).toBe(wide);
  // Narrower boxes have arrows too, if there is room for them between the corners. The page can
  // turn them off. The text is as wide with them as without.
  for (const [w, shown, off] of [
    [560, 1, ''],
    [440, 1, ''],
    [320, 1, ''],
    [240, 0, ''],
    [640, 0, 'arrows'],
  ] as const) {
    await hostPage(
      p,
      `<typeset-book src="/books/meditations.epub" off="${off}" style="height: 560px; width: ${w}px"></typeset-book>`,
    );
    await ready(p);
    await expect(f.locator('.col .ln').first()).toBeVisible();
    await expect(next, `${w} ${off}`).toHaveCount(shown);
    await expect(prev, `${w} ${off}`).toHaveCount(shown);
    if (shown) {
      const [l, r] = await Promise.all([prev, next].map(b => b.evaluate(el => el.getBoundingClientRect().toJSON())));
      // The arrows are clear of the buttons in the corners, which are 12 px in and 44 px wide.
      expect(l.left).toBeGreaterThanOrEqual(56);
      expect(w - r.right).toBeGreaterThanOrEqual(56);
      await next.click();
      await expect.poll(() => place(p)).toMatch(/^Page 2 of/);
    }
  }
  expect(await measure()).toBe(wide);
  // In a book whose pages turn from right to left, the left arrow goes to the next page.
  await p.route('**/books/he.epub', r => r.fulfill({ body: hebrew(), contentType: 'application/epub+zip' }));
  await hostPage(p, '<typeset-book src="/books/he.epub" style="height: 560px; width: 640px"></typeset-book>');
  await ready(p);
  await expect(prev).toBeDisabled();
  const x = (b: typeof next) => b.evaluate(el => el.getBoundingClientRect().x);
  expect(await x(next)).toBeLessThan(await x(prev));
  await next.click();
  await expect.poll(() => place(p)).toMatch(/^Page 2 of/);
  // There are no arrows when the page shows less of the reader's interface (`ui`).
  for (const ui of ['minimal', 'none']) {
    await hostPage(p, `<typeset-book src="/books/meditations.epub" ui="${ui}" style="height: 560px"></typeset-book>`);
    await ready(p);
    await expect(f.locator('.col .ln').first()).toBeVisible();
    await expect(f.getByRole('button', { name: 'Next page' })).toHaveCount(0);
  }
});

test('a finger can tap the arrows of a book in its box', async ({ browser }, info) => {
  const ctx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    hasTouch: true,
    viewport: { width: 390, height: 800 },
  });
  const p = await ctx.newPage();
  await hostPage(p, '<typeset-book src="/books/meditations.epub"></typeset-book>');
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  await f.getByRole('button', { name: 'Next page' }).tap();
  await expect.poll(() => place(p)).toMatch(/^Page 2 of/);
  await f.getByRole('button', { name: 'Previous page' }).tap();
  await expect.poll(() => place(p)).toMatch(/^Page 1 of/);
  await ctx.close();
});

for (const [w, hasTouch] of [
  [361, true],
  [493, false],
  [900, false],
  [1180, false],
] as const)
  test(`at any margins the arrows stay centred and clear of the numbers (${w} px wide)`, async ({ browser }, info) => {
    const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, hasTouch });
    const p = await ctx.newPage();
    await hostPage(
      p,
      `<typeset-book src="/books/meditations.epub" style="height: 560px; width: ${w}px"></typeset-book>`,
    );
    await counted(p);
    const f = p.frameLocator('typeset-book iframe');
    const read = () =>
      f.locator('.reader').evaluate(el => {
        const box = (e: Element) => e.getBoundingClientRect();
        const [l, r] = [...el.querySelectorAll('.curtain')].map(box);
        const G = parseFloat(getComputedStyle(el).getPropertyValue('--G')),
          y0 = parseFloat(getComputedStyle(el).getPropertyValue('--y0')),
          colH = parseFloat(getComputedStyle(el).getPropertyValue('--colH'));
        const [a, b] = [...el.querySelectorAll('.arrow svg')].map(box);
        const pn = [...el.querySelectorAll('.pn')].map(box);
        const mid = (pn[0].left + pn.at(-1)!.right) / 2;
        return {
          text: r.left - l.right - G,
          under: Math.min(a.top, b.top) - y0 - colH,
          before: mid - a.right,
          after: b.left - mid,
          clear: Math.min(...pn.flatMap(n => [a, b].map(x => Math.max(n.left - x.right, x.left - n.right)))),
          capsule: box(el.querySelector('.capsule')!).width,
        };
      });
    let wider = 0;
    for (const margins of [10, 5, 0, -1, -5, -8]) {
      await p.evaluate(
        layout =>
          (document.querySelector('typeset-book') as any).setTheme({ format: 'typeset-theme/1', name: 'M', layout }),
        { margins },
      );
      // The theme starts a new layout, so the test waits until two readings in a row are the same.
      let was = '';
      await expect.poll(async () => was === (was = JSON.stringify(await read())), { intervals: [150] }).toBe(true);
      const now = await read();
      const said = `${w} wide, margins ${margins}: ${JSON.stringify(now)}`;
      expect(now.text, said).toBeGreaterThan(wider);
      wider = now.text;
      expect(now.under, said).toBeGreaterThanOrEqual(0);
      // The arrows are at the same distance from the middle of the pages in view, and clear of the
      // pages' numbers. The capsule is no wider for two pages than for one.
      expect(now.clear, said).toBeGreaterThan(16);
      expect(now.capsule, said).toBeLessThanOrEqual(300);
      expect(Math.abs(now.before - now.after), said).toBeLessThanOrEqual(1);
    }
    // A pressed arrow gets no background; only its ink changes.
    const next = f.getByRole('button', { name: 'Next page' });
    await (hasTouch ? next.tap() : next.hover());
    await expect(next).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await ctx.close();
  });

for (const [size, use] of [
  ['desktop', { viewport: { width: 700, height: 700 } }],
  ['phone', phone],
] as const)
  test(`with the bar, the buttons and the arrows at the foot form one level row (${size})`, async ({
    browser,
  }, info) => {
    const ctx = await browser.newContext({ ...use, baseURL: info.project.use.baseURL });
    const p = await ctx.newPage();
    const touch = size === 'phone';
    await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 560px"></typeset-book>');
    await ready(p);
    const f = p.frameLocator('typeset-book iframe');
    const fr = readerFrame(p);
    const row = () =>
      f.locator('.reader').evaluate(el =>
        ['.full .ibtn', '.capsule', '.more .ibtn', '.arrow.left svg', '.arrow.right svg'].map(q => {
          const r = el.querySelector(q)!.getBoundingClientRect();
          return { l: r.left, r: r.right, h: r.height, mid: (r.top + r.bottom) / 2 };
        }),
      );
    await expect(f.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
    await still(fr);
    const rest = await row();
    await expect(f.locator('.capsule')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    // While the bar is hidden, a tap between an arrow and the corner counts for the arrow.
    if (touch) {
      const box = (await p.locator('typeset-book').boundingBox())!;
      await p.touchscreen.tap(box.x + box.width - 30, box.y + rest[4].mid + 20);
      await expect.poll(() => place(p)).toMatch(/^Page 2 of/);
    }
    await barUp(p, touch);
    await still(fr);
    const [full, capsule, more, left, right] = await row();
    for (const b of [capsule, more]) {
      expect(b.h).toBeCloseTo(full.h, 0);
      expect(Math.abs(b.mid - full.mid)).toBeLessThanOrEqual(0.5);
    }
    expect(Math.min(capsule.l - full.r, more.l - capsule.r)).toBeGreaterThanOrEqual(7.5);
    expect([left, right]).toEqual(rest.slice(3));
    await expect(f.locator('.capsule')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await ctx.close();
  });

test('the bar shows for a mouse that rests at the foot, not for one on an arrow', async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 560px; width: 640px"></typeset-book>');
  await ready(p);
  const f = p.frameLocator('typeset-book iframe'),
    bar = f.locator('.bar');
  const box = (await p.locator('typeset-book').boundingBox())!;
  const middle = async (sel: string) => {
    const r = (await f.locator(sel).boundingBox())!;
    return [r.x + r.width / 2, r.y + r.height / 2] as const;
  };
  // Counts each time the bar shows, however briefly.
  const came = () => bar.evaluate(() => (window as any).came as number);
  await p.mouse.move(box.x + 320, box.y + 250);
  await expect(bar).toHaveClass(/away/, { timeout: 10_000 });
  await bar.evaluate(el => {
    (window as any).came = 0;
    new MutationObserver(() => {
      if (!el.classList.contains('away')) (window as any).came++;
    }).observe(el, { attributes: true, attributeFilter: ['class'] });
  });
  // Moves across the foot to the arrow and turns several pages.
  await p.mouse.move(...(await middle('.arrow.right')), { steps: 12 });
  for (const n of [2, 3, 4]) {
    await p.mouse.down();
    await p.mouse.up();
    await expect.poll(() => place(p)).toMatch(new RegExp(`^Page ${n} of`));
    await p.waitForTimeout(250);
  }
  await p.mouse.move(box.x + 320, box.y + 250, { steps: 12 });
  await p.mouse.move(...(await middle('.arrow.left')), { steps: 12 });
  await p.mouse.down();
  await p.mouse.up();
  await expect.poll(() => place(p)).toMatch(/^Page 3 of/);
  expect(await came()).toBe(0);
  // The bar shows when the pointer rests by the page's number, and hides again when it is on an
  // arrow.
  await p.mouse.move(...(await middle('.capsule')), { steps: 4 });
  await expect(bar).not.toHaveClass(/away/);
  await p.waitForTimeout(1000);
  await expect(bar).not.toHaveClass(/away/);
  await p.mouse.move(...(await middle('.arrow.right')), { steps: 4 });
  await p.mouse.down();
  await p.mouse.up();
  await expect(bar).toHaveClass(/away/);
  // It also shows near the button in the corner. For a mouse, the arrow's area does not reach
  // there.
  await p.mouse.move(box.x + 34, box.y + 560 - 34, { steps: 4 });
  await expect(bar).not.toHaveClass(/away/);
});

test('the bar hides when the mouse leaves the book or rests, except on a button', async ({ page: p }) => {
  await hostPage(
    p,
    '<typeset-book src="/books/meditations.epub" start="2" style="height: 560px; width: 640px"></typeset-book>',
  );
  await ready(p);
  const f = p.frameLocator('typeset-book iframe'),
    bar = f.locator('.bar');
  const box = (await p.locator('typeset-book').boundingBox())!;
  const to = (x: number, y: number) => p.mouse.move(box.x + x, box.y + y, { steps: 5 });
  const gone = () => expect(bar).toHaveClass(/away/, { timeout: 5000 });
  const here = () => expect(bar).not.toHaveClass(/away/);
  await to(320, 250);
  await gone();
  // The mouse leaves the book from the foot, from the top and from a button.
  for (const [x, y, out] of [
    [320, 530, 700],
    [320, 20, -20],
    [606, 34, -20],
  ]) {
    await to(x, y);
    await here();
    await p.mouse.move(box.x + x, Math.max(0, box.y + out));
    await gone();
  }
  // The mouse rests at the top, and over the progress line at the foot.
  for (const y of [20, 530]) {
    await to(320, y);
    await here();
    await gone();
    await to(320, 250);
  }
  // With the mouse on a button the bar stays. After a click and a move away, it hides.
  await to(606, 34);
  await here();
  await p.waitForTimeout(3500);
  await here();
  await p.mouse.down();
  await p.mouse.up();
  await to(320, 250);
  await gone();
  // With the menu open the bar stays. `click` waits until the button takes clicks, which is a frame
  // after the bar shows.
  await to(606, 526);
  await here();
  await f.getByRole('button', { name: 'More' }).click();
  await expect(f.getByRole('menu')).toBeVisible();
  await to(320, 250);
  await p.waitForTimeout(3500);
  await here();
});

test('a book opened over the window never has arrows', async ({ page: p }) => {
  await hostPage(p, '<typeset-open src="/books/meditations.epub"><button id="go">Read</button></typeset-open>');
  // Records any arrow that is added to the frame, however briefly.
  await p.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('.arrow')) (window as any).__arrow = true;
    }).observe(document, { childList: true, subtree: true });
  });
  await p.locator('#go').click();
  const f = p.frameLocator('typeset-book iframe');
  await expect(f.getByRole('button', { name: 'Close' })).toBeVisible();
  await expect(f.locator('.pn').first()).toBeAttached();
  const fr = readerFrame(p);
  expect(await fr.evaluate(() => !!(window as any).__arrow)).toBe(false);
});
