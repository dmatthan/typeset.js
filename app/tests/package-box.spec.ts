/** The reader in its box on a page, in the window and over the screen: arrows, edges, menus,
 *  a phone; every view walked. */
import { hebrew } from './epub';
import { devices, type Page } from '@playwright/test';
import { expect, test } from './base';
import { layout, still } from './audit';
import { barUp, fullButton, hostPage, near, ready } from './page';

/** A page of this site (or of another, at `origin`, with the package from OTHER) with `body` on
 *  it and the package's element script; what its book says is collected in `heard`. */
// (the pages as they come: an embed's storage is what the test of it checks; base.ts)
test.use({ motion: null });

// a phone, as Playwright has one (its own engine aside)
const { defaultBrowserType: _, ...phone } = devices['iPhone 13'];

/** An item of the reader's menu (⋯ at the end of its foot), the controls brought up first.
 *  (A finger taps where a thing is drawn: Playwright's own tap scrolls the page first, by
 *  its own reckoning, which no finger does.) */
async function fromMenu(p: Page, name: string, touch = false) {
  const f = p.frameLocator('typeset-book iframe');
  await barUp(p, touch);
  const more = f.getByRole('button', { name: 'More' }),
    it = f.getByRole('menuitem', { name });
  const tap = async (l: typeof more) => {
    await expect(l).toBeVisible();
    const b = (await l.boundingBox())!;
    await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  };
  if (touch) {
    await tap(more);
    await tap(it);
  } else {
    await more.click();
    await it.click();
  }
}

test("a margin step narrows the text in a box with arrows (the home page's, 493 wide), through the panel as a reader moves it", async ({
  page: p,
}) => {
  await hostPage(p, `<typeset-book src="/books/meditations.epub" style="height: 650px; width: 493px"></typeset-book>`);
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  await expect(f.getByRole('button', { name: 'Next page' })).toBeVisible();
  const measure = () =>
    f
      .locator('.col .ln')
      .first()
      .evaluate(el => el.closest('.col')!.getBoundingClientRect().width);
  const w0 = await measure();
  await f.locator('.stage').click({ position: { x: 5, y: 120 } });
  await p.keyboard.press('s');
  await f.getByRole('button', { name: /^Style/ }).click();
  const margins = f.getByRole('slider', { name: /Margins/ });
  await margins.focus();
  // a press, a step: narrower at once
  await p.keyboard.press('ArrowRight');
  await expect.poll(measure).toBeLessThan(w0);
  // the slider's far end: about a fifth of the line
  await p.keyboard.press('End');
  await expect.poll(measure).toBeLessThan(w0 * 0.81);
});

test('a box narrower than a phone, on a page read with a mouse and keys: Help draws the keys, every one', async ({
  page: p,
}) => {
  await hostPage(p, `<typeset-book src="/books/meditations.epub" style="height: 650px; width: 493px"></typeset-book>`);
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  await f.locator('.stage').click({ position: { x: 5, y: 120 } });
  await p.keyboard.press('?');
  await expect(f.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeVisible();
  const hidden = await f
    .locator('.dialog kbd')
    .evaluateAll(ks => ks.filter(k => !k.getBoundingClientRect().width).map(k => k.textContent));
  expect(hidden).toEqual([]);
});

test("nothing of the pages either side shows past the curtains, a box with arrows (the home page's, 493 wide) or a wide one", async ({
  page: p,
}) => {
  for (const width of [493, 900]) {
    await hostPage(
      p,
      `<typeset-book src="/books/meditations.epub" style="height: 650px; width: ${width}px"></typeset-book>`,
    );
    await ready(p);
    // a page of running text, its neighbours text too
    await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.03 }));
    const fr = p.frames().find(f => f.url().includes('embed'))!;
    await p.mouse.move(0, 0);
    // (at rest: the bar the reader shows on opening put away on its timer, and faded)
    await expect(p.frameLocator('typeset-book iframe').locator('header.bar.away')).toHaveCount(1);
    await still(fr);
    const book = p.locator('typeset-book');
    const before = await book.screenshot();
    // the columns wholly beyond the curtains' inner edges, hidden: the screen must not change
    const hid = await fr.evaluate(() => {
      const [l, r] = [...document.querySelectorAll<HTMLElement>('.curtain')].map(c => c.getBoundingClientRect());
      const beside = [...document.querySelectorAll<HTMLElement>('.col')].filter(c => {
        const b = c.getBoundingClientRect();
        return b.width > 0 && (b.right <= l.right || b.left >= r.left);
      });
      for (const c of beside) c.style.visibility = 'hidden';
      return beside.length;
    });
    expect(hid, `width ${width}`).toBeGreaterThan(0);
    await still(fr);
    expect((await book.screenshot()).equals(before), `width ${width}: a neighbour shows through a curtain`).toBe(true);
  }
});

