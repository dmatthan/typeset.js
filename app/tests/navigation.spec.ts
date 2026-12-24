/** Tests navigation: the bar and the foot, the contents, bookmarks, the return to the previous
 *  place, find, the help and the keyboard. */
import {
  comeBack,
  cur,
  expect,
  fillWindow,
  laidOutWhole,
  openSample,
  place,
  runhead,
  settled,
  test,
  toChapterOne,
} from './fixtures';

test('a book opens at its title page, and later at the place where it was left', async ({ page: p }) => {
  await openSample(p);
  await expect(p.locator('.col')).not.toHaveCount(0);
  await expect(p.locator('.dialog')).toHaveCount(0);
  expect(await runhead(p)).toContain('Thursday');
  await toChapterOne(p);
  const k = await cur(p);
  await comeBack(p);
  await expect(p.locator('.dialog')).toHaveCount(0);
  expect(await cur(p)).toBe(k);
  expect(await runhead(p)).toMatch(/^I · /);
});

test('a chapter chosen in the contents is shown, and [ and ] change the chapter', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  await p.locator('.contents .row').nth(4).click();
  await expect(p.locator('.contents')).toHaveCount(0);
  await expect.poll(() => runhead(p)).toMatch(/^III · /);
  await settled(p);
  // The contents mark the chapter in view.
  await p.keyboard.press('m');
  await expect(p.locator('.contents .row[aria-current="true"]')).toContainText('III');
  await p.keyboard.press('Escape');
  // The page's number is counted over the whole book.
  await expect.poll(() => place(p)).toMatch(/^Page \d+ of \d+, III · /);
  await p.keyboard.press(']');
  await expect.poll(() => runhead(p)).toMatch(/^IV · /);
  await settled(p);
  await p.keyboard.press('[');
  await expect.poll(() => runhead(p)).toMatch(/^III · /);
  // Escape closes the contents.
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.locator('.contents')).toHaveCount(0);
});

test('the bar has Close, the title and a bookmark button, and the menu has the rest', async ({ page: p }) => {
  await openSample(p);
  await fillWindow(p);
  await toChapterOne(p);
  // After a page turn, the button that returns to the previous place is gone.
  await p.keyboard.press('ArrowRight');
  await expect(p.locator('.bar .return')).toHaveCount(0);
  await p.mouse.move(640, 10);
  const bar = p.locator('.bar');
  await expect(bar).not.toHaveClass(/away/);
  // At the top there are only two buttons, with the title in the middle of the window.
  await expect(bar.getByRole('button')).toHaveCount(2);
  // Close has the × icon.
  const close = bar.getByRole('button', { name: 'Close', exact: true });
  await expect(close).toBeVisible();
  expect(await close.locator('path').getAttribute('d')).toBe('M5 5l10 10M15 5 5 15');
  await expect(bar.getByRole('button', { name: 'Bookmark this page' })).toBeVisible();
  const mid = await p.locator('.runhead').evaluate(e => {
    const r = e.getBoundingClientRect();
    return r.left + r.width / 2 - innerWidth / 2;
  });
  expect(Math.abs(mid)).toBeLessThan(2);
  // At the foot there are the progress line and, at its end, the menu's button.
  await p.mouse.move(640, 790);
  const more = p.getByRole('button', { name: 'More' });
  await expect(more).toBeVisible();
  await more.click();
  const menu = p.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Contents',
    'Bookmarks',
    'Find in the book',
    'Type and appearance',
    'Keys and gestures',
  ]);
  // The first item has focus, and the arrow keys go through the items. Escape closes the menu and
  // returns the focus to its button.
  await expect(menu.getByRole('menuitem', { name: 'Contents' })).toBeFocused();
  await p.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Bookmarks' })).toBeFocused();
  await p.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  // Type and appearance opens above the menu's button.
  await more.click();
  await menu.getByRole('menuitem', { name: 'Type and appearance' }).click();
  const panel = p.getByRole('dialog', { name: 'Type and appearance' });
  await expect(panel).toBeVisible();
  await expect(menu).toHaveCount(0);
  const [pb, mb] = await Promise.all([panel.boundingBox(), more.boundingBox()]);
  expect(pb!.y + pb!.height).toBeLessThanOrEqual(mb!.y);
  expect(pb!.x + pb!.width).toBeGreaterThan(mb!.x);
  await p.keyboard.press('Escape');
  // Escape also closes the menu before its first item has focus.
  await p.mouse.move(640, 790);
  // The key is sent in the task after the click, the earliest that a real one could come. The focus
  // moves a frame later.
  await p.evaluate(async () => {
    (document.querySelector('.more button[aria-haspopup]') as HTMLElement).click();
    await new Promise(r => setTimeout(r, 0));
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await expect(menu).toHaveCount(0);
  // A click elsewhere closes the menu.
  await p.mouse.move(640, 790);
  await more.click();
  await expect(menu).toBeVisible();
  await p.mouse.click(400, 400);
  await expect(menu).toHaveCount(0);
});

