/** One's own notes on the page: a dot beside the line, and found again when the text has
 *  moved. */
import { cur, expect, openSample, settled, test, toChapterOne } from './fixtures';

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
  await dialog.getByRole('button', { name: 'Remove' }).click();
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
    // (kept as a highlight was before one could run over paragraphs, its one range at its
    // top: as a device, a backup or a draft carried on may still have it)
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
    r.close();
    (window as any).__typeset.kv.set('ann.' + b.id, list);
  }, before);
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.strip && r.strip.layouts.size === r.book.sections.length;
  });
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
