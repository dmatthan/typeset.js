/** Other readers' notes: sent, taken in, resolved, kept for their book, given out to the
 *  writer's files. */
import { expect, savedName, settled, test, toChapterOne } from './fixtures';
import { openSample } from './app';
import { inflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

test('a reader sends notes, the writer sees them in place: underlined, dotted, gathered by passage', async ({
  page: p,
}) => {
  // the reader: a note on a passage, a marked paragraph, sent as a file
  await openSample(p);
  await toChapterOne(p);
  await p.keyboard.press('ArrowRight');
  await settled(p);
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      lines = [...document.querySelectorAll<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`)];
    const sec = r.strip.itemAt(r.cur).sec,
      blocks = r.book.sections[sec].blocks;
    const ln = lines[3],
      b = blocks[+ln.dataset.b!],
      s0 = +ln.dataset.s!;
    const a = r.ownNotes.add([{ key: b.key, s: s0, e: s0 + 30 }], 2, 'This slowed me down — too much at once.');
    r.ownNotes.update(a.id, { react: 'slow' });
    // (another paragraph on the page, whatever the size sets on it: two passages)
    const other = lines.findLast(l => l.dataset.b !== ln.dataset.b)!;
    r.marking.toggleMark(blocks[+other.dataset.b!].key);
    r.marking.refreshSection(sec);
  });
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  await p.getByRole('tab', { name: 'Highlights' }).click();
  await p.getByRole('button', { name: 'Send my notes…' }).click();
  const dialog = p.getByRole('dialog', { name: 'Send my notes' });
  await expect(dialog).toContainText('1 highlight, 1 with a note, 1 marked paragraph, how far you have read');
  await dialog.getByPlaceholder('Your name').fill('Anna');
  const [dl] = await Promise.all([
    p.waitForEvent('download'),
    dialog.getByRole('button', { name: /Save the file/ }).click(),
  ]);
  expect(savedName(dl)).toMatch(/notes from Anna\.vnotes$/);
  const text = await (await dl.createReadStream()).toArray().then(c => Buffer.concat(c).toString());
  expect(JSON.parse(text)).toMatchObject({
    format: 'typeset-notes/1',
    from: { name: 'Anna' },
    progress: { done: false, where: expect.stringMatching(/^Chapter I/) },
  });
  // (early in the book: by its text, under a hundredth of the way)
  expect(JSON.parse(text).progress.furthest).toBeGreaterThanOrEqual(0);
  expect(JSON.parse(text).notes.find((n: any) => n.note).react).toBe('slow');
  // the writer: another browser, the same book, no notes of their own (and another person:
  // everything stored is cleared, the store's memory too)
  await p.evaluate(() => {
    const kv = (window as any).__typeset.kv;
    for (const k of kv.keys('')) kv.del(k);
    localStorage.clear();
    indexedDB.deleteDatabase('typeset');
  });
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  await p.setInputFiles('input[type=file]', {
    name: 'Thursday — notes from Anna.vnotes',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
  await expect(p.locator('.toast')).toContainText('Notes from Anna');
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.strip && r.strip.layouts.size === r.book.sections.length && r.readersNotes?.size === 1;
  });
  // in place: her underline and her note's dot, where she put them
  const where = JSON.parse(text).notes.find((n: any) => n.note);
  const col = await p.evaluate(w => (window as any).__typeset.reader.strip.resolve({ key: w.key, off: w.s }), where);
  await p.evaluate(k => (window as any).__typeset.reader.jump(k), col);
  await settled(p);
  await expect(p.locator(`.col[data-col="${col}"] .fb`).first()).toBeVisible();
  await expect(p.locator(`.col[data-col="${col}"] .nd.fd`)).toHaveCount(1);
  await expect(p.locator('.fmb').first()).toBeAttached();
  // her note opens by its dot, or by the words it is on; to read, not to change
  const note = p.getByRole('dialog', { name: 'Note from Anna' });
  for (const on of ['.nd.fd', '.fb']) {
    await p.locator(`.col[data-col="${col}"] ${on}`).first().click();
    await expect(note).toContainText('This slowed me down');
    await expect(note.getByRole('textbox')).toHaveCount(0);
    await note.getByRole('button', { name: 'Done' }).click();
    await expect(note).toHaveCount(0);
  }
  // gathered on the highlights' Readers’ side; hiding her takes her notes off the page
  await p.mouse.move(5, 5);
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  // the contents say where the feedback is: her two notes, in one chapter
  await expect(p.locator('.contents .fb')).toHaveText(['2']);
  await p.getByRole('tab', { name: 'Highlights' }).click();
  await p.getByRole('button', { name: /^Readers/ }).click();
  await expect(p.locator('.fbl .grp')).toHaveCount(2);
  await expect(p.locator('.fbl .grp').first()).toContainText('Anna');
  await p.locator('.fbl .chip').click();
  await expect(p.locator('.fbl .grp')).toHaveCount(0);
  await p.locator('.fbl .chip').click();
  // how far she read, beside her name
  await expect(p.locator('.fbl .far').first()).toContainText(/Anna has read \d+%, and is at Chapter I/);
  // her reaction, on her passage and counted
  await expect(p.locator('.fbl .t.re').first()).toHaveText('Slow here');
  await expect(p.locator('.fbl .far').nth(1)).toHaveText('Slow here 1');
  // a second reader on one of her passages: most readers first puts it first
  const second = JSON.parse(text);
  second.from = { id: 'tomas', name: 'Tomas' };
  second.progress = { at: 1, furthest: 1, where: 'Finis', done: true };
  second.notes = [second.notes.find((n: any) => n.note)];
  expect(await p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), JSON.stringify(second))).toMatch(
    /^Notes from Tomas: 1 placed/,
  );
  await p.getByRole('button', { name: 'Most readers first' }).click();
  await expect(p.locator('.fbl .pas').first()).toContainText('2 readers');
  await expect(p.locator('.fbl .far').first()).toContainText('Tomas finished it');
  // one dealt with: Done, and Open only leaves the other
  await p.locator('.fbl .pas').first().getByRole('button', { name: 'Done' }).click();
  await p.getByRole('button', { name: 'Open only' }).click();
  await expect(p.locator('.fbl .grp')).toHaveCount(1);
  await p.getByRole('button', { name: 'Open only' }).click();
  await expect(p.locator('.fbl .pas.settled')).toHaveCount(1);
  // an open passage pressed (her marked paragraph): the reader goes there, the mark beside
  // it (a settled passage is off the page: its own test)
  await p.locator('.fbl .pas:not(.settled) .grp').first().click();
  await expect(p.locator('.contents')).toHaveCount(0);
  await expect(p.locator('.col .fb, .col .fmb').first()).toBeVisible();
});

test("another reader's notes dropped on the open book are taken in: said, beside the text and among the readers' notes", async ({
  page: p,
}) => {
  await openSample(p);
  // a notes file from another reader of this book, on a paragraph of chapter one
  const { file, key } = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      b = r.book.sections[3].blocks.find((x: any) => x.t.length > 200);
    const f = {
      format: 'typeset-notes/1',
      book: { id: r.book.id, title: r.book.title, author: '' },
      from: { id: 'anna', name: 'Anna' },
      sent: Date.now(),
      notes: [
        {
          id: 'a',
          kind: 'highlight',
          key: b.key,
          s: 10,
          e: 60,
          quote: b.t.slice(10, 60),
          prefix: b.t.slice(0, 10),
          suffix: b.t.slice(60, 92),
          note: 'Is this needed?',
          created: 1,
          updated: 1,
        },
      ],
    };
    return { file: JSON.stringify(f), key: b.key as string };
  });
  // dropped on the text, as a file from the desktop
  await p.getByRole('region', { name: /^Book text/ }).evaluate((el, file) => {
    const dt = new DataTransfer();
    dt.items.add(new File([file], 'Thursday — notes from Anna.vnotes', { type: 'application/json' }));
    for (const type of ['dragover', 'drop'])
      el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, file);
  await expect(p.locator('.toast.show')).toContainText('Notes from Anna: 1 placed');
  // her underline on her words
  await p.evaluate(key => {
    const r = (window as any).__typeset.reader;
    r.jump(r.strip.resolve({ key, off: 10 }));
  }, key);
  await settled(p);
  await expect(p.locator('.col .fb').first()).toBeVisible();
  // and her side of the highlights, with her passage
  await p.keyboard.press('m');
  await p.getByRole('tab', { name: 'Highlights' }).click();
  await p.getByRole('button', { name: /^Readers’/ }).click();
  await expect(p.locator('.fbl .grp')).toHaveCount(1);
  await expect(p.locator('.fbl .grp')).toContainText('Anna');
});

test("a reader's note resolved: it leaves the page, kept settled among the readers' notes, and comes back reopened", async ({
  page: p,
}) => {
  await openSample(p);
  // a reader's note on a paragraph of chapter one, sent yesterday
  const at = await p.evaluate(async () => {
    const r = (window as any).__typeset.reader,
      b = r.book.sections[3].blocks.find((x: any) => x.t.length > 200);
    const day = 864e5,
      f = {
        format: 'typeset-notes/1',
        book: { id: r.book.id, title: r.book.title, author: '' },
        from: { id: 'anna', name: 'Anna' },
        sent: Date.now() - day,
        notes: [
          {
            id: 'a',
            kind: 'highlight',
            key: b.key,
            s: 10,
            e: 60,
            quote: b.t.slice(10, 60),
            prefix: b.t.slice(0, 10),
            suffix: b.t.slice(60, 92),
            note: 'Is this needed?',
            created: Date.now() - day,
            updated: Date.now() - day,
          },
        ],
      };
    await r.receiveNotes(JSON.stringify(f));
    return b.key as string;
  });
  await p.evaluate(key => {
    const r = (window as any).__typeset.reader;
    r.jump(r.strip.resolve({ key, off: 10 }));
  }, at);
  await settled(p);
  await expect(p.locator('.col .fb').first()).toBeVisible();
  // her note, with when she wrote it, and Resolve
  await p.locator('.col .nd.fd').click();
  const card = p.getByRole('dialog', { name: 'Note from Anna' });
  await expect(card).toContainText('Is this needed?');
  await expect(card).toContainText('Yesterday');
  await card.getByRole('button', { name: 'Resolve' }).click();
  // (said where it went)
  await expect(p.locator('.toast.show')).toContainText('Resolved');
  // off the page: no underline, no dot
  await expect(card).toHaveCount(0);
  await expect(p.locator('.col .fb')).toHaveCount(0);
  await expect(p.locator('.col .nd.fd')).toHaveCount(0);
  // among the readers' notes, settled; reopened, it is back on the page
  await p.keyboard.press('m');
  await p.getByRole('tab', { name: 'Highlights' }).click();
  await p.getByRole('button', { name: /^Readers’/ }).click();
  const done = p.locator('.contents').getByRole('button', { name: 'Done' });
  await expect(done).toHaveAttribute('aria-pressed', 'true');
  await done.click();
  await p.keyboard.press('Escape');
  await expect(p.locator('.col .fb').first()).toBeVisible();
});

test('a notes file that would put markup on the page is drawn as text: its ids escaped, its colours kept to the four', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  await p.evaluate(async () => {
    const r = (window as any).__typeset.reader,
      f = r.myNotes();
    const lns = [...document.querySelectorAll<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`)];
    const sec = r.strip.itemAt(r.cur).sec,
      b = r.book.sections[sec].blocks[+lns[3].dataset.b!],
      s0 = +lns[3].dataset.s!;
    // one's own notes, as a crafted file would have them
    f.notes = [
      {
        id: 'x"><img src=x onerror="window.__pwned=1">',
        kind: 'highlight',
        key: b.key,
        s: s0,
        e: s0 + 20,
        quote: b.t.slice(s0, s0 + 20),
        prefix: '',
        suffix: '',
        color: '5" onmouseover="window.__pwned=2',
        note: 'n',
        created: 1,
        updated: 1,
      },
    ];
    await r.receiveNotes([JSON.stringify(f)]);
  });
  await expect(p.locator('.col mark.hl').first()).toBeVisible();
  expect(
    await p.evaluate(() => [
      (window as any).__pwned ?? 0,
      document.querySelectorAll('.track img[src="x"], .track [onmouseover]').length,
    ]),
  ).toEqual([0, 0]);
  expect(await p.locator('.col mark.hl').first().getAttribute('class')).toMatch(/^hl h[1-4]\b/);
});

