/** A book that comes again: read by a newer importer, sent as a link, as a new draft. */
import { expect, savedName, test, toChapterOne } from './fixtures';
import { openSample } from './app';
import { readFileSync } from 'node:fs';

test('a book read by an earlier importer is read again from its kept file; place, marks and notes stay', async ({
  page: p,
}) => {
  const { IMPORTER_VERSION } = await import('../src/core/types');
  await openSample(p);
  await toChapterOne(p);
  const before = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      b = r.book.sections[3].blocks.filter((x: any) => x.t.length > 120);
    r.ownNotes.add([{ key: b[0].key, s: 0, e: 40 }], 2, 'Kept across readings.');
    r.marking.toggleMark(b[1].key);
    // (a bookmark whose paragraph the later reading calls something else)
    r.bookmarks.toggle();
    const [bm] = r.bookmarks.list;
    (window as any).__typeset.kv.set('bm.' + r.book.id, [{ ...bm, key: 'as it was' }]);
    r.flush();
    return {
      bookmark: [bm.key, bm.off],
      id: r.book.id,
      pos: (window as any).__typeset.kv.get('pos.' + r.book.id, null),
      marks: [...r.markedKeys],
    };
  });
  await p.keyboard.press('q');
  // the engine's own version is the app's
  const entry = await p.evaluate(async () => (await (window as any).__typeset.reader.core.library())[0]);
  expect(entry).toMatchObject({ importer: IMPORTER_VERSION, source: true });
  // made to look read by an earlier importer
  await p.evaluate(async () => {
    const req = indexedDB.open('typeset');
    const d: IDBDatabase = await new Promise(r => {
      req.onsuccess = () => r(req.result);
    });
    const t = d.transaction('meta', 'readwrite'),
      s = t.objectStore('meta');
    const g = s.get('library');
    await new Promise(r => {
      g.onsuccess = r;
    });
    s.put(
      g.result.map((e: any) => ({ ...e, importer: 1 })),
      'library',
    );
    await new Promise(r => {
      t.oncomplete = r;
    });
  });
  await p.reload();
  await expect(p.locator('.toast')).toContainText('read again', { timeout: 15000 });
  const after = await p.evaluate(async id => {
    const v = (window as any).__typeset;
    return {
      importer: (await v.reader.core.library())[0].importer,
      pos: v.kv.get('pos.' + id, null),
      marks: v.kv.get('marks.' + id, []),
      digest: v.kv.get('nb.' + id, null)?.items?.length,
    };
  }, before.id);
  expect(after).toEqual({ importer: IMPORTER_VERSION, pos: before.pos, marks: before.marks, digest: 2 });
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => (window as any).__typeset.reader.reading);
  expect(await p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.map((a: any) => a.note))).toEqual([
    'Kept across readings.',
  ]);
  expect(
    await p.evaluate(() => (window as any).__typeset.reader.bookmarks.list.map((b: any) => [b.key, b.off])),
  ).toEqual([before.bookmark]);
});

test('a book shared as a link: sealed by the writer, opened by a reader who has nothing, refused with a wrong key', async ({
  page: p,
  browser,
}) => {
  await p.goto('/');
  await p.locator('.book[data-id]').first().waitFor();
  // the writer: a book of theirs, its dialog, Share as a link, the sealed file saved
  await p.setInputFiles('input[type=file]', '../bench/fixtures/tables.epub');
  const book = p.locator('.book[data-id]', { hasText: 'Tables and Figures' });
  await book.click({ button: 'right' });
  await p.getByRole('button', { name: 'Share as a link…' }).click();
  const [dl] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('button', { name: 'Save the sealed book…' }).click(),
  ]);
  expect(savedName(dl)).toMatch(/\.vbook$/);
  const sealed = await (await dl.createReadStream()).toArray().then(c => Buffer.concat(c));
  expect(sealed.subarray(0, 4).toString()).toBe('TSB1');
  expect(sealed.includes(Buffer.from('Wide tables'))).toBe(false);
  await p.getByLabel(/Put it where your readers can fetch it/).fill('https://books.example.org/thursday.vbook');
  const link = await p.getByLabel('The link').inputValue();
  expect(link).toMatch(/#open=https%3A%2F%2Fbooks\.example\.org%2Fthursday\.vbook&k=[\w-]{43}$/);
  // the reader: another browser, nothing in it
  const ctx = await browser.newContext();
  await ctx.route('https://books.example.org/**', r =>
    r.fulfill({ body: sealed, headers: { 'Access-Control-Allow-Origin': '*' } }),
  );
  const q = await ctx.newPage();
  await q.goto(link.replace(/^https?:\/\/[^/]+/, 'http://localhost:5193'));
  await q.waitForFunction(
    () => {
      const r = (window as any).__typeset?.reader;
      return r?.reading && r.book?.title === 'Tables and Figures';
    },
    null,
    { timeout: 20000 },
  );
  expect(await q.evaluate(() => location.hash)).toBe('');
  // welcomed once: no name was given, so no sender named
  await expect(q.getByRole('dialog', { name: 'A book sent to you' })).toContainText('Sent to you');
  await q.keyboard.press('Enter');
  await expect(q.getByRole('dialog')).toHaveCount(0);
  // a key not its own
  await q.goto(
    link
      .replace(/^https?:\/\/[^/]+/, 'http://localhost:5193')
      .replace(/k=.$/, m => 'k=' + (m.endsWith('A') ? 'B' : 'A'))
      .replace(/k=[\w-]+$/, k => k.slice(0, -2) + (k.endsWith('AA') ? 'BB' : 'AA')),
  );
  await expect(q.locator('.toast')).toContainText('does not open the book', { timeout: 10000 });
  await ctx.close();
});