test("B or the bar's button bookmarks the page, and the contents list the bookmarks", async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const bm = p.locator('.bar').getByRole('button', { name: 'Bookmark this page' });
  const ribbon = p.locator('.ribbon');
  await expect(ribbon).toHaveCount(0);
  await p.keyboard.press('b');
  await expect(ribbon).toHaveCount(1);
  await expect(bm).toHaveAttribute('aria-pressed', 'true');
  const first = await cur(p);
  // The ribbon shows while the bar is hidden. With the bar, which the open panel keeps on the
  // screen, the bookmark button shows the state instead.
  await p.mouse.move(640, 400);
  await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
  await expect(ribbon).not.toHaveClass(/hid/);
  await p.keyboard.press('s');
  await expect(p.locator('.bar')).not.toHaveClass(/away/);
  await expect(ribbon).toHaveClass(/hid/);
  await p.keyboard.press('Escape');
  // Another page has no bookmark. The bar's button adds one.
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    r.jump(r.cur + 20);
  });
  await settled(p);
  await expect(ribbon).toHaveCount(0);
  await p.mouse.move(640, 10);
  await expect(bm).toHaveAttribute('aria-pressed', 'false');
  await bm.click();
  await expect(ribbon).toHaveCount(1);
  // Both bookmarks are stored. The contents list them in the book's order, each with its page.
  expect(
    await p.evaluate(() => {
      const v = (window as any).__typeset;
      return v.kv.get('bm.' + v.reader.book.id, []).length;
    }),
  ).toBe(2);
  await p.keyboard.press('m');
  await p.getByRole('button', { name: 'Bookmarks' }).click();
  const items = p.locator('.bms .bmk');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText(String(first + 1));
  // The first words of the page are cut after a whole word.
  await expect(items.first().locator('.q')).toHaveText(/\w…$/);
  await items.first().locator('.go').click();
  await expect.poll(() => cur(p)).toBe(first);
  await expect(ribbon).toHaveCount(1);
  // B on a page with a bookmark removes it.
  await p.keyboard.press('b');
  await expect(ribbon).toHaveCount(0);
  await p.keyboard.press('m');
  await p.getByRole('button', { name: 'Bookmarks' }).click();
  await expect(items).toHaveCount(1);
  await items.first().getByRole('button', { name: 'Remove bookmark' }).click();
  await expect(items).toHaveCount(0);
  await expect(p.locator('.bms')).toContainText('No bookmarks');
  await p.keyboard.press('Escape');
});

