import type { Page } from '@playwright/test';
import { comeBack, cur, expect, laidOutWhole, openSample, settled, test } from './fixtures';

// A highlight may cover several paragraphs. It is still one highlight with one note and one colour,
// and it is changed, removed and exported as one.

const mine = (p: Page) =>
  p.evaluate(() =>
    (window as any).__typeset.reader.ownNotes.list.map((a: any) => ({
      id: a.id,
      keys: a.ranges.map((r: any) => r.key),
      color: a.color,
      note: a.note,
    })),
  );

test('a drag across two paragraphs makes one highlight', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('m');
  await p.locator('.contents .row', { hasText: /^Chapter I ·/ }).click();
  await expect(p.locator('.contents')).toHaveCount(0);
  await settled(p);
  // Finds the first column in which one paragraph ends and the next begins.
  let k = await cur(p),
    i = -1;
  const lines = () => p.locator(`.col[data-col="${k}"] .ln[data-b]`);
  for (let tries = 0; tries < 12 && i < 1; tries++, k++) {
    await p.evaluate(k => (window as any).__typeset.reader.jump(k), k);
    await settled(p);
    const bs = await lines().evaluateAll(ls => ls.map(l => (l as HTMLElement).dataset.b));
    i = bs.findIndex((b, i) => i > 0 && b !== bs[i - 1]);
    if (i > 0) break;
  }
  expect(i).toBeGreaterThan(0);
  const [a, z] = [
    (await lines()
      .nth(i - 1)
      .boundingBox())!,
    (await lines().nth(i).boundingBox())!,
  ];
  // The drag begins inside the first word, because a paragraph's last line may have only one word
  // although its box is as wide as the column.
  await p.mouse.move(a.x + 6, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(z.x + z.width * 0.5, z.y + z.height / 2, { steps: 10 });
  await p.mouse.up();
  await expect(p.locator('.chip-pop')).toBeVisible();
  await p.keyboard.press('2');
  // There is one highlight, over both paragraphs.
  const [one] = await mine(p);
  expect(await mine(p)).toHaveLength(1);
  expect(new Set(one.keys).size).toBe(2);
  const marks = p.locator(`.col mark[data-a="${one.id}"]`);
  const inBlocks = await marks.evaluateAll(
    ms => new Set(ms.map(m => m.closest<HTMLElement>('[data-b]')!.dataset.b)).size,
  );
  expect(inBlocks).toBe(2);
  // Adds a note from the menu on its first part.
  await marks.first().click();
  await p.keyboard.press('n');
  await p.keyboard.type('Two paragraphs, one thought.');
  await p.keyboard.press('Control+Enter');
  // The colour chosen on its last part applies to all of it.
  await marks.last().click();
  await expect(p.locator('.chip-pop')).toBeVisible();
  await p.keyboard.press('3');
  await expect(marks.first()).toHaveClass(/\bh3\b/);
  expect(await marks.evaluateAll(ms => ms.every(m => m.classList.contains('h3')))).toBe(true);
  expect(await mine(p)).toEqual([{ ...one, color: 3, note: 'Two paragraphs, one thought.' }]);
  // Remove, chosen on its last part, removes all of it and its note.
  await marks.last().click();
  await p.keyboard.press('x');
  await expect(p.locator('.col mark.hl')).toHaveCount(0);
  await expect(p.locator('.col .nd')).toHaveCount(0);
  expect(await mine(p)).toEqual([]);
});

test('a highlight made over two others joins them and keeps their notes', async ({ page: p }) => {
  await openSample(p);
  const got = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      bs = r.book.sections[3].blocks;
    const i = bs.findIndex((b: any, i: number) => [0, 1, 2].every(j => bs[i + j]?.t.length > 60));
    const [b1, b2, b3] = [bs[i], bs[i + 1], bs[i + 2]];
    const first = r.ownNotes.add([{ key: b1.key, s: 0, e: 20 }], 1, 'In the first.');
    const third = r.ownNotes.add([{ key: b3.key, s: 10, e: 30 }], 4, 'In the third.');
    const all = r.ownNotes.add(
      [
        { key: b1.key, s: 5, e: b1.t.length },
        { key: b2.key, s: 0, e: b2.t.length },
        { key: b3.key, s: 0, e: 20 },
      ],
      2,
    );
    return {
      first: first.id,
      list: r.ownNotes.list.map((a: any) => ({
        id: a.id,
        ranges: a.ranges.map((x: any) => [x.key, x.s, x.e]),
        color: a.color,
        note: a.note,
      })),
      want: [
        [b1.key, 0, b1.t.length],
        [b2.key, 0, b2.t.length],
        [b3.key, 0, 30],
      ],
      all: all.id,
      thirdEnd: third.ranges[0].e,
    };
  });
  // One highlight is left. It has the first one's id, the new colour and both notes. It begins
  // where the first one began and ends where the last one ended, because the new one reached
  // neither.
  expect(got.list).toHaveLength(1);
  const [a] = got.list;
  expect([a.id, a.color, a.note]).toEqual([got.first, 2, 'In the first.\n\nIn the third.']);
  expect(a.ranges.map((r: any) => r[0])).toEqual(got.want.map((w: any) => w[0]));
  expect(a.ranges[0].slice(1)).toEqual([0, expect.any(Number)]);
  expect(a.ranges[2]).toEqual([got.want[2][0], 0, got.thirdEnd]);
});

