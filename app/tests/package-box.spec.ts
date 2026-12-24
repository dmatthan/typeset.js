/** Tests the reader in its box on a page, over the window and in full screen: its size, edges and
 *  menus, also on a phone. The foot has its own file, package-foot.spec.ts. */
import { hebrew } from './epub';
import type { Page } from '@playwright/test';
import { expect, phone, test } from './base';
import { layout, still } from './audit';
import { barUp, counted, fullButton, heardOf, hostPage, near, ready, readerFrame } from './page';

// No setting is stored before the page loads (base.ts).
test.use({ motion: null });

/** Chooses an item of the reader's menu (⋯ at the end of the foot), after showing the bar. With
 *  `touch` it taps the point where the item is drawn, because Playwright's own tap scrolls the page
 *  first, which a finger does not. */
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

test('a step of the margins slider narrows the text in a box 493 px wide', async ({ page: p }) => {
  // The box on the website's home page has this width.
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
  // One press of the arrow key is one step, and the text is narrower at once.
  await p.keyboard.press('ArrowRight');
  await expect.poll(measure).toBeLessThan(w0);
  // At the end of the slider the line is about a fifth shorter.
  await p.keyboard.press('End');
  await expect.poll(measure).toBeLessThan(w0 * 0.81);
});

for (const [width, scale] of [
  [493, 1],
  [900, 1],
  [788, 1.5],
])
  test.describe(`in a box ${width} px wide, at a display scale of ${scale}`, () => {
    test.use({ deviceScaleFactor: scale });
    test('the pages on either side of the ones in view are hidden', async ({ page: p }) => {
      await hostPage(
        p,
        `<typeset-book src="/books/meditations.epub" style="height: 650px; width: ${width}px"></typeset-book>`,
      );
      await ready(p);
      // a page in the middle of the text, so that there is text on both sides
      await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.03 }));
      const f = readerFrame(p);
      await p.mouse.move(0, 0);
      await expect(f.locator('header.bar.away')).toHaveCount(1);
      await still(f);
      const book = p.locator('typeset-book');
      const before = await book.screenshot();
      // with the columns outside the curtains removed, the picture must be the same
      const removed = await f.evaluate(() => {
        const [l, r] = [...document.querySelectorAll<HTMLElement>('.curtain')].map(c => c.getBoundingClientRect());
        const outside = [...document.querySelectorAll<HTMLElement>('.col')].filter(c => {
          const b = c.getBoundingClientRect();
          return b.width > 0 && (b.right <= l.right || b.left >= r.left);
        });
        for (const c of outside) c.style.visibility = 'hidden';
        return outside.length;
      });
      expect(removed).toBeGreaterThan(0);
      await still(f);
      expect((await book.screenshot()).equals(before)).toBe(true);
    });
  });

test("a book's text is 13 px in its box and 16 px when it fills the window", async ({ page: p }) => {
  const type = () =>
    p
      .frameLocator('typeset-book iframe')
      .locator('.col .ln.j')
      .first()
      .evaluate(l => parseFloat(getComputedStyle(l).fontSize));
  for (const columns of [2, 1]) {
    await hostPage(p, `<typeset-book src="/books/meditations.epub" start="2" columns="${columns}"></typeset-book>`);
    await ready(p);
    expect(await type(), `${columns} columns`).toBe(13);
  }
  await fullButton(p, 'Expand');
  await expect.poll(type).toBe(16);
  await fullButton(p, 'Close');
  await expect.poll(type).toBe(13);
});