test('the foot shows page numbers while reading, and the progress line with the bar', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  await p.mouse.move(640, 400);
  const bar = p.locator('.bar');
  await expect(bar).toHaveClass(/away/);
  const k = await cur(p);
  // While reading, there is only a number under each column.
  const nums = p.locator('.pn');
  await expect(nums).toHaveText([String(k + 1), String(k + 2)]);
  const geo = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      M = r.M;
    const cols = [
      ...document.querySelectorAll<HTMLElement>(`.col[data-col="${r.cur}"], .col[data-col="${r.cur + 1}"]`),
    ].map(c => c.getBoundingClientRect());
    const text = Math.max(
      ...[...document.querySelectorAll(`.col[data-col="${r.cur}"] .ln, .col[data-col="${r.cur + 1}"] .ln`)].map(
        l => l.getBoundingClientRect().bottom,
      ),
    );
    return {
      cols: cols.map(c => c.left + c.width / 2),
      nums: [...document.querySelectorAll('.pn')].map(n => {
        const b = n.getBoundingClientRect();
        return b.left + b.width / 2;
      }),
      text,
      H: innerHeight,
      colW: M.colW,
    };
  });
  geo.nums.forEach((x, i) => expect(Math.abs(x - geo.cols[i])).toBeLessThan(2));
  const line = p.getByRole('slider', { name: 'Place in the book' }),
    where = p.locator('.where');
  await expect(where).not.toBeVisible();
  expect(await line.evaluate(e => getComputedStyle(e).opacity)).toBe('0');
  // After a page turn there are still only the numbers.
  await p.keyboard.press('ArrowRight');
  await settled(p);
  await expect(nums).toHaveText([String(k + 2), String(k + 3)]);
  await expect(where).not.toBeVisible();
  // With the bar, the progress line is where the numbers were and "N of Total" is just below it.
  // Both are between the last line of the text and the bottom of the window.
  await p.mouse.move(640, 10);
  await expect(bar).not.toHaveClass(/away/);
  const N = await p.evaluate(() => (window as any).__typeset.reader.strip.N);
  await expect(where).toHaveText(`${k + 2}–${k + 3} of ${N}`);
  await expect(nums.first()).not.toBeVisible();
  await expect.poll(() => line.evaluate(e => getComputedStyle(e).opacity)).toBe('1');
  const [lb, wb] = [(await line.boundingBox())!, (await where.boundingBox())!];
  const track = lb.y + lb.height / 2;
  expect(track).toBeGreaterThan(geo.text);
  expect(wb.y).toBeGreaterThan(track);
  expect(wb.y + wb.height).toBeLessThanOrEqual(geo.H);
  // The pointer near the foot shows them too.
  await p.mouse.move(640, 400);
  await expect(bar).toHaveClass(/away/);
  await p.mouse.move(640, geo.H - 20);
  await expect(where).toBeVisible();
});

test('dragging the progress line shows the page and chapter, and release goes there', async ({ page: p }) => {
  await openSample(p);
  const line = p.getByRole('slider', { name: 'Place in the book' });
  const N = await p.evaluate(() => (window as any).__typeset.reader.strip.N);
  await p.mouse.move(640, 20);
  const box = (await line.boundingBox())!;
  const y = box.y + box.height / 2;
  await p.mouse.move(box.x + 2, y);
  await p.mouse.down();
  await p.mouse.move(box.x + 2 + box.width / 2, y, { steps: 5 });
  await expect(p.locator('.where')).toHaveText(new RegExp(`^\\d+–?\\d* of ${N} · \\w+`));
  expect(await cur(p)).toBe(0);
  await p.mouse.up();
  await expect.poll(() => cur(p)).toBeGreaterThan(N / 2 - 3);
  // A screen reader or a script sets the slider's value directly.
  await line.fill(String(Math.floor(N / 4)));
  await expect.poll(() => place(p)).toMatch(new RegExp(`^Page ${Math.floor(N / 4) + 1} of ${N}, `));
});

test('after a jump, the bar or ⌫ returns to the previous page until a page is turned', async ({ page: p }) => {
  await openSample(p);
  await p.evaluate(() => (window as any).__typeset.reader.jump(60));
  await settled(p);
  await toChapterOne(p);
  await expect.poll(() => cur(p)).toBeLessThan(18);
  const k = await cur(p);
  await p.mouse.move(640, 20);
  await expect(p.locator('.bar').getByRole('button', { name: 'Back to page 61' })).toBeVisible();
  await p.locator('.stage').focus();
  await p.keyboard.press('Backspace');
  await expect.poll(() => cur(p)).toBe(60);
  await expect(p.locator('.bar .return')).toHaveCount(0);
  // After a jump and a page turn, the button is gone and ⌫ does nothing.
  await toChapterOne(p);
  await expect.poll(() => cur(p)).toBe(k);
  await p.keyboard.press('ArrowRight');
  await expect.poll(() => cur(p)).toBe(k + 1);
  await expect(p.locator('.bar .return')).toHaveCount(0);
  await p.keyboard.press('Backspace');
  await p.waitForTimeout(300);
  expect(await cur(p)).toBe(k + 1);
});