test("on an author's page, quiet arrows beside the page's number turn it; not in full screen, nor with less of the reader", async ({
  page: p,
}) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 560px; width: 640px"></typeset-book>');
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  const prev = f.getByRole('button', { name: 'Previous page' }),
    next = f.getByRole('button', { name: 'Next page' });
  const at = () => f.getByRole('slider', { name: 'Place in the book' }).getAttribute('aria-valuetext');
  await expect(next).toBeVisible();
  await expect(prev).toBeDisabled();
  // under the text, never beside it
  const foot = await f.locator('.reader').evaluate(el => {
    const s = getComputedStyle(el);
    return parseFloat(s.getPropertyValue('--y0')) + parseFloat(s.getPropertyValue('--colH'));
  });
  for (const b of [prev, next])
    expect(await b.locator('svg').evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(foot);
  // a page at a time, either way, as an arrow key turns it
  const first = await at();
  await next.click();
  await expect.poll(at).toMatch(/^Page 2 of/);
  await expect(prev).toBeEnabled();
  await prev.click();
  await expect.poll(at).toBe(first);
  // at the end, the way on is dim
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 1 }));
  await expect(next).toBeDisabled();
  await expect(prev).toBeEnabled();
  // filling the window (and the screen past it), the reader as it is meant to be: none
  await fullButton(p, 'Expand');
  await expect(next).toHaveCount(0);
  await fullButton(p, 'Close');
  await expect(next).toBeVisible();
  // a narrower box has them too, the text as wide as without them; not one with no room for
  // them between its corners, nor where the page turned them off
  const measure = () => f.locator('.reader').evaluate(el => getComputedStyle(el).getPropertyValue('--colW'));
  const wide = await measure();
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
      // (clear of the buttons in the corners, 12 px in and 44 wide)
      expect(l.left).toBeGreaterThanOrEqual(56);
      expect(w - r.right).toBeGreaterThanOrEqual(56);
      await next.click();
      await expect.poll(at).toMatch(/^Page 2 of/);
    }
  }
  expect(await measure()).toBe(wide);
  // a book that turns from right to left: the next page is the left arrow's
  await p.route('**/books/he.epub', r => r.fulfill({ body: hebrew(), contentType: 'application/epub+zip' }));
  await hostPage(p, '<typeset-book src="/books/he.epub" style="height: 560px; width: 640px"></typeset-book>');
  await ready(p);
  await expect(prev).toBeDisabled();
  const x = (b: typeof next) => b.evaluate(el => el.getBoundingClientRect().x);
  expect(await x(next)).toBeLessThan(await x(prev));
  await next.click();
  await expect.poll(at).toMatch(/^Page 2 of/);
  // nor where the page asked for less of the reader
  for (const ui of ['minimal', 'none']) {
    await hostPage(p, `<typeset-book src="/books/meditations.epub" ui="${ui}" style="height: 560px"></typeset-book>`);
    await ready(p);
    await expect(f.locator('.col .ln').first()).toBeVisible();
    await expect(f.getByRole('button', { name: 'Next page' })).toHaveCount(0);
  }
});