test("by default a box has the size of one to three pages; the page's CSS can change it", async ({ page: p }) => {
  const size = async (w: number, h: number, attrs = '', css = '') => {
    await p.setViewportSize({ width: w, height: h });
    await hostPage(
      p,
      `<style>body { margin: 0 } ${css}</style><typeset-book src="/books/meditations.epub" ${attrs}></typeset-book>`,
    );
    await counted(p);
    const r = (await p.locator('typeset-book').boundingBox())!;
    const pages = await p.frameLocator('typeset-book iframe').locator('.pn').count();
    return { x: r.x, width: r.width, height: r.height, pages };
  };
  expect(await size(1280, 900, 'start="2"')).toEqual({ x: 390, width: 500, height: 650, pages: 1 });
  expect(await size(1280, 900, 'start="2" columns="2"')).toEqual({ x: 140, width: 1000, height: 650, pages: 2 });
  expect(await size(1700, 900, 'start="2" columns="3"')).toEqual({ x: 100, width: 1500, height: 650, pages: 3 });
  // A laptop's low window, a phone, and a phone held sideways.
  expect(await size(1280, 720)).toMatchObject({ width: 500, height: 612 });
  expect(await size(390, 844)).toMatchObject({ x: 0, width: 390, height: 650 });
  expect(await size(844, 390)).toMatchObject({ width: 500, height: 420 });
  // The page's CSS makes the box smaller and larger.
  expect(await size(1280, 900, '', 'typeset-book { width: 320px; height: 380px; margin: 0 }')).toMatchObject({
    x: 0,
    width: 320,
    height: 380,
  });
  expect(await size(1280, 900, 'start="2"', 'typeset-book { width: 100%; height: 80vh }')).toMatchObject({
    width: 1280,
    height: 720,
    pages: 2,
  });
});