/** A file out of a zip (a Word document's parts), without a zip library. */
function unzipPart(zip: Buffer, name: string): string | null {
  for (let i = 0; i + 30 < zip.length;) {
    if (zip.readUInt32LE(i) !== 0x04034b50) break;
    const method = zip.readUInt16LE(i + 8),
      size = zip.readUInt32LE(i + 18),
      nlen = zip.readUInt16LE(i + 26),
      xlen = zip.readUInt16LE(i + 28);
    const n = zip.subarray(i + 30, i + 30 + nlen).toString();
    const data = zip.subarray(i + 30 + nlen + xlen, i + 30 + nlen + xlen + size);
    if (n === name) return (method === 8 ? inflateRawSync(data) : data).toString();
    i += 30 + nlen + xlen + size;
  }
  return null;
}

test("readers' feedback goes out to the writer's own files: Word comments, CriticMarkup, a report, a spreadsheet", async ({
  page: p,
}) => {
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  const out: Record<string, { name: string; text: string; bytes: Buffer }> = {};
  for (const kind of ['docx', 'md']) {
    // the writer's book (the Word one, then the Markdown one: each newest, so first), and
    // two readers' notes on it
    await p.setInputFiles('input[type=file]', `../bench/fixtures/manuscript.${kind}`);
    await expect(p.locator('.toast')).toContainText('Added');
    // (the same title with feedback already: offered as a new draft; these are two books)
    if (kind === 'md')
      await p.getByRole('dialog', { name: 'A new draft' }).getByRole('button', { name: 'Keep them apart' }).click();
    await p.locator('.book[data-id]', { hasText: 'The Lantern Keeper' }).first().click();
    await p.waitForFunction(() => (window as any).__typeset.reader.reading);
    const files = await p.evaluate(() => {
      const r = (window as any).__typeset.reader,
        b = r.book.sections[0].blocks.filter((x: any) => x.k === 0);
      const note = (who: string, blk: any, from: number, len: number, said: string) => ({
        format: 'typeset-notes/1',
        book: { id: r.book.id, title: r.book.title, author: '' },
        from: { id: who.toLowerCase(), name: who },
        sent: Date.now(),
        notes: [
          {
            id: who + '1',
            kind: 'highlight',
            key: blk.key,
            s: from,
            e: from + len,
            quote: blk.t.slice(from, from + len),
            prefix: blk.t.slice(Math.max(0, from - 32), from),
            suffix: blk.t.slice(from + len, from + len + 32),
            note: said,
            created: 1,
            updated: 1,
          },
        ],
      });
      return [note('Ann', b[0], 4, 30, 'The number matters here'), note('Tomas', b[1], 0, 20, 'A strong start')].map(
        f => JSON.stringify(f),
      );
    });
    expect(await p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), files)).toMatch(
      /^Notes from 2 readers: 2 placed/,
    );
    await p.keyboard.press('m');
    await expect(p.locator('.contents')).toBeVisible();
    await p.getByRole('tab', { name: 'Highlights' }).click();
    await p.getByRole('button', { name: /^Readers/ }).click();
    await p.getByRole('button', { name: 'Export…' }).click();
    const dialog = p.getByRole('dialog', { name: 'Export feedback' });
    await expect(dialog).toContainText('2 readers, 2 notes');
    const take = async (label: RegExp, key: string) => {
      const [dl] = await Promise.all([p.waitForEvent('download'), dialog.getByRole('button', { name: label }).click()]);
      const bytes = await (await dl.createReadStream()).toArray().then(c => Buffer.concat(c));
      out[key] = { name: savedName(dl), text: bytes.toString(), bytes };
      if (await dialog.isVisible().catch(() => false)) return;
      await p.getByRole('button', { name: 'Export…' }).click();
    };
    await take(new RegExp(`^Into manuscript\\.${kind}`), kind);
    if (kind === 'docx') {
      await take(/^A report/, 'report');
      await take(/^A spreadsheet/, 'csv');
    }
    await p.evaluate(() => {
      const v = (window as any).__typeset;
      v.ui.dialog = null;
      v.contents.close();
      v.reader.close();
    });
    await expect(p.locator('.book[data-id]').first()).toBeVisible();
  }
  // Word: the readers' comments in the writer's file, on their words
  expect(out.docx.name).toBe('manuscript — with feedback.docx');
  const comments = unzipPart(out.docx.bytes, 'word/comments.xml')!;
  expect(comments).toContain('w:author="Ann"');
  expect(comments).toContain('A strong start');
  expect(unzipPart(out.docx.bytes, 'word/document.xml')!.match(/<w:commentRangeStart /g)).toHaveLength(2);
  // Markdown: CriticMarkup on the words
  expect(out.md.name).toBe('manuscript — with feedback.md');
  expect(out.md.text).toMatch(/\{==[^=]+==\}\{>>Ann: The number matters here<<\}/);
  expect(out.md.text).toMatch(/\{>>Tomas: A strong start<<\}/);
  // the report and the spreadsheet
  expect(out.report.text).toMatch(/^# Feedback on The Lantern Keeper\n/);
  expect(out.report.text).toContain('- **Tomas:** A strong start');
  expect(out.csv.text.split('\r\n')[0]).toBe('﻿Chapter,Passage,Reader,Note,Status,Place');
  expect(out.csv.text).toContain(',Ann,The number matters here,Open,');
});