test("on an author's page, a finger finds the arrows too", async ({ browser }, info) => {
  const ctx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    hasTouch: true,
    viewport: { width: 390, height: 800 },
  });
  const p = await ctx.newPage();
  await hostPage(p, '<typeset-book src="/books/meditations.epub"></typeset-book>');
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  const at = () => f.getByRole('slider', { name: 'Place in the book' }).getAttribute('aria-valuetext');
  await f.getByRole('button', { name: 'Next page' }).tap();
  await expect.poll(at).toMatch(/^Page 2 of/);
  await f.getByRole('button', { name: 'Previous page' }).tap();
  await expect.poll(at).toMatch(/^Page 1 of/);
  await ctx.close();
});

for (const [w, hasTouch] of [
  [361, true],
  [493, false],
  [900, false],
  [1180, false],
] as const)
  test(`a box's margins (${w} wide), all the way in and out: the text follows every step, the arrows stay about the middle, clear of the pages' numbers`, async ({
    browser,
  }, info) => {
    const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, hasTouch });
    const p = await ctx.newPage();
    await hostPage(
      p,
      `<typeset-book src="/books/meditations.epub" style="height: 560px; width: ${w}px"></typeset-book>`,
    );
    await ready(p);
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
      // (the text is set again as the theme comes: read once it rests)
      let was = '';
      await expect.poll(async () => was === (was = JSON.stringify(await read())), { intervals: [150] }).toBe(true);
      const now = await read();
      const said = `${w} wide, margins ${margins}: ${JSON.stringify(now)}`;
      expect(now.text, said).toBeGreaterThan(wider);
      wider = now.text;
      expect(now.under, said).toBeGreaterThanOrEqual(0);
      // about the middle of the pages in view, clear of their numbers, and no longer for two
      expect(now.clear, said).toBeGreaterThan(16);
      expect(now.capsule, said).toBeLessThanOrEqual(300);
      expect(Math.abs(now.before - now.after), said).toBeLessThanOrEqual(1);
    }
    // pressed, an arrow answers with its ink alone
    const next = f.getByRole('button', { name: 'Next page' });
    await (hasTouch ? next.tap() : next.hover());
    await expect(next).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await ctx.close();
  });

