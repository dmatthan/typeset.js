/** Finding the way: the controls and the foot, the contents, bookmarks, the way back, find,
 *  Help, the keyboard. */
import { cur, expect, openSample, place, runhead, settled, test, toChapterOne } from './fixtures';

test('library, open: reading begins at once, and again where it was left', async ({ page: p }) => {
  await openSample(p);
  await expect(p.locator('.col')).not.toHaveCount(0);
  await expect(p.locator('.dialog')).toHaveCount(0);
  expect(await runhead(p)).toContain('Thursday');
  await toChapterOne(p);
  const k = await cur(p);
  await p.keyboard.press('q');
  await expect(p.locator('.shelf')).toBeVisible();
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => (window as any).__typeset.reader.reading);
  await expect(p.locator('.dialog')).toHaveCount(0);
  expect(await cur(p)).toBe(k);
  expect(await runhead(p)).toMatch(/^I · /);
});

test('a chapter chosen in the contents: they go away and the reader travels there; [ and ] step by chapter', async ({
  page: p,
}) => {
  await openSample(p);
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  await p.locator('.contents .row').nth(4).click();
  await expect(p.locator('.contents')).toHaveCount(0);
  await expect.poll(() => runhead(p)).toMatch(/^III · /);
  await settled(p);
  // the chapter the reader is in, marked when they open again
  await p.keyboard.press('m');
  await expect(p.locator('.contents .row[aria-current="true"]')).toContainText('III');
  await p.keyboard.press('Escape');
  // a page of the book, counted over the whole of it
  await expect.poll(() => place(p)).toMatch(/^Page \d+ of \d+, III · /);
  await p.keyboard.press(']');
  await expect.poll(() => runhead(p)).toMatch(/^IV · /);
  await settled(p);
  await p.keyboard.press('[');
  await expect.poll(() => runhead(p)).toMatch(/^III · /);
  // Esc, or a press beside them, puts the contents away
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.locator('.contents')).toHaveCount(0);
});

test('the controls: Back, the title in the middle, a bookmark; the rest in one menu at the foot, by key too', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  // (read on from where the contents took it: the way back there is gone)
  await p.keyboard.press('ArrowRight');
  await expect(p.locator('.bar .return')).toHaveCount(0);
  await p.mouse.move(640, 10);
  const bar = p.locator('.bar');
  await expect(bar).not.toHaveClass(/away/);
  // the top: the way back and the bookmark, nothing else; the title in the middle of the window
  await expect(bar.getByRole('button')).toHaveCount(2);
  // (the way out as everywhere a book is above where it came from: × Close, the same icon)
  const close = bar.getByRole('button', { name: 'Close', exact: true });
  await expect(close).toBeVisible();
  expect(await close.locator('path').getAttribute('d')).toBe('M6.5 6.5l11 11M17.5 6.5l-11 11');
  await expect(bar.getByRole('button', { name: 'Bookmark this page' })).toBeVisible();
  const mid = await p.locator('.runhead').evaluate(e => {
    const r = e.getBoundingClientRect();
    return r.left + r.width / 2 - innerWidth / 2;
  });
  expect(Math.abs(mid)).toBeLessThan(2);
  // the foot: the line, and the menu's button at its end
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
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Notes beside the text' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  // the keys: the first item has focus; arrows go through them, Escape closes it and back to the button
  await expect(menu.getByRole('menuitem', { name: 'Contents' })).toBeFocused();
  await p.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Bookmarks' })).toBeFocused();
  await p.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  // what it opens: type and appearance, rising from where the menu was
  await more.click();
  await menu.getByRole('menuitem', { name: 'Type and appearance' }).click();
  const panel = p.getByRole('dialog', { name: 'Type and appearance' });
  await expect(panel).toBeVisible();
  await expect(menu).toHaveCount(0);
  const [pb, mb] = await Promise.all([panel.boundingBox(), more.boundingBox()]);
  expect(pb!.y + pb!.height).toBeLessThanOrEqual(mb!.y);
  expect(pb!.x + pb!.width).toBeGreaterThan(mb!.x);
  await p.keyboard.press('Escape');
  // Escape put it away however soon it is pressed (before its first item has focus too)
  await p.mouse.move(640, 790);
  // (the next task after the press: a key cannot come sooner, and focus moves a frame later)
  await p.evaluate(async () => {
    (document.querySelector('.more button[aria-haspopup]') as HTMLElement).click();
    await new Promise(r => setTimeout(r, 0));
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await expect(menu).toHaveCount(0);
  // a press anywhere else puts the menu away
  await p.mouse.move(640, 790);
  await more.click();
  await expect(menu).toBeVisible();
  await p.mouse.click(400, 400);
  await expect(menu).toHaveCount(0);
});

test("bookmarks: B or the bar marks the page, a ribbon shows it, the contents list them; they go with one's notes, not to a writer", async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  const bm = p.locator('.bar').getByRole('button', { name: 'Bookmark this page' });
  const ribbon = p.locator('.ribbon');
  await expect(ribbon).toHaveCount(0);
  await p.keyboard.press('b');
  await expect(ribbon).toHaveCount(1);
  await expect(bm).toHaveAttribute('aria-pressed', 'true');
  const first = await cur(p);
  // the ribbon is for reading: with the bar up (Type and appearance holds it), its button says it
  await p.mouse.move(640, 400);
  await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
  await expect(ribbon).not.toHaveClass(/hid/);
  await p.keyboard.press('s');
  await expect(p.locator('.bar')).not.toHaveClass(/away/);
  await expect(ribbon).toHaveClass(/hid/);
  await p.keyboard.press('Escape');
  // another page: not marked; the bar's button marks it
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
  // kept, and listed in the contents, in the book's order, each with its page
  expect(
    await p.evaluate(() => {
      const v = (window as any).__typeset;
      return v.kv.get('bm.' + v.reader.book.id, []).length;
    }),
  ).toBe(2);
  await p.keyboard.press('m');
  await p.getByRole('tab', { name: 'Bookmarks' }).click();
  const items = p.locator('.bms .bmk');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText(String(first + 1));
  // (its opening to a whole word)
  await expect(items.first().locator('.q')).toHaveText(/\w…$/);
  await items.first().locator('.go').click();
  await expect.poll(() => cur(p)).toBe(first);
  await expect(ribbon).toHaveCount(1);
  // B on a marked page takes the mark away
  await p.keyboard.press('b');
  await expect(ribbon).toHaveCount(0);
  await p.keyboard.press('m');
  await p.getByRole('tab', { name: 'Bookmarks' }).click();
  await expect(items).toHaveCount(1);
  await items.first().getByRole('button', { name: 'Remove bookmark' }).click();
  await expect(items).toHaveCount(0);
  await expect(p.locator('.bms')).toContainText('No bookmarks');
  await p.keyboard.press('Escape');
  // with one's notes: out in the file, and back from it
  await p.keyboard.press('b');
  const file = await p.evaluate(() => JSON.stringify((window as any).__typeset.reader.myNotes()));
  expect(JSON.parse(file).notes.filter((n: any) => n.kind === 'bookmark')).toHaveLength(1);
  await p.keyboard.press('b');
  await expect(ribbon).toHaveCount(0);
  await p.evaluate(t => (window as any).__typeset.reader.receiveNotes([t]), file);
  await expect(ribbon).toHaveCount(1);
  // another reader's file: their bookmarks are theirs, never shown to the writer
  const theirs = JSON.parse(file);
  theirs.from = { id: 'someone-else', name: 'Ada' };
  await p.evaluate(t => (window as any).__typeset.reader.receiveNotes([t]), JSON.stringify(theirs));
  expect(await p.evaluate(() => (window as any).__typeset.reader.readersNotes.gathered().length)).toBe(0);
});