test('notes for another book of the library, taken while reading, are kept for that book', async ({ page: p }) => {
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  await p.setInputFiles('input[type=file]', {
    name: 'manuscript.md',
    mimeType: 'text/markdown',
    buffer: readFileSync('../bench/fixtures/manuscript.md'),
  });
  await expect(p.locator('.toast')).toContainText('Added');
  const other = (await p.locator('.book[data-id]', { hasText: 'The Lantern Keeper' }).first().getAttribute('data-id'))!;
  await p.locator(`.book[data-id]:not([data-id="${other}"])`).first().click();
  await p.waitForFunction(() => (window as any).__typeset.reader.reading);
  const said = await p.evaluate(async id => {
    const r = (window as any).__typeset.reader;
    return r.receiveNotes(
      JSON.stringify({
        format: 'typeset-notes/1',
        book: { id, title: 'The Lantern Keeper', author: '' },
        from: { id: 'ann', name: 'Ann' },
        sent: 5,
        notes: [
          {
            id: 'a1',
            kind: 'highlight',
            key: 'x',
            s: 0,
            e: 4,
            quote: 'abcd',
            prefix: '',
            suffix: '',
            note: 'Hm',
            created: 1,
            updated: 1,
          },
        ],
      }),
    );
  }, other);
  expect(said).toBe('Notes from Ann on “The Lantern Keeper”: 1 note. Open the book to see them beside the text.');
  expect(await p.evaluate(id => Object.keys((window as any).__typeset.kv.get('fb.' + id, {})), other)).toEqual(['ann']);
  // the open book has none of them
  expect(await p.evaluate(() => (window as any).__typeset.reader.readersNotes.size)).toBe(0);
});