test('in a narrow window without a touch screen the help still shows every key', async ({ page: p }) => {
  await openSample(p);
  await p.setViewportSize({ width: 493, height: 800 });
  await p.keyboard.press('?');
  await expect(p.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeVisible();
  const hidden = await p
    .locator('.dialog kbd')
    .evaluateAll(ks => ks.filter(k => !k.getBoundingClientRect().width).map(k => k.textContent));
  expect(hidden).toEqual([]);
});

test('only two columns show, and the bar comes and goes without moving them', async ({ page: p }) => {
  await p.setViewportSize({ width: 1600, height: 900 });
  await openSample(p);
  await toChapterOne(p);
  const g = await p.evaluate(() => {
    const M = (window as any).__typeset.reader.M;
    return { N: M.N, x0: M.x0, right: M.W - M.x0 - M.focusW, G: M.G };
  });
  expect(g.N).toBe(2);
  expect(Math.abs(g.x0 - g.right)).toBeLessThan(2); // equal margins on both sides
  // The curtains have the paper's colour and cover everything outside the two columns.
  const curtain = await p.locator('.curtain.l').boundingBox();
  // This is the curtain's inner edge. Its outer edge is a little outside the window.
  expect(curtain!.x + curtain!.width).toBeCloseTo(g.x0 - g.G / 2, 0);
  // The bar hides while the user reads and returns when the pointer is at the top. The text does
  // not move.
  await p.mouse.move(800, 500);
  await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
  const before = await p.locator('.col .ln').first().boundingBox();
  await p.mouse.move(800, 20);
  await expect(p.locator('.bar')).not.toHaveClass(/away/);
  const after = await p.locator('.col .ln').first().boundingBox();
  expect(after!.y).toBe(before!.y);
  expect(after!.x).toBe(before!.x);
});

test('the page after a bookmarked one has no ribbon, and B gives it its own bookmark', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const ribbon = p.locator('.ribbon');
  await p.keyboard.press('b');
  await expect(ribbon).toHaveCount(1);
  // Turns one column at a time until the page with the bookmark is out of view.
  const cols = await p.evaluate(() => (window as any).__typeset.reader.M.N);
  for (let i = 0; i < cols; i++) await p.keyboard.press('ArrowRight');
  await settled(p);
  await expect(ribbon).toHaveCount(0);
  await p.keyboard.press('b');
  await expect(ribbon).toHaveCount(1);
  expect(await p.evaluate(() => (window as any).__typeset.reader.bookmarks.list.length)).toBe(2);
});

test('a bookmark stays on the page it was made on, and the title page has none', async ({ page: p }) => {
  await openSample(p);
  const got = [],
    want = [];
  for (let k = 0; k < 8; k++) {
    await p.evaluate(k => (window as any).__typeset.reader.go(k), k);
    await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.cur)).toBe(k);
    await settled(p);
    const r = await p.evaluate(() => {
      const rd = (window as any).__typeset.reader;
      rd.bookmarks.toggle();
      const on = rd.bookmarks.list.map((b: any) => rd.strip.resolve({ key: b.key, off: b.off }));
      const shown = rd.bookmarks.inView().length;
      rd.bookmarks.toggle();
      return { on, shown, left: rd.bookmarks.list.length };
    });
    got.push({ page: k + 1, ...r });
    want.push(k === 0 ? { page: 1, on: [], shown: 0, left: 0 } : { page: k + 1, on: [k], shown: 1, left: 0 });
  }
  expect(got).toEqual(want);
  // On the title page the bar has no bookmark button.
  await p.evaluate(() => (window as any).__typeset.reader.go(0));
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.cur)).toBe(0);
  await p.mouse.move(640, 20);
  await expect(p.locator('.bar').getByRole('button', { name: 'Bookmark this page' })).toHaveCount(0);
});