test('the page number alone while reading; with the bar, a hairline and N of Total, all in the margin below the text', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  await p.mouse.move(640, 400);
  const bar = p.locator('.bar');
  await expect(bar).toHaveClass(/away/);
  const k = await cur(p);
  // reading: each column's number under it, nothing else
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
  // a page turned: still only the numbers
  await p.keyboard.press('ArrowRight');
  await settled(p);
  await expect(nums).toHaveText([String(k + 2), String(k + 3)]);
  await expect(where).not.toBeVisible();
  // the bar: the hairline where the numbers were, "N of Total" just below it, both between
  // the text's last line and the window's foot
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
  // the pointer near the foot shows them too (where a mouse goes to drag the line)
  await p.mouse.move(640, 400);
  await expect(bar).toHaveClass(/away/);
  await p.mouse.move(640, geo.H - 20);
  await expect(where).toBeVisible();
});

test('a long way through the progress line: dragged, it names the page; let go, the reader goes there', async ({
  page: p,
}) => {
  await openSample(p);
  const line = p.getByRole('slider', { name: 'Place in the book' });
  const N = await p.evaluate(() => (window as any).__typeset.reader.strip.N);
  await line.fill(String(Math.floor(N / 2)));
  await expect.poll(() => cur(p)).toBeGreaterThan(N / 2 - 3);
  await expect.poll(() => place(p)).toMatch(new RegExp(`^Page ${Math.floor(N / 2) + 1} of ${N}, `));
});

test('after a trip the way back is offered, by the bar or ⌫, until one reads on', async ({ page: p }) => {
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
  // a trip, then a page read on: the way back goes, and ⌫ does nothing
  await toChapterOne(p);
  await expect.poll(() => cur(p)).toBe(k);
  await p.keyboard.press('ArrowRight');
  await expect.poll(() => cur(p)).toBe(k + 1);
  await expect(p.locator('.bar .return')).toHaveCount(0);
  await p.keyboard.press('Backspace');
  await p.waitForTimeout(300);
  expect(await cur(p)).toBe(k + 1);
});

