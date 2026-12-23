/** The reader in its box on a page, in the window and over the screen: its size, edges and
 *  menus, a phone; every view walked. (Its foot: package-foot.spec.ts.) */
import { hebrew } from './epub';
import { devices, type Page } from '@playwright/test';
import { expect, test } from './base';
import { layout, still } from './audit';
import { barUp, fullButton, heardOf, hostPage, near, ready } from './page';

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

test("in its box a book is set at its theme's own size, one page or two; over the window on a computer, larger; and back", async ({
  page: p,
}) => {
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

test("a book is a page's shape by itself, two pages' with two columns, smaller where there is less room; the page's own size wins", async ({
  page: p,
}) => {
  const size = async (w: number, h: number, attrs = '', css = '') => {
    await p.setViewportSize({ width: w, height: h });
    await hostPage(
      p,
      `<style>body { margin: 0 } ${css}</style><typeset-book src="/books/meditations.epub" ${attrs}></typeset-book>`,
    );
    await ready(p);
    const r = (await p.locator('typeset-book').boundingBox())!;
    const pages = await p.frameLocator('typeset-book iframe').locator('.pn').count();
    return { x: r.x, width: r.width, height: r.height, pages };
  };
  expect(await size(1280, 900, 'start="2"')).toEqual({ x: 390, width: 500, height: 650, pages: 1 });
  expect(await size(1280, 900, 'start="2" columns="2"')).toEqual({ x: 140, width: 1000, height: 650, pages: 2 });
  // a laptop's low window, a phone, a phone on its side
  expect(await size(1280, 720)).toMatchObject({ width: 500, height: 612 });
  expect(await size(390, 844)).toMatchObject({ x: 0, width: 390, height: 650 });
  expect(await size(844, 390)).toMatchObject({ width: 500, height: 420 });
  // the page's own, smaller and larger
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

for (const [what, style] of [
  ['moved by a transform', 'transform: translateX(20px)'],
  ['under a filter, faint and cut off', 'filter: grayscale(1); opacity: 0.9; overflow: hidden'],
  ['contained, under a neighbour', 'contain: strict; height: 600px; position: relative; z-index: 0'],
])
  test(`a book in a part of the page ${what}: Expand fills the window all the same, over everything, the book not opened again`, async ({
    page: p,
  }) => {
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
    // (over a neighbour as high as any can be)
    expect(await p.evaluate(() => document.elementFromPoint(40, 40)!.localName)).toBe('typeset-book');
    await p.keyboard.press('Escape');
    await expect.poll(box).toEqual(was);
    expect(await heardOf(p, 'ready')).toHaveLength(1);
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
        }).observe(b.shadowRoot!, { childList: true, subtree: true });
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