test('in a later draft, a highlight keeps the paragraphs that are still found', async ({ page: p }) => {
  await openSample(p);
  const made = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      bs = r.book.sections[3].blocks;
    const i = bs.findIndex((b: any, i: number) => b.t.length > 80 && bs[i + 1]?.t.length > 80);
    const a = r.ownNotes.add(
      [
        { key: bs[i].key, s: 0, e: 40 },
        { key: bs[i + 1].key, s: 0, e: 40 },
      ],
      2,
      'Across two.',
    );
    return { id: r.book.id, first: a.ranges[0] };
  });
  /** Replaces the words of the paragraphs in `gone` in the stored highlight by words that are
   *  nowhere in the book, opens the book again and returns its highlights. */
  const reopen = async (gone: number[]) => {
    await p.evaluate(
      ({ id, gone }) => {
        const t = (window as any).__typeset;
        const list = t.kv.get('ann.' + id, []);
        for (const k of gone)
          Object.assign(list[0].ranges[k], {
            key: 'nowhere' + k,
            quote: 'words that were never in this book at all',
            prefix: 'nothing ',
            suffix: ' nowhere',
          });
        t.kv.set('ann.' + id, list);
      },
      { id: made.id, gone },
    );
    await comeBack(p);
    return p.evaluate(() =>
      (window as any).__typeset.reader.ownNotes.list.map((a: any) => ({
        lost: !!a.lost,
        note: a.note,
        ranges: a.ranges.map((x: any) => [x.key, x.s, x.e]),
      })),
    );
  };
  expect(await reopen([1])).toEqual([
    { lost: false, note: 'Across two.', ranges: [[made.first.key, made.first.s, made.first.e]] },
  ]);
  const [all] = await reopen([0]);
  expect(all.lost).toBe(true);
  expect(all.note).toBe('Across two.');
});

test('a highlight of one word is found in its own paragraph after the keys change', async ({ page: p }) => {
  await openSample(p);
  const { id, own, other } = await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    const said = r.book.sections[3].blocks.filter((b: any) => b.t.startsWith('“') && b.t.length > 80);
    const word = (b: any) => b.t.slice(1).match(/^\w+/)?.[0];
    const own = said.find((b: any) => word(b) && said.some((x: any) => x !== b && word(x) === word(b)));
    const other = said.find((b: any) => b !== own && word(b) === word(own));
    r.ownNotes.add([{ key: own.key, s: 1, e: 1 + word(own).length }], 1, '');
    return { id: r.book.id, own: own.key, other: other.key };
  });
  // In a later version of a book, a paragraph's key may belong to another paragraph.
  await p.evaluate(
    ({ id, other }) => {
      const { kv } = (window as any).__typeset;
      const list = kv.get('ann.' + id, []);
      list[0].ranges[0].key = other;
      kv.set('ann.' + id, list);
    },
    { id, other },
  );
  await comeBack(p);
  expect(await p.evaluate(() => (window as any).__typeset.reader.ownNotes.list[0].ranges[0].key)).toBe(own);
});

test("passages of the book and the user's notes have the theme's typeface in the interface", async ({ page: p }) => {
  await openSample(p);
  await p.evaluate(() => {
    const { reader: r, settings } = (window as any).__typeset;
    const b = r.book.sections[6].blocks.filter((x: any) => x.t.length > 120)[5];
    r.ownNotes.add([{ key: b.key, s: 0, e: 40 }], 1, 'A note.');
    settings.theme = 'warm';
    return r.settingsChanged();
  });
  const face = (css: string) => p.locator(css).evaluate(el => getComputedStyle(el).fontFamily.split(',')[0]);
  const theme = await face('.col .ln >> nth=0');
  expect(theme).not.toContain('Literata');
  await p.keyboard.press('m');
  await p.getByRole('button', { name: 'Highlights' }).click();
  for (const css of ['.item .quote', '.item .note']) expect(await face(`.contents ${css}`), css).toBe(theme);
  await p.locator('.contents .item').getByRole('button', { name: 'Edit' }).click();
  for (const css of ['.q', 'textarea']) expect(await face(`.dialog ${css}`), css).toBe(theme);
});

test('the list of highlights leads to the right page after a change of text size', async ({ page: p }) => {
  await openSample(p);
  await p.evaluate(() => {
    const v = (window as any).__typeset,
      r = v.reader;
    const b = r.book.sections[6].blocks.filter((x: any) => x.t.length > 120)[5];
    r.ownNotes.add([{ key: b.key, s: 0, e: 40 }], 1, '');
  });
  await p.keyboard.press('m');
  await p.getByRole('button', { name: 'Highlights' }).click();
  await expect(p.locator('.contents .item')).toHaveCount(1);
  await p.evaluate(() => {
    const v = (window as any).__typeset;
    v.settings.step += 4;
    return v.reader.settingsChanged();
  });
  await p.locator('.contents .item .quote').click();
  const { at, was } = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      { key, s } = r.ownNotes.list[0].ranges[0];
    return { at: r.strip.resolve({ key, off: s }), was: r.cur };
  });
  expect(at).toBeGreaterThan(was);
  await expect.poll(() => cur(p)).toBe(at);
});

test('off="highlights" removes highlights and bookmarks from the contents', async ({ page: p }) => {
  await p.goto('/embed.html#src=/sample.epub&off=highlights');
  await laidOutWhole(p);
  await p.keyboard.press('m');
  await expect(p.locator('.contents .row').first()).toBeVisible();
  for (const name of ['Highlights', 'Bookmarks']) await expect(p.getByRole('button', { name })).toHaveCount(0);
});
