import { type Page } from '@playwright/test';
import { test, expect, settled } from './fixtures';

// A highlight is one thing however many paragraphs it runs over: one note, one colour, one
// reaction, made and changed and removed as one; and so it travels, in the notes file
// (its first paragraph at the top, as a reader before this knew a note, and every
// paragraph in `anchors`).

async function openSample(p: Page) {
  await p.goto('/');
  await p.evaluate(() => localStorage.clear());
  await p.goto('/');
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.strip && r.strip.layouts.size === r.book.sections.length;
  });
}

/** Two paragraphs one after the other in the sample's fourth section, long enough to hold
 *  a passage across them; and a notes file from another reader with one note over both. */
const twoParagraphs = (p: Page, damaged = false) =>
  p.evaluate(damaged => {
    const r = (window as any).__typeset.reader,
      bs = r.book.sections[3].blocks;
    const i = bs.findIndex((b: any, i: number) => b.t.length > 80 && bs[i + 1]?.t.length > 80);
    const [b1, b2] = [bs[i], bs[i + 1]];
    const at = (b: any, s: number, e: number) => ({
      key: b.key,
      s,
      e,
      quote: b.t.slice(s, e),
      prefix: b.t.slice(Math.max(0, s - 32), s),
      suffix: b.t.slice(e, e + 32),
    });
    const ranges = [at(b1, 40, b1.t.length), at(b2, 0, 30)];
    // (damaged: the second paragraph's place given as nonsense)
    const anchors = damaged ? [ranges[0], { ...ranges[1], s: 'zero', key: 5 }] : ranges;
    const file = {
      format: 'typeset-notes/1',
      book: { id: r.book.id, title: r.book.title, author: '' },
      from: { id: 'ann', name: 'Ann' },
      sent: 1,
      notes: [
        {
          id: 'n1',
          kind: 'highlight',
          ...ranges[0],
          anchors,
          color: 2,
          note: 'This turn is too quick.',
          react: 'slow',
          created: 1,
          updated: 1,
        },
      ],
    };
    return { keys: [b1.key, b2.key], blocks: [i, i + 1], file: JSON.stringify(file) };
  }, damaged);

test("another reader's note over two paragraphs: underlined in both, counted once, one passage", async ({
  page: p,
}) => {
  await openSample(p);
  const { keys, blocks, file } = await twoParagraphs(p);
  expect(await p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), file)).toMatch(/Ann: 1 placed/);
  const fb = await p.evaluate(keys => {
    const f = (window as any).__typeset.reader.readersNotes;
    return {
      count: f.list()[0].count,
      reactions: f.reactions(),
      passages: f.passages().map((g: any) => g.voices.length),
      segs: keys.map((k: string) => f.segments(k).map((s: any) => [s.s, s.e])),
    };
  }, keys);
  expect(fb.count).toBe(1);
  expect(fb.reactions).toEqual([['slow', 1]]);
  expect(fb.passages).toEqual([1]);
  expect(fb.segs[0]).toEqual([[40, expect.any(Number)]]);
  expect(fb.segs[1]).toEqual([[0, 30]]);
  // on the page, in each paragraph: its part of the one note
  for (const [i, key] of keys.entries()) {
    await p.evaluate(key => {
      const r = (window as any).__typeset.reader;
      r.jump(r.strip.resolve({ key, off: 0 }));
    }, key);
    await settled(p);
    await expect(p.locator(`.col [data-b="${blocks[i]}"] .fb[data-f~="ann|n1"]`).first()).toBeVisible();
  }
});

test("a note's paragraphs that are not as they should be are left out: the note stays, on its first", async ({
  page: p,
}) => {
  await openSample(p);
  const { keys, file } = await twoParagraphs(p, true);
  expect(await p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), file)).toMatch(/Ann: 1 placed/);
  const segs = await p.evaluate(
    keys => keys.map((k: string) => (window as any).__typeset.reader.readersNotes.segments(k).length),
    keys,
  );
  expect(segs).toEqual([1, 0]);
});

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
        const t = (window as any).__typeset,
          r = t.reader;
        r.close();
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
    await p.locator('.book[data-id]').first().click();
    await p.waitForFunction(() => {
      const r = (window as any).__typeset.reader;
      return r.strip && r.strip.layouts.size === r.book.sections.length;
    });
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

