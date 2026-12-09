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
    const f = (window as any).__typeset.reader.fb;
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
    keys => keys.map((k: string) => (window as any).__typeset.reader.fb.segments(k).length),
    keys,
  );
  expect(segs).toEqual([1, 0]);
});