for (const [size, use] of [
  ['desktop', { viewport: { width: 700, height: 700 } }],
  ['phone', phone],
] as const)
  test(`the foot is one row with the bar up (${size}): the arrows and the line in a capsule as tall as the buttons and level with them; put away, the arrows stay where they were`, async ({
    browser,
  }, info) => {
    const ctx = await browser.newContext({ ...use, baseURL: info.project.use.baseURL });
    const p = await ctx.newPage();
    const touch = size === 'phone';
    await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 560px"></typeset-book>');
    await ready(p);
    const f = p.frameLocator('typeset-book iframe');
    const fr = p.frames().find(x => x.url().includes('embed'))!;
    const at = () => f.getByRole('slider', { name: 'Place in the book' }).getAttribute('aria-valuetext');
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
    // a press between an arrow and the corner is the arrow's while the corner's button is away
    if (touch) {
      const box = (await p.locator('typeset-book').boundingBox())!;
      await p.touchscreen.tap(box.x + box.width - 30, box.y + rest[4].mid + 20);
      await expect.poll(at).toMatch(/^Page 2 of/);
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

test('with a mouse, pages turned by the arrows are turned alone: the bar comes for a pointer resting at the foot, not on an arrow or on its way to one', async ({
  page: p,
}) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 560px; width: 640px"></typeset-book>');
  await ready(p);
  const f = p.frameLocator('typeset-book iframe'),
    bar = f.locator('.bar');
  const at = () => f.getByRole('slider', { name: 'Place in the book' }).getAttribute('aria-valuetext');
  const box = (await p.locator('typeset-book').boundingBox())!;
  const middle = async (sel: string) => {
    const r = (await f.locator(sel).boundingBox())!;
    return [r.x + r.width / 2, r.y + r.height / 2] as const;
  };
  // (every time the bar comes, however briefly)
  const came = () => bar.evaluate(() => (window as any).came as number);
  await p.mouse.move(box.x + 320, box.y + 250);
  await expect(bar).toHaveClass(/away/, { timeout: 10_000 });
  await bar.evaluate(el => {
    (window as any).came = 0;
    new MutationObserver(() => {
      if (!el.classList.contains('away')) (window as any).came++;
    }).observe(el, { attributes: true, attributeFilter: ['class'] });
  });
  // across the foot to the arrow, and page after page
  await p.mouse.move(...(await middle('.arrow.right')), { steps: 12 });
  for (const n of [2, 3, 4]) {
    await p.mouse.down();
    await p.mouse.up();
    await expect.poll(at).toMatch(new RegExp(`^Page ${n} of`));
    await p.waitForTimeout(250);
  }
  await p.mouse.move(box.x + 320, box.y + 250, { steps: 12 });
  await p.mouse.move(...(await middle('.arrow.left')), { steps: 12 });
  await p.mouse.down();
  await p.mouse.up();
  await expect.poll(at).toMatch(/^Page 3 of/);
  expect(await came()).toBe(0);
  // resting by the page's number, it comes; on an arrow then, it goes, a page turned or not
  await p.mouse.move(...(await middle('.capsule')), { steps: 4 });
  await expect(bar).not.toHaveClass(/away/);
  await p.waitForTimeout(1000);
  await expect(bar).not.toHaveClass(/away/);
  await p.mouse.move(...(await middle('.arrow.right')), { steps: 4 });
  await p.mouse.down();
  await p.mouse.up();
  await expect(bar).toHaveClass(/away/);
  // by the corner's button, it comes: an arrow's room does not reach there for a mouse
  await p.mouse.move(box.x + 34, box.y + 560 - 34, { steps: 4 });
  await expect(bar).not.toHaveClass(/away/);
});

test('the bar goes once the mouse leaves the book or lies still in it, wherever it was; a button under it, or its menu open, keeps the bar', async ({
  page: p,
}) => {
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
  // out of the book, from the foot, the top and a button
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
  // still, at the top and over the line at the foot
  for (const y of [20, 530]) {
    await to(320, y);
    await here();
    await gone();
    await to(320, 250);
  }
  // still on a button, it stays; pressed and left, it goes
  await to(606, 34);
  await here();
  await p.waitForTimeout(3500);
  await here();
  await p.mouse.down();
  await p.mouse.up();
  await to(320, 250);
  await gone();
  // the menu open
  await to(606, 526);
  await here();
  await p.mouse.down();
  await p.mouse.up();
  await expect(f.getByRole('menu')).toBeVisible();
  await to(320, 250);
  await p.waitForTimeout(3500);
  await here();
});

test('a book opened over the window has no arrows, from its first page on', async ({ page: p }) => {
  await hostPage(p, '<typeset-open src="/books/meditations.epub"><button id="go">Read</button></typeset-open>');
  // (any arrow that ever comes into the frame, however briefly)
  await p.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('.arrow')) (window as any).__arrow = true;
    }).observe(document, { childList: true, subtree: true });
  });
  await p.locator('#go').click();
  const f = p.frameLocator('typeset-book iframe');
  await expect(f.getByRole('button', { name: 'Close' })).toBeVisible();
  await expect(f.locator('.pn').first()).toBeAttached();
  const fr = p.frames().find(x => x.url().includes('embed'))!;
  expect(await fr.evaluate(() => !!(window as any).__arrow)).toBe(false);
});

test("nothing of the next page shows at the window's edge, on a screen scaled by half again", async ({
  browser,
}, info) => {
  const ctx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    deviceScaleFactor: 1.5,
    viewport: { width: 820, height: 680 },
  });
  const p = await ctx.newPage();
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="height: 560px; width: 788px"></typeset-book>');
  await ready(p);
  const fr = p.frames().find(f => f.url().includes('embed'))!;
  await p.mouse.move(0, 0);
  await expect(p.frameLocator('typeset-book iframe').locator('header.bar.away')).toHaveCount(1);
  await still(fr);
  const book = p.locator('typeset-book');
  const before = await book.screenshot();
  await fr.evaluate(() => {
    const r = document.querySelector('.curtain.r')!.getBoundingClientRect();
    for (const c of document.querySelectorAll<HTMLElement>('.col'))
      if (c.getBoundingClientRect().left >= r.left) c.style.visibility = 'hidden';
  });
  await still(fr);
  expect((await book.screenshot()).equals(before)).toBe(true);
  await ctx.close();
});