test('a highlight over two paragraphs goes out whole and comes back as one: as Markdown, as Web Annotations', async ({
  page: p,
}) => {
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
      ranges: a.ranges.map((x: any) => [x.key, x.s, x.e]),
      words: a.ranges.map((x: any) => x.quote),
    };
  });
  const back = async (text: string) => {
    await p.evaluate(() => {
      const r = (window as any).__typeset.reader;
      r.ownNotes.remove(r.ownNotes.list[0].id);
    });
    expect(await p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), text)).toMatch(
      /^1 of your notes put back/,
    );
    return p.evaluate(() =>
      (window as any).__typeset.reader.ownNotes.list.map((a: any) => ({
        ranges: a.ranges.map((x: any) => [x.key, x.s, x.e]),
        note: a.note,
      })),
    );
  };
  // Markdown: both paragraphs quoted, a quoted blank line between; read back, one highlight
  const lines: string[] = made.md.split('\n');
  const [one, two] = made.words.map((w: string) =>
    lines.findIndex(l => l.startsWith('> ') && w.startsWith(l.slice(2, 22))),
  );
  expect(one).toBeGreaterThan(0);
  expect(two).toBeGreaterThan(one);
  expect(lines.slice(one + 1, two)).toContain('>');
  expect(await back(made.md)).toEqual([{ ranges: made.ranges, note: 'Both of them.' }]);
  // Web Annotations: a target for each paragraph; read back, the same
  await p.keyboard.press('m');
  await p.getByRole('tab', { name: 'Highlights' }).click();
  const [dl] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('button', { name: 'As annotations…' }).click(),
  ]);
  const text = await (await dl.createReadStream()).toArray().then(c => Buffer.concat(c).toString());
  const target = JSON.parse(text).first.items[0].target;
  expect(target.map((t: any) => t.selector[0].exact)).toEqual(made.words);
  await p.keyboard.press('Escape');
  expect(await back(text)).toEqual([{ ranges: made.ranges, note: 'Both of them.' }]);
});

test("another tool's annotation with two targets is one note, over both", async ({ page: p }) => {
  await openSample(p);
  const { keys } = await twoParagraphs(p);
  const words = await p.evaluate(keys => {
    const r = (window as any).__typeset.reader;
    const t = (k: string) => r.book.sections.flatMap((s: any) => s.blocks).find((b: any) => b.key === k).t;
    // (as a tool gives them: the words, and some either side)
    const at = (x: string, s: number, e: number) => ({
      exact: x.slice(s, e),
      prefix: x.slice(Math.max(0, s - 20), s),
      suffix: x.slice(e, e + 20),
    });
    return [at(t(keys[0]), 40, 90), at(t(keys[1]), 0, 30)];
  }, keys);
  const theirs = JSON.stringify({
    '@context': 'http://www.w3.org/ns/anno.jsonld',
    type: 'Annotation',
    id: 'https://example.org/anno/1',
    creator: { id: 'https://example.org/people/bo', name: 'Bo' },
    body: { type: 'TextualBody', value: 'These two belong together.' },
    target: words.map(w => ({
      source: 'https://example.org/book',
      selector: { type: 'TextQuoteSelector', ...w },
    })),
  });
  expect(await p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), theirs)).toMatch(/Bo: 1 placed/);
  const got = await p.evaluate(keys => {
    const f = (window as any).__typeset.reader.readersNotes;
    return { count: f.list()[0].count, segs: keys.map((k: string) => f.segments(k).length) };
  }, keys);
  expect(got).toEqual({ count: 1, segs: [1, 1] });
});
