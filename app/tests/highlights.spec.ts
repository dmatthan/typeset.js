import type { Page } from '@playwright/test';
import { comeBack, expect, laidOutWhole, openSample, settled, test } from './fixtures';

// A highlight is one thing however many paragraphs it runs over: one note, one colour, made
// and changed and removed as one; and so it is exported.

const cur = (p: Page) => p.evaluate(() => (window as any).__typeset.reader.cur as number);
const mine = (p: Page) =>
  p.evaluate(() =>
    (window as any).__typeset.reader.ownNotes.list.map((a: any) => ({
      id: a.id,
      keys: a.ranges.map((r: any) => r.key),
      color: a.color,
      note: a.note,
    })),
  );

test('a drag from one paragraph into the next highlights it as one: a colour, a note, Remove, each for all of it', async ({
  page: p,
}) => {
  await openSample(p);
  await p.keyboard.press('m');
  await p.locator('.contents .row', { hasText: /^Chapter I ·/ }).click();
  await expect(p.locator('.contents')).toHaveCount(0);
  await settled(p);
  // the last line of a paragraph and the first of the next, in the first column on that has both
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
  // (inside its first word: a paragraph's last line may be one word, its box the column's width)
  await p.mouse.move(a.x + 6, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(z.x + z.width * 0.5, z.y + z.height / 2, { steps: 10 });
  await p.mouse.up();
  await expect(p.locator('.chip-pop')).toBeVisible();
  await p.keyboard.press('2');
  // one highlight, over both
  const [one] = await mine(p);
  expect(await mine(p)).toHaveLength(1);
  expect(new Set(one.keys).size).toBe(2);
  const marks = p.locator(`.col mark[data-a="${one.id}"]`);
  const inBlocks = await marks.evaluateAll(
    ms => new Set(ms.map(m => m.closest<HTMLElement>('[data-b]')!.dataset.b)).size,
  );
  expect(inBlocks).toBe(2);
  // a note on its first part, from the chip
  await marks.first().click();
  await p.keyboard.press('n');
  await p.keyboard.type('Two paragraphs, one thought.');
  await p.keyboard.press('Control+Enter');
  // its last part: a colour for all of it
  await marks.last().click();
  await expect(p.locator('.chip-pop')).toBeVisible();
  await p.keyboard.press('3');
  await expect(marks.first()).toHaveClass(/\bh3\b/);
  expect(await marks.evaluateAll(ms => ms.every(m => m.classList.contains('h3')))).toBe(true);
  expect(await mine(p)).toEqual([{ ...one, color: 3, note: 'Two paragraphs, one thought.' }]);
  // and Remove, from its last part: all of it, its note too
  await marks.last().click();
  await p.keyboard.press('x');
  await expect(p.locator('.col mark.hl')).toHaveCount(0);
  await expect(p.locator('.col .nd')).toHaveCount(0);
  expect(await mine(p)).toEqual([]);
});

test('a highlight over three paragraphs takes in those it covers: their notes kept, the first one’s id', async ({
  page: p,
}) => {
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
  // one: the first one's id, its colour the sweep's, both notes; from the first paragraph's
  // start (the first one began there) to the third one's end (the sweep ended before it)
  expect(got.list).toHaveLength(1);
  const [a] = got.list;
  expect([a.id, a.color, a.note]).toEqual([got.first, 2, 'In the first.\n\nIn the third.']);
  expect(a.ranges.map((r: any) => r[0])).toEqual(got.want.map((w: any) => w[0]));
  expect(a.ranges[0].slice(1)).toEqual([0, expect.any(Number)]);
  expect(a.ranges[2]).toEqual([got.want[2][0], 0, got.thirdEnd]);
});

test('on another draft each paragraph of a highlight is found again: one gone leaves the rest; all gone, it is lost', async ({
  page: p,
}) => {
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
  /** The highlight as stored, with `gone` of its paragraphs' words replaced by words that
   *  are nowhere in the book; then the book opened again. */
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

test('a highlight over two paragraphs goes out whole: as Markdown, as Web Annotations', async ({ page: p }) => {
  await openSample(p);
  const made = await p.evaluate(() => {
    const t = (window as any).__typeset,
      r = t.reader,
      bs = r.book.sections[3].blocks;
    const i = bs.findIndex((b: any, i: number) => b.t.length > 80 && bs[i + 1]?.t.length > 80);
    const a = r.ownNotes.add(
      [
        { key: bs[i].key, s: 40, e: bs[i].t.length },
        { key: bs[i + 1].key, s: 0, e: 30 },
      ],
      2,
      'Both of them.',
    );
    return {
      md: t.contents.markdown(r.marking.notebook().map((e: any) => ({ ...e, k: r.strip.resolve(e.at) }))),
      words: a.ranges.map((x: any) => x.quote),
    };
  });
  // Markdown: both paragraphs quoted, a quoted blank line between
  const lines: string[] = made.md.split('\n');
  const [one, two] = made.words.map((w: string) =>
    lines.findIndex(l => l.startsWith('> ') && w.startsWith(l.slice(2, 22))),
  );
  expect(one).toBeGreaterThan(0);
  expect(two).toBeGreaterThan(one);
  expect(lines.slice(one + 1, two)).toContain('>');
  // Web Annotations: a target for each paragraph
  await p.keyboard.press('m');
  await p.getByRole('button', { name: 'Highlights' }).click();
  const [dl] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('button', { name: 'As annotations…' }).click(),
  ]);
  const text = await (await dl.createReadStream()).toArray().then(c => Buffer.concat(c).toString());
  const target = JSON.parse(text).first.items[0].target;
  expect(target.map((t: any) => t.selector[0].exact)).toEqual(made.words);
  for (const { selector } of target) expect(selector[1].value).toMatch(/^epubcfi\(.+,.+,.+\)$/);
});

test('the list of highlights leads to them after the text is laid out again', async ({ page: p }) => {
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

test('off="highlights" removes the lists of highlights and bookmarks from the contents', async ({ page: p }) => {
  await p.goto('/embed.html#src=/sample.epub&off=highlights');
  await laidOutWhole(p);
  await p.keyboard.press('m');
  await expect(p.locator('.contents .row').first()).toBeVisible();
  for (const name of ['Highlights', 'Bookmarks']) await expect(p.getByRole('button', { name })).toHaveCount(0);
});