test("the title page's title stands in the middle of its column, on one line where there is room", async ({
  page: p,
}) => {
  await p.route('**/books/he.epub', r => r.fulfill({ body: hebrew(), contentType: 'application/epub+zip' }));
  for (const src of ['meditations', 'he']) {
    await hostPage(p, `<typeset-book src="/books/${src}.epub" style="height: 560px; width: 493px"></typeset-book>`);
    await ready(p);
    const title = p.frameLocator('typeset-book iframe').locator('.tl-title');
    await expect(title).toBeVisible();
    const { off, lines } = await title.evaluate(el => {
      const words = document.createRange();
      words.selectNodeContents(el);
      const w = words.getBoundingClientRect(),
        col = el.closest('.leaf')!.getBoundingClientRect();
      return { off: Math.abs(w.left + w.right - col.left - col.right) / 2, lines: words.getClientRects().length };
    });
    expect(off, src).toBeLessThanOrEqual(0.5);
    expect(lines, src).toBe(1);
  }
});

test("in a box narrower than its menu (a sidebar), the selection's menu stays inside it", async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="width: 170px; height: 520px"></typeset-book>');
  await ready(p);
  const fr = p.frames().find(f => f.url().includes('embed.html'))!;
  const f = p.frameLocator('typeset-book iframe');
  await expect(f.locator('.col .ln').first()).toBeVisible();
  // a few words selected, as the system would: once it rests, its menu (selected again if
  // the text was set again under it, the reader's first moments on a slow machine)
  await expect(async () => {
    await fr.evaluate(() => {
      const ln = [...document.querySelectorAll<HTMLElement>('.col .ln[data-b]')].find(
        l => (l.textContent ?? '').split(/\s+/).length > 3,
      )!;
      const t = [...ln.childNodes].find(n => n.nodeType === 3 && /\S+\s+\S+/.test(n.textContent!)) as Text;
      const w = [...t.data.matchAll(/\S+/g)];
      getSelection()!.setBaseAndExtent(t, w[0].index!, t, w[1].index! + w[1][0].length);
    });
    await expect(f.locator('.chip-pop')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15000 });
  await still(fr);
  expect(await layout(fr, ['.chip-pop'], false)).toEqual([]);
});

// A book bigger than its box: one ladder (its box, the window, the screen), one control to go
// up (Expand, then Full screen) and one way out (× Close: back in its box, in one press, from
// any height); Escape a step down; the browser's Back too.
const place = (p: Page) =>
  p.evaluate(() => (window as any).heard.filter((h: any) => h[0] === 'place').map((h: any) => h[1].place));

const fills = async (p: Page) => {
  const b = (await p.locator('typeset-book iframe').boundingBox())!,
    vp = p.viewportSize()!;
  return [b.x, b.y, b.width, b.height].map(Math.round).join() === [0, 0, vp.width, vp.height].join();
};

