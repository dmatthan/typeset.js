/** One's own notes on the page: a dot beside the line, and found again when the text has
 *  moved. */
import { comeBack, cur, expect, openSample, savedName, settled, test, toChapterOne } from './fixtures';

test('a note is a dot in the gutter beside its line: a press opens it, to read, change or take away', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  const k = await cur(p);
  // two noted highlights in the column in view
  await p.evaluate(k => {
    const r = (window as any).__typeset.reader;
    const lines = [...document.querySelectorAll<HTMLElement>(`.col[data-col="${k}"] .ln[data-b]`)];
    const sec = r.strip.itemAt(k).sec,
      blocks = r.book.sections[sec].blocks;
    for (const [i, note] of [
      [2, 'First thought.'],
      [6, 'A second, longer thought about the passage.'],
    ] as const) {
      const b = blocks[+lines[i].dataset.b!],
        s = +lines[i].dataset.s!;
      r.ownNotes.add([{ key: b.key, s, e: Math.min(b.t.length, s + 30) }], 1, note);
    }
    r.marking.refreshSection(sec);
  }, k);
  const dots = p.locator(`.col[data-col="${k}"] .nd`);
  await expect(dots).toHaveCount(2);
  // in the gutter: past the column's edge, never over its text
  const right = (await p.locator(`.col[data-col="${k}"]`).evaluate(c => c.getBoundingClientRect().right)) as number;
  for (const x of await dots.evaluateAll(ds => ds.map(d => d.getBoundingClientRect().left)))
    expect(x).toBeGreaterThan(right);
  // pressed, its note with its passage, to change; the page stays where it is
  const dialog = p.getByRole('dialog', { name: 'Note' }),
    field = dialog.getByRole('textbox', { name: 'Your note' });
  await dots.first().click();
  await expect(field).toHaveValue('First thought.');
  await expect(dialog.locator('.q')).not.toBeEmpty();
  await field.fill('On second thought.');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await cur(p)).toBe(k);
  await dots.first().click();
  await expect(field).toHaveValue('On second thought.');
  await dialog.getByRole('button', { name: 'Remove highlight' }).click();
  await expect(dots).toHaveCount(1);
  await dots.first().click();
  await expect(field).toHaveValue('A second, longer thought about the passage.');
});

test('notes find their words again when the text has moved; notes whose words are gone are kept out of sight', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  await p.keyboard.press('ArrowRight');
  await settled(p);
  await p.keyboard.press('v');
  await p.keyboard.press('h');
  await p.keyboard.press('Escape');
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.length)).toBe(1);
  const before = await p.evaluate(() => {
    const a = (window as any).__typeset.reader.ownNotes.list[0].ranges[0];
    return { key: a.key, s: a.s, e: a.e, id: (window as any).__typeset.reader.book.id };
  });
  // as a later draft would have it: the note's key is another paragraph's, its offsets
  // are off; and a second note whose words are nowhere in this book
  await p.evaluate(b => {
    const r = (window as any).__typeset.reader,
      blocks = r.book.sections.flatMap((s: any) => s.blocks);
    const other = blocks.find((x: any) => x.key !== b.key && x.t.length > 200).key;
    // (kept as earlier versions kept a highlight, its one range at its top)
    const list = r.ownNotes.list.map(({ ranges: [x], ...a }: any) => ({
      ...a,
      ...x,
      key: other,
      s: x.s + 7,
      e: x.e + 7,
    }));
    list.push({
      ...list[0],
      id: 'gone',
      quote: 'words that were never in this book at all',
      prefix: 'nothing ',
      suffix: ' nowhere',
      s: 0,
      e: 10,
      note: 'lost',
    });
    (window as any).__typeset.kv.set('ann.' + b.id, list);
  }, before);
  await comeBack(p);
  const after = await p.evaluate(() =>
    (window as any).__typeset.reader.ownNotes.list.map((a: any) => ({
      id: a.id,
      key: a.ranges[0].key,
      s: a.ranges[0].s,
      e: a.ranges[0].e,
      lost: !!a.lost,
    })),
  );
  expect(after.find((a: any) => a.id !== 'gone')).toMatchObject({
    key: before.key,
    s: before.s,
    e: before.e,
    lost: false,
  });
  expect(after.find((a: any) => a.id === 'gone')).toMatchObject({ lost: true });
  // the lost one is neither in the notebook nor drawn
  const nb = await p.evaluate(() => (window as any).__typeset.reader.marking.notebook().map((e: any) => e.id));
  expect(nb).not.toContain('gone');
  await expect(p.locator('mark.hl[data-a="gone"]')).toHaveCount(0);
});