test('the title on the title page is centred in its column, on one line if it fits', async ({ page: p }) => {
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

test("in a box narrower than the selection's menu, the menu stays inside the box", async ({ page: p }) => {
  await hostPage(p, '<typeset-book src="/books/meditations.epub" style="width: 170px; height: 520px"></typeset-book>');
  await ready(p);
  const fr = readerFrame(p);
  const f = p.frameLocator('typeset-book iframe');
  await expect(f.locator('.col .ln').first()).toBeVisible();
  // Selects two words, as the system would. The menu shows once the selection rests. On a slow
  // machine the text may be laid out again in the first moments, which removes the selection, so
  // the test then selects again.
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

// A book on a page has three sizes: its box, the window and the screen. One button makes it larger
// (Expand, then Full screen). Close returns it to its box from either. Escape and the browser's
// Back go one step down.
const place = (p: Page) =>
  p.evaluate(() => (window as any).heard.filter((h: any) => h[0] === 'place').map((h: any) => h[1].place));

const fills = async (p: Page) => {
  const b = (await p.locator('typeset-book iframe').boundingBox())!,
    vp = p.viewportSize()!;
  return [b.x, b.y, b.width, b.height].map(Math.round).join() === [0, 0, vp.width, vp.height].join();
};

test('Expand, Full screen, Close, Escape and Back move a book between its sizes', async ({ page: p }) => {
  await hostPage(
    p,
    '<p style="height: 300px; margin: 0">Before.</p><typeset-book src="/books/meditations.epub" style="height: 460px"></typeset-book><p style="height: 1400px">After.</p>',
  );
  await ready(p);
  const f = p.frameLocator('typeset-book iframe'),
    book = p.locator('typeset-book');
  await p.evaluate(() => scrollTo(0, 120));
  const was = (await book.boundingBox())!;
  // In its box a book has no Close, and Expand is the only button for a larger size.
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
  // Full screen goes from the window to the screen, and Close from there to the box at once.
  await fullButton(p, 'Full screen');
  await expect.poll(() => f.locator('html').evaluate(() => !!document.fullscreenElement)).toBe(true);
  await fullButton(p, 'Close');
  await expect.poll(() => f.locator('html').evaluate(() => !!document.fullscreenElement)).toBe(false);
  await expect.poll(() => fills(p)).toBe(false);
  expect(await p.evaluate(() => [scrollY, getComputedStyle(document.documentElement).overflow])).toEqual([
    120,
    'visible',
  ]);
  // Escape goes from the window to the box, and so does the browser's Back.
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

for (const [what, style] of [
  ['moved by a transform', 'transform: translateX(20px)'],
  ['under a filter, faint and cut off', 'filter: grayscale(1); opacity: 0.9; overflow: hidden'],
  ['contained, under a neighbour', 'contain: strict; height: 600px; position: relative; z-index: 0'],
])
  test(`Expand fills the window without reloading the book, from a part of the page ${what}`, async ({ page: p }) => {
    await hostPage(
      p,
      `<div style="position: fixed; top: 0; left: 0; width: 80px; height: 80px; z-index: 2147483647; background: red">Chat</div>
       <div style="width: 600px; margin: 100px; ${style}"><typeset-book src="/books/meditations.epub" style="height: 460px"></typeset-book></div>`,
    );
    await ready(p);
    const box = () => p.locator('typeset-book iframe').boundingBox();
    const was = await box();
    await fullButton(p, 'Expand');
    const window = p.viewportSize()!;
    await expect.poll(box).toEqual({ x: 0, y: 0, ...window });
    // The book covers a neighbour with the largest possible z-index.
    expect(await p.evaluate(() => document.elementFromPoint(40, 40)!.localName)).toBe('typeset-book');
    await p.keyboard.press('Escape');
    await expect.poll(box).toEqual(was);
    expect(await heardOf(p, 'ready')).toHaveLength(1);
  });

/** The colours from which Safari on an iPhone would colour its bars, at the window's top and
 *  bottom. The rule is WebKit's (LocalFrameView::fixedContainerEdges, which no test can read). It
 *  takes the first fixed box 4 px inside the edge that is as wide as the window, more than 10 px
 *  high, and drawn with an opacity of at least 0.1. For a box of the window's own size, Safari
 *  keeps the colour that it read first. */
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

test.describe('a phone, where a frame has no full screen', () => {
  test.use(phone);
  test("Expand fills the window with the reader's paper, and Close restores the page", async ({ page: p }) => {
    // As on an iPhone, a frame has no full screen.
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
    // The reader is laid out for the whole window.
    const vp = p.viewportSize()!;
    await expect.poll(() => f.locator('html').evaluate(() => innerHeight)).toBe(vp.height);
    // The reader's paper reaches the window's edges. It is the background of the frame, the colour
    // of the strips from which Safari takes the colour of its bars, and the page's theme-color,
    // which other browsers use for theirs. It is read from the theme-color of the reader's own
    // page, where it is a plain colour, because its token is written in oklch.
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
    // The window is the largest size on a phone, so there is no Full screen.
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

  test('a book over the page gives the page its paper as background, until it is closed', async ({ page: p }) => {
    // Safari takes the colour of its bars from the page's background, or from a fixed element as
    // soon as it shows. The book is therefore hidden until its paper is known.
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
    // When the theme changes while the book is open, the page's background changes with it.
    const was = await paper();
    // The strips for the bars are replaced, because Safari reads the edges again only when a fixed
    // element is added or removed.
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
    // Each time the phone is turned, there are new strips once the window has its new size. They
    // first have another colour and then the paper's. Safari has put the page's colour in its bars
    // by then, and it ignores a strip that has the same paper as the last one.
    const upright = p.viewportSize()!;
    for (const size of [{ width: upright.height, height: upright.width }, upright]) {
      const seen = await book.evaluateHandle(b => {
        const colours: string[] = [];
        new MutationObserver(all => {
          for (const e of all.flatMap(m => [...m.addedNodes]))
            if ((e as Element).matches?.('.edge.top')) colours.push(getComputedStyle(e as Element).backgroundColor);
        }).observe(b.shadowRoot!, { childList: true, subtree: true });
        return colours;
      });
      await p.setViewportSize(size);
      // Only the last two are compared, because the theme's own paper may arrive later.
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

// Checks the reader's views in a page against the layout rules in audit.ts, on a desktop and on a
// phone. views.spec.ts does this for the reader alone. This page has a `back` address.
for (const [size, use] of [
  ['desktop', { viewport: { width: 1280, height: 800 } }],
  ['phone', phone],
] as const)
  test.describe(`an embed (${size})`, () => {
    test.use(use);
    test(`the bar, the menu, the appearance panel and the help fit in the box (${size})`, async ({ page: p }) => {
      const touch = size === 'phone';
      await hostPage(
        p,
        '<typeset-book src="/books/meditations.epub" back="/shelf" paper="page" style="height: 100vh"></typeset-book>',
      );
      await ready(p);
      const fr = readerFrame(p);
      const f = p.frameLocator('typeset-book iframe');
      // Goes to a page of text, because the title page has no bookmark button, and the button's
      // corner is measured below.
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
      // The button in each corner is as far from one of its edges as from the other, within 2 px.
      // Expand, at the start of the foot, mirrors the menu's button at its end.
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
      // The menu has no item for full screen.
      const more = f.getByRole('button', { name: 'More' });
      if (touch) await more.tap();
      else await more.click();
      await expect(f.getByRole('menu')).toBeVisible();
      await expect(f.getByRole('menuitem', { name: /full screen/ })).toHaveCount(0);
      await p.keyboard.press('Escape');
      await expect(f.getByRole('menu')).toHaveCount(0);
      // Checks the menu, and then the panel and the dialog.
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