test("a book in a box: Expand fills the window, Full screen the screen; × Close puts it back in its box in one press, from either; Escape a step down; the browser's Back too", async ({
  page: p,
}) => {
  await hostPage(
    p,
    '<p style="height: 300px; margin: 0">Before.</p><typeset-book src="/books/meditations.epub" style="height: 460px"></typeset-book><p style="height: 1400px">After.</p>',
  );
  await ready(p);
  const f = p.frameLocator('typeset-book iframe'),
    book = p.locator('typeset-book');
  await p.evaluate(() => scrollTo(0, 120));
  const was = (await book.boundingBox())!;
  // in its box: no way out (the page is there), one way up
  await barUp(p);
  await expect(f.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0);
  await expect(f.getByRole('button', { name: 'Full screen', exact: true })).toHaveCount(0);
  await fullButton(p, 'Expand');
  await expect.poll(() => fills(p)).toBe(true);
  expect(await p.evaluate(() => [scrollY, getComputedStyle(document.documentElement).overflow])).toEqual([
    120,
    'hidden',
  ]);
  expect(Math.round((await book.boundingBox())!.y)).toBe(Math.round(was.y));
  // the window: up once more, to the screen; × Close from there, the box again at once
  await fullButton(p, 'Full screen');
  await expect.poll(() => f.locator('html').evaluate(() => !!document.fullscreenElement)).toBe(true);
  await fullButton(p, 'Close');
  await expect.poll(() => f.locator('html').evaluate(() => !!document.fullscreenElement)).toBe(false);
  await expect.poll(() => fills(p)).toBe(false);
  expect(await p.evaluate(() => [scrollY, getComputedStyle(document.documentElement).overflow])).toEqual([
    120,
    'visible',
  ]);
  // Escape: from the window, a step down; the browser's Back, the same
  await fullButton(p, 'Expand');
  await expect.poll(() => fills(p)).toBe(true);
  await p.keyboard.press('Escape');
  await expect.poll(() => fills(p)).toBe(false);
  await fullButton(p, 'Expand');
  await expect.poll(() => fills(p)).toBe(true);
  await p.goBack();
  await expect.poll(() => fills(p)).toBe(false);
  expect(p.url()).toMatch(/\/t\/page\.html$/);
  await expect.poll(() => place(p)).toEqual(['window', 'box', 'window', 'box', 'window', 'box']);
});

/** What an iPhone's Safari would colour its bars from, at the window's top and foot, as WebKit
 *  finds it (LocalFrameView::fixedContainerEdges, which no test can see): the first fixed box
 *  4 px inside the edge that is across the window, over 10 px high but not the window's size
 *  (one that size keeps the colour first read), and drawn at a tenth of its ink or more. */
const bars = (p: Page) =>
  p.evaluate(() =>
    [4, innerHeight - 4].map(y => {
      const root = document.querySelector('typeset-book')?.shadowRoot;
      const at = [...(root?.querySelectorAll<HTMLElement>('*') ?? [])].reverse().find(e => {
        const s = getComputedStyle(e),
          r = e.getBoundingClientRect();
        return s.position === 'fixed' && +s.opacity >= 0.1 && r.top <= y && r.bottom > y;
      });
      if (!at) return null;
      const { width, height } = at.getBoundingClientRect();
      if (width < innerWidth || height <= 10 || height > innerHeight / 2) return `${width} by ${height}`;
      return getComputedStyle(at).backgroundColor;
    }),
  );