test('a bookmark whose text is gone is not shown at other text, and a highlight whose text is back is shown again', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  await p.keyboard.press('b');
  await p.keyboard.press('v');
  await p.keyboard.press('h');
  await p.keyboard.press('Escape');
  // As another version of the book left them: the highlight was lost there, and a bookmark has the
  // key of a paragraph that has other text now.
  await p.evaluate(() => {
    const { reader: r, kv } = (window as any).__typeset;
    const [mark] = r.bookmarks.list;
    const gone = { ...mark, id: 'gone', quote: 'Words that were never in this book at all', prefix: '', suffix: '' };
    kv.set('bm.' + r.book.id, [mark, gone]);
    kv.set(
      'ann.' + r.book.id,
      r.ownNotes.list.map((a: any) => ({ ...a, lost: true })),
    );
  });
  await comeBack(p);
  const now = await p.evaluate(() => {
    const { bookmarks, ownNotes } = (window as any).__typeset.reader;
    const ids = (list: any[]) => list.map(b => b.id);
    return { all: ids(bookmarks.list), here: ids(bookmarks.here()), lost: ownNotes.list.map((a: any) => !!a.lost) };
  });
  expect(now).toEqual({ all: [expect.any(String), 'gone'], here: [now.all[0]], lost: [false] });
});

test("one's highlights are taken away as Markdown to read, and as Web Annotations for other tools", async ({
  page: p,
}) => {
  await openSample(p);
  // one over two paragraphs, with a note
  const words: string[] = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      bs = r.book.sections[3].blocks;
    const i = bs.findIndex((b: any, i: number) => b.t.length > 80 && bs[i + 1]?.t.length > 80);
    const ranges = [
      { key: bs[i].key, s: 40, e: bs[i].t.length },
      { key: bs[i + 1].key, s: 0, e: 30 },
    ];
    return r.ownNotes.add(ranges, 2, 'Both of them.').ranges.map((x: any) => x.quote);
  });
  await p.keyboard.press('m');
  await p.getByRole('button', { name: 'Highlights' }).click();
  const saved = async (button: string) => {
    const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: button }).click()]);
    const text = await (await dl.createReadStream()).toArray().then(c => Buffer.concat(c).toString());
    return { name: savedName(dl), text };
  };
  const md = await saved('Export…');
  expect(md.name).toBe('The Man Who Was Thursday — notes.md');
  expect(md.text).toContain('# The Man Who Was Thursday');
  // both paragraphs quoted, a quoted blank line between, and the note under them
  const lines = md.text.split('\n');
  const [one, two] = words.map(w => lines.findIndex(l => l.startsWith('> ') && w.startsWith(l.slice(2, 22))));
  expect(one).toBeGreaterThan(0);
  expect(two).toBeGreaterThan(one);
  expect(lines.slice(one + 1, two)).toContain('>');
  expect(lines.indexOf('Both of them.')).toBeGreaterThan(two);
  // a target for each paragraph, found by its words
  const anno = JSON.parse((await saved('As annotations…')).text);
  expect(anno.first.items).toHaveLength(1);
  const [{ target, body }] = anno.first.items;
  expect(target.map((t: any) => t.selector[0].exact)).toEqual(words);
  for (const { selector } of target) expect(selector[1].value).toMatch(/^epubcfi\(.+,.+,.+\)$/);
  expect(JSON.stringify(body)).toContain('Both of them.');
});