test("a new draft of a book takes its notes, readers' feedback and decisions with it", async ({ page: p }) => {
  const v1 = readFileSync('../bench/fixtures/manuscript.md', 'utf8');
  // the writer revises: a sentence rewritten, a paragraph added
  const v2 = v1
    .replace(
      'She wrote that down in the back of her schoolbook, under the sums.',
      'She kept the line in her head instead, where no one would mark it.',
    )
    .replace('By morning the harbour board', 'The gulls were quiet that night.\n\nBy morning the harbour board');
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  await p.setInputFiles('input[type=file]', {
    name: 'manuscript.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(v1),
  });
  await expect(p.locator('.toast')).toContainText('Added');
  await p.locator('.book[data-id]', { hasText: 'The Lantern Keeper' }).first().click();
  await p.waitForFunction(() => (window as any).__typeset.reader.reading);
  // a note of the writer's own, and a reader's two: on words that stay, and on words that go
  await p.evaluate(async () => {
    const r = (window as any).__typeset.reader,
      bs = r.book.sections[0].blocks;
    const lantern = bs.find((b: any) => b.t.startsWith('The lantern')),
      sums = bs.find((b: any) => b.t.startsWith('She wrote'));
    r.ownNotes.add([{ key: lantern.key, s: 4, e: 11 }], 1, 'Mine');
    r.jump(r.strip.resolve({ key: sums.key, off: 0 }));
    r.bookmarks.toggle();
    const n = (b: any, s: number, e: number, said: string, id: string) => ({
      id,
      kind: 'highlight',
      key: b.key,
      s,
      e,
      quote: b.t.slice(s, e),
      prefix: b.t.slice(Math.max(0, s - 32), s),
      suffix: b.t.slice(e, e + 32),
      note: said,
      created: 1,
      updated: 1,
    });
    await r.receiveNotes(
      JSON.stringify({
        format: 'typeset-notes/1',
        book: { id: r.book.id, title: r.book.title, author: '' },
        from: { id: 'ann', name: 'Ann' },
        sent: 5,
        notes: [n(lantern, 4, 30, 'Keep this', 'a1'), n(sums, 33, 66, 'Lovely', 'a2')],
      }),
    );
  });
  await p.keyboard.press('q');
  // the revised file: offered as the new draft
  await p.setInputFiles('input[type=file]', {
    name: 'manuscript v2.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(v2),
  });
  const dialog = p.getByRole('dialog', { name: 'A new draft' });
  await expect(dialog).toContainText('notes from 1 reader, 1 note of yours');
  await dialog.getByRole('button', { name: 'Carry over, and remove the earlier draft' }).click();
  await expect(p.locator('.toast')).toHaveText(
    'Carried over to the new draft: 1 reader’s note from 1 reader (1 not found in this draft, kept), 1 note of yours.',
  );
  await expect(p.locator('.book[data-id]', { hasText: 'The Lantern Keeper' })).toHaveCount(1);
  // in the new draft: the reader's note on its words, the writer's own too
  await p.locator('.book[data-id]', { hasText: 'The Lantern Keeper' }).click();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.reading && r.readersNotes?.size === 1;
  });
  const got = await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    return { fb: r.readersNotes.list()[0], mine: r.ownNotes.list.map((a: any) => [a.ranges[0].quote, a.note]) };
  });
  expect(got.fb).toMatchObject({ name: 'Ann', count: 1, lost: 1 });
  expect(got.mine).toEqual([['lantern', 'Mine']]);
  // the bookmark on its page, which begins with the same words
  const page = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      [b, ...more] = r.bookmarks.list;
    const at = r.strip.keyIndex.get(b.key);
    return {
      more: more.length,
      quote: b.quote,
      words: r.book.sections[at[0]].blocks[at[1]].t.slice(b.off, b.off + 20),
    };
  });
  expect(page.more).toBe(0);
  expect(page.quote.startsWith(page.words)).toBe(true);
});