test.describe('a phone, whose frames have no full screen', () => {
  test.use(phone);
  test("Expand fills the window, edge to edge in the reader's paper; no Full screen past it; × Close gives the page back as it was", async ({
    page: p,
  }) => {
    // (as an iPhone: no full screen for a frame)
    await p.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }));
    await hostPage(
      p,
      '<meta name="theme-color" content="#ffffff"><style>html { background: #ffffff }</style><p style="height: 300px; margin: 0">Before.</p><typeset-book src="/books/meditations.epub" style="height: 460px"></typeset-book><p style="height: 1400px">After.</p>',
    );
    await ready(p);
    const f = p.frameLocator('typeset-book iframe');
    await p.evaluate(() => scrollTo(0, 120));
    await fullButton(p, 'Expand', true);
    await expect.poll(() => fills(p)).toBe(true);
    // the reader laid out for the whole window
    const vp = p.viewportSize()!;
    await expect.poll(() => f.locator('html').evaluate(() => innerHeight)).toBe(vp.height);
    // edge to edge in the reader's paper: the frame filling the window painted with it, the
    // strips Safari takes its bars' colour from, and the page's theme-color (other browsers'
    // bars), the page's own given back after
    // (the paper as the reader paints it around its own page, in its own theme-color: a
    // plain colour, where its token is written in oklch)
    const paper = (await f.locator('meta[name="theme-color"]').getAttribute('content'))!;
    const edges = () =>
      p.evaluate(() => [
        getComputedStyle(document.querySelector('typeset-book')!.shadowRoot!.querySelector('iframe')!).backgroundColor,
        document.querySelector('meta[name=theme-color]')!.getAttribute('content'),
      ]);
    await expect
      .poll(async () => {
        return [...(await edges()), ...(await bars(p))].map(c => near(c!, paper));
      })
      .toEqual([true, true, true, true]);
    // the most a phone has: no Full screen past it
    await barUp(p, true);
    await expect(f.getByRole('button', { name: 'Full screen', exact: true })).toHaveCount(0);
    await fullButton(p, 'Close', true);
    await expect.poll(() => fills(p)).toBe(false);
    expect(await p.evaluate(() => [getComputedStyle(document.documentElement).overflow, scrollY])).toEqual([
      'visible',
      120,
    ]);
    expect((await edges())[1]).toBe('#ffffff');
    expect(await bars(p)).toEqual([null, null]);
    expect(await p.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe(
      'rgb(255, 255, 255)',
    );
  });

  test("a book opened over the page shows in its paper from its first frame, the page's own background the paper while it is open (a theme changed too), given back after", async ({
    page: p,
  }) => {
    // (Safari takes its bars' colour from the page's background, or from a fixed element as
    // it is shown: so nothing of the book shows before its paper is known)
    await hostPage(
      p,
      '<style>html { background: #ffffff }</style><typeset-open src="/books/meditations.epub"><button id="go">Read</button></typeset-open><p style="height: 1400px">After.</p>',
    );
    let release!: () => void;
    const held = new Promise<void>(r => (release = r));
    await p.route('**/embed.html*', async r => {
      await held;
      await r.continue();
    });
    await p.locator('#go').click();
    const book = p.locator('typeset-book'),
      f = p.frameLocator('typeset-book iframe');
    await expect(book).toHaveCount(1);
    expect(await book.evaluate(b => getComputedStyle(b).visibility)).toBe('hidden');
    release();
    await ready(p);
    await expect.poll(() => book.evaluate(b => getComputedStyle(b).visibility)).toBe('visible');
    const root = () => p.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    const paper = async () => (await f.locator('meta[name="theme-color"]').getAttribute('content'))!;
    await expect.poll(async () => near(await root(), await paper())).toBe(true);
    // another theme while open: the page's background follows
    const was = await paper();
    // (and its bars: Safari looks at its edges again as a fixed element comes or goes)
    const strips = await book.evaluateHandle(b => [...b.shadowRoot!.querySelectorAll('.edge')]);
    expect(await strips.evaluate(s => s.length)).toBe(2);
    await book.evaluate(b => (b as any).setTheme('slate'));
    await expect.poll(paper).not.toBe(was);
    await expect
      .poll(async () => {
        const now = await paper();
        return [await root(), ...(await bars(p))].map(c => near(c!, now));
      })
      .toEqual([true, true, true]);
    expect(await strips.evaluate(s => s.some(e => e.isConnected))).toBe(false);
    // turned on its side and back: new strips each time, once the window has its size, of
    // another colour first (Safari had put the page's in the bar, and takes no strip of the
    // paper it had before), then of the paper
    const upright = p.viewportSize()!;
    for (const size of [{ width: upright.height, height: upright.width }, upright]) {
      const seen = await book.evaluateHandle(b => {
        const colours: string[] = [];
        new MutationObserver(all => {
          for (const e of all.flatMap(m => [...m.addedNodes]))
            if ((e as Element).matches?.('.edge.top')) colours.push(getComputedStyle(e as Element).backgroundColor);
        }).observe(b.shadowRoot!, { childList: true });
        return colours;
      });
      await p.setViewportSize(size);
      // (the last two: the theme's own paper may still be on its way)
      await expect
        .poll(() =>
          seen.evaluate(s => {
            const [off, on] = s.slice(-2).map(c => c.match(/[\d.]+/g)!.map(Number));
            return on && off.map((v, i) => Math.abs(v - on[i]));
          }),
        )
        .toEqual([0, 0, 1]);
      const now = await paper();
      expect((await bars(p)).map(c => near(c!, now))).toEqual([true, true]);
    }
    await barUp(p, true);
    await f.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(book).toHaveCount(0);
    expect(await root()).toBe('rgb(255, 255, 255)');
  });
});