test("Help with a keyboard draws every key, in a window made narrow too (a window's width is not a touch screen)", async ({
  page: p,
}) => {
  await openSample(p);
  await p.setViewportSize({ width: 600, height: 800 });
  await p.keyboard.press('?');
  await expect(p.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeVisible();
  const hidden = await p
    .locator('.dialog kbd')
    .evaluateAll(ks => ks.filter(k => !k.getBoundingClientRect().width).map(k => k.textContent));
  expect(hidden).toEqual([]);
});

test('only the spread shows; the bar hides and returns without moving the text', async ({ page: p }) => {
  await p.setViewportSize({ width: 1600, height: 900 });
  await openSample(p);
  await toChapterOne(p);
  const g = await p.evaluate(() => {
    const M = (window as any).__typeset.reader.M;
    return { N: M.N, x0: M.x0, right: M.W - M.x0 - M.focusW, G: M.G };
  });
  expect(g.N).toBe(2);
  expect(Math.abs(g.x0 - g.right)).toBeLessThan(2); // balanced margins
  // the paper at the sides covers everything outside the spread
  const curtain = await p.locator('.curtain.l').boundingBox();
  expect(curtain!.width).toBeCloseTo(g.x0 - g.G / 2, 0);
  // the bar steps aside while reading, comes back at the top, and never moves the text
  await p.mouse.move(800, 500);
  await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
  const before = await p.locator('.col .ln').first().boundingBox();
  await p.mouse.move(800, 20);
  await expect(p.locator('.bar')).not.toHaveClass(/away/);
  const after = await p.locator('.col .ln').first().boundingBox();
  expect(after!.y).toBe(before!.y);
  expect(after!.x).toBe(before!.x);
});

test('a page turned from a marked one shows no ribbon of its own, and B there marks it alone', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const ribbon = p.locator('.ribbon');
  await p.keyboard.press('b');
  await expect(ribbon).toHaveCount(1);
  // a turn as a reader makes it, a column at a time, until the marked page is out of view
  const cols = await p.evaluate(() => (window as any).__typeset.reader.M.N);
  for (let i = 0; i < cols; i++) await p.keyboard.press('ArrowRight');
  await settled(p);
  await expect(ribbon).toHaveCount(0);
  await p.keyboard.press('b');
  await expect(ribbon).toHaveCount(1);
  expect(await p.evaluate(() => (window as any).__typeset.reader.bookmarks.list.length)).toBe(2);
});

test('a bookmark is on the page it was made on (text or a picture) and goes when taken off; the title page offers none', async ({
  page: p,
}) => {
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
  // (no button for it, on the title page)
  await p.evaluate(() => (window as any).__typeset.reader.go(0));
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.cur)).toBe(0);
  await p.mouse.move(640, 20);
  await expect(p.locator('.bar').getByRole('button', { name: 'Bookmark this page' })).toHaveCount(0);
});

test('the keyboard stays in Aa and in a dialog: Tab past the last control comes to the first, Shift+Tab before the first to the last', async ({
  page: p,
}) => {
  await openSample(p);
  // (within a container: its controls as Tab reaches them, and where the focus is among them)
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

test("the book's last page: Finis, its title, its words counted, and nothing more", async ({ page: p }) => {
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

test('find in book: count, marks, Enter travels, the list, Esc clears', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('Control+f');
  const field = p.locator('.find input');
  await expect(field).toBeFocused();
  await field.fill('gregory');
  await expect(p.locator('.find .count')).toHaveText(/^1 of \d{2,}$/);
  // the list is grouped by chapter, the match in bold
  await expect(p.locator('.find .hit b').first()).toHaveText(/Gregory/);
  const k0 = await cur(p);
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
  await settled(p);
  await expect(p.locator('.find .count')).toHaveText(/^3 of/);
  await expect(p.locator('.ln mark.h6')).toHaveCount(1);
  expect(await cur(p)).toBeGreaterThan(k0);
  // folding: curly quotes and case
  await field.fill("syme's");
  await expect(p.locator('.find .count')).toHaveText(/of \d+/);
  await p.keyboard.press('Escape');
  await expect(p.locator('.find')).toHaveCount(0);
  await expect(p.locator('.ln mark.h5, .ln mark.h6')).toHaveCount(0);
});

test('nothing teaches: no hint comes, whatever the reader does (the interface speaks for itself)', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  // (hints, where there are any, are off under automation: on, as a reader has them)
  await p.evaluate(() => (window as any).__typeset.setHints?.(true));
  // turning by clicking beside the text, many times; a mark made; the book opened again
  const box = (await p.locator('.stage').boundingBox())!;
  for (let i = 0; i < 6; i++) {
    await p.mouse.click(box.x + box.width - 40, box.y + box.height / 2);
    await settled(p);
  }
  await p.keyboard.press('v');
  await p.keyboard.press('m');
  await p.keyboard.press('Escape');
  await expect(p.locator('.toast.show')).toHaveCount(0);
  expect(await p.evaluate(() => localStorage.getItem('typeset.hints'))).toBeNull();
});