test('Tab and Shift+Tab stay within the appearance panel and within a dialog', async ({ page: p }) => {
  await openSample(p);
  // Checks that Tab on the last control of a container focuses the first, and Shift+Tab on the
  // first focuses the last.
  const wraps = async (sel: string) => {
    const edge = (end: 'first' | 'last') =>
      p.evaluate(
        ([sel, end]) => {
          const f = [
            ...document
              .querySelector(sel)!
              .querySelectorAll<HTMLElement>(
                'button:not([disabled]), input:not([type=radio]), input[type=radio]:checked, [tabindex="0"]',
              ),
          ];
          (end === 'first' ? f[0] : f[f.length - 1]).focus();
          return f.length;
        },
        [sel, end] as const,
      );
    const at = () =>
      p.evaluate(sel => {
        const f = [
          ...document
            .querySelector(sel)!
            .querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([type=radio]), input[type=radio]:checked, [tabindex="0"]',
            ),
        ];
        return f.indexOf(document.activeElement as HTMLElement);
      }, sel);
    const n = await edge('last');
    await p.keyboard.press('Tab');
    expect(await at()).toBe(0);
    await edge('first');
    await p.keyboard.press('Shift+Tab');
    expect(await at()).toBe(n - 1);
  };
  await p.keyboard.press('s');
  await expect(p.locator('.panel')).toBeVisible();
  await wraps('.panel');
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');
  await p.keyboard.press('?');
  await expect(p.locator('.dialog')).toBeVisible();
  await wraps('.dialog');
});

test("the last page has Finis, the book's title and its number of words", async ({ page: p }) => {
  await openSample(p);
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    r.jump(r.strip.N - 1);
  });
  await settled(p);
  const end = p.locator('.leaf.colophon');
  await expect(end).toBeVisible();
  const words = await p.evaluate(() => (window as any).__typeset.reader.book.words as number);
  expect(await end.locator('p').allInnerTexts()).toEqual([
    'Finis',
    'The Man Who Was Thursday',
    `${words.toLocaleString('en-GB')} words`,
  ]);
});

for (const [chapters, end] of [
  ['', 'The end'],
  ['&ch=1', 'The end of this extract'],
])
  test(`with a link, the last page of ${chapters ? 'some of its chapters' : 'a whole book'} says "${end}"`, async ({
    page: p,
  }) => {
    await p.goto(`/embed.html#src=/sample.epub&end=https://example.org/${chapters}`);
    await laidOutWhole(p);
    await p.evaluate(() => {
      const r = (window as any).__typeset.reader;
      r.jump(r.strip.N - 1);
    });
    expect(await p.locator('.leaf.colophon p').allInnerTexts()).toEqual([
      end,
      'The Man Who Was Thursday',
      'Continue reading',
    ]);
  });

test('find counts and marks the matches, Enter goes on and Escape clears them', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('Control+f');
  const field = p.locator('.find input');
  await expect(field).toBeFocused();
  await field.fill('gregory');
  await expect(p.locator('.find .count')).toHaveText(/^1 of \d{2,}$/);
  // The list is grouped by chapter, with the match in bold.
  await expect(p.locator('.find .hit b').first()).toHaveText(/Gregory/);
  const k0 = await cur(p);
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
  await settled(p);
  await expect(p.locator('.find .count')).toHaveText(/^3 of/);
  await expect(p.locator('.ln mark.h6')).toHaveCount(1);
  expect(await cur(p)).toBeGreaterThan(k0);
  // A straight apostrophe finds the curly one, and case does not matter.
  await field.fill("syme's");
  await expect(p.locator('.find .hit b').first()).toHaveText('Syme’s');
  await p.keyboard.press('Escape');
  await expect(p.locator('.find')).toHaveCount(0);
  await expect(p.locator('.ln mark.h5, .ln mark.h6')).toHaveCount(0);
});