// The reader's views in a page, held to the layout's rules (tests/audit.ts)
// (tests/views.spec.ts): on a desktop and a phone, on a page that asks for a way back.
for (const [size, use] of [
  ['desktop', { viewport: { width: 1280, height: 800 } }],
  ['phone', phone],
] as const)
  test.describe(`an embed (${size})`, () => {
    test.use(use);
    test(`holds its shape: reading, its bar, Aa, Help (${size})`, async ({ page: p }) => {
      const touch = size === 'phone';
      await hostPage(
        p,
        '<typeset-book src="/books/meditations.epub" back="/shelf" paper="page" style="height: 100vh"></typeset-book>',
      );
      await ready(p);
      const fr = p.frames().find(f => f.url().includes('embed.html'))!;
      const f = p.frameLocator('typeset-book iframe');
      // (a page of text: the title page it opens on offers no bookmark, and its corner is measured)
      await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.03 }));
      await expect(f.locator('.col .ln[data-b]').first()).toBeVisible();
      const found: string[] = [];
      const check = async (where: string, roots: string[]) => {
        await still(fr);
        for (const x of await layout(fr, roots, touch)) found.push(`${where}: ${x}`);
      };
      await expect(f.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
      await expect(f.getByRole('button', { name: 'Next page' })).toHaveCount(1);
      await check('reading', ['.bar', '.progress']);
      const box = (await p.locator('typeset-book').boundingBox())!;
      if (touch) await p.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      else await p.mouse.move(box.x + box.width / 2, box.y + 10);
      await expect(f.locator('.bar')).not.toHaveClass(/away/);
      await check('bar', ['.bar', '.progress', '.more', '.full']);
      // in a box with an edge of its own, each control in a corner as far from both of its
      // edges (within 2 px), and full screen at the foot's start, mirroring the menu
      const corners = await fr.evaluate(() => {
        const r = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
        const bm = r('.bar .side.right .ibtn'),
          more = r('.more .ibtn'),
          full = r('.full .ibtn');
        return {
          bm: [innerWidth - bm.right, bm.top],
          more: [innerWidth - more.right, innerHeight - more.bottom],
          full: [full.left, innerHeight - full.bottom],
        };
      });
      for (const [side, end] of Object.values(corners))
        expect(Math.abs(side - end), JSON.stringify(corners)).toBeLessThanOrEqual(2);
      expect(Math.abs(corners.full[0] - corners.more[0]), JSON.stringify(corners)).toBeLessThanOrEqual(1);
      expect(Math.abs(corners.full[1] - corners.more[1]), JSON.stringify(corners)).toBeLessThanOrEqual(1);
      expect(corners.bm[0]).toBeGreaterThanOrEqual(12);
      // (not in the menu as well)
      const more = f.getByRole('button', { name: 'More' });
      if (touch) await more.tap();
      else await more.click();
      await expect(f.getByRole('menu')).toBeVisible();
      await expect(f.getByRole('menuitem', { name: /full screen/ })).toHaveCount(0);
      await p.keyboard.press('Escape');
      await expect(f.getByRole('menu')).toHaveCount(0);
      // the menu at the foot, then what it opens
      if (touch) await more.tap();
      else await more.click();
      await expect(f.getByRole('menu')).toBeVisible();
      await check('menu', ['.menu']);
      await p.keyboard.press('Escape');
      await fromMenu(p, 'Type and appearance', touch);
      await expect(f.locator('.panel')).toBeVisible();
      await check('aa', ['.panel']);
      await p.keyboard.press('Escape');
      await p.keyboard.press('?');
      await expect(f.getByRole('dialog')).toBeVisible();
      await check('help', ['.dialog']);
      expect(found).toEqual([]);
    });
  });
