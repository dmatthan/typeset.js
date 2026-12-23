/** The library: its shelves, collections, search, notebook and covers; books added, saved,
 *  backed up and removed. */
import { SAMPLE, cur, expect, savedName, settled, test, toChapterOne } from './fixtures';
import { openSample } from './app';
import { epubOf } from './epub';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

test("a book's dialog in the library: the book, its collections, its actions as one list, Done", async ({
  page: p,
}) => {
  await p.goto('/');
  await p.evaluate(() => localStorage.clear());
  await p.goto('/');
  await p.locator('.book[data-id]').first().waitFor();
  await p.locator('.more').first().click();
  const dialog = p.locator('.dialog');
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('The Man Who Was Thursday');
  await expect(dialog.getByRole('group', { name: 'Collections' })).toBeVisible();
  // its actions: one list, each a row with its glyph, removing last; Done alone at the foot
  const acts = dialog.getByRole('group', { name: 'Actions' }).getByRole('button');
  await expect(acts.first()).toHaveText('Share as a link…');
  await expect(acts.last()).toHaveText('Remove from library…');
  expect(await acts.evaluateAll(bs => bs.every(b => !!b.querySelector('svg')))).toBe(true);
  await expect(dialog.locator('.acts button')).toHaveText(['Done']);
});

test("the library notebook lists every book's entries, filters, and opens a book at one", async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  // forward a few columns and highlight a paragraph there
  for (let i = 0; i < 4; i++) {
    await p.keyboard.press('ArrowRight');
    await settled(p);
  }
  await p.keyboard.press('v');
  await p.keyboard.press('h');
  await p.keyboard.press('Escape');
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.length)).toBe(1);
  const want = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      a = r.ownNotes.list[0].ranges[0];
    return { key: a.key, quote: a.quote as string, col: r.strip.resolve({ key: a.key, off: a.s }) };
  });
  // read on, so the place the book keeps is not the entry's
  for (let i = 0; i < 5; i++) {
    await p.keyboard.press('ArrowRight');
    await settled(p);
  }
  expect(await cur(p)).not.toBe(want.col);
  await p.keyboard.press('q');
  await expect(p.locator('.shelf')).toBeVisible();
  await p.keyboard.press('n');
  const item = p.locator('.nb-item');
  await expect(item).toHaveCount(1);
  await expect(p.locator('.nb-book h2')).toContainText('Thursday');
  // the filter folds case and quotes, and every word must match
  const word = want.quote
    .split(/\s+/)
    .find(w => w.length > 5)!
    .replace(/[^\p{L}]/gu, '');
  await p.locator('.nb-filter').fill(word.toUpperCase());
  await expect(item).toHaveCount(1);
  await p.locator('.nb-filter').fill(word + ' zzzqqq');
  await expect(item).toHaveCount(0);
  await p.locator('.nb-filter').fill(word);
  await p.keyboard.press('Enter');
  // straight into the book at the entry
  await expect(p.locator('.reader')).toBeVisible();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.strip && !r.opening;
  });
  await expect(p.locator('.dialog')).toHaveCount(0);
  expect(await cur(p)).toBe(want.col);
  await expect(p.locator(`.col[data-col="${want.col}"] mark.hl`).first()).toBeVisible();
});

test("the library keeps each book's notebook and where it stands: as a mark is made, as the book closes and opens", async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  // a paragraph on the page marked: the library's copy of the notebook has it a moment later
  const { id, key } = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      ln = document.querySelector<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`)!,
      sec = r.strip.itemAt(r.cur).sec;
    return { id: r.book.id as string, key: r.book.sections[sec].blocks[+ln.dataset.b!].key as string };
  });
  const toggle = () => p.evaluate(k => (window as any).__typeset.reader.marking.toggleMark(k), key);
  const copy = () =>
    p.evaluate(id => (window as any).__typeset.kv.get('nb.' + id, null)?.items?.map((e: any) => e.kind) ?? null, id);
  await toggle();
  await expect.poll(copy).toEqual(['mark']);
  // unmarked: a notebook with nothing in it leaves no copy
  await toggle();
  await expect.poll(copy).toBeNull();
  // marked again and the book closed at once: the copy is written as it closes
  await toggle();
  await p.keyboard.press('q');
  await expect(p.locator('.shelf')).toBeVisible();
  expect(await copy()).toEqual(['mark']);
  // and the book's tile says where the reader stands in it
  await expect(p.locator('.book[data-id] .s').first()).toHaveText(/^Chapter I/);
  // a book whose copy the library does not have gets one as it opens
  await p.evaluate(id => (window as any).__typeset.kv.del('nb.' + id), id);
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => (window as any).__typeset.reader.reading);
  await expect.poll(copy).toEqual(['mark']);
  // which the library's notebook lists
  await p.keyboard.press('q');
  await expect(p.locator('.shelf')).toBeVisible();
  await p.keyboard.press('n');
  await expect(p.locator('.nb-item')).toHaveCount(1);
});

test('collections: shelves that fill themselves, a named collection, A to file a book, [ ] to switch', async ({
  page: p,
}) => {
  await p.goto('/');
  await p.evaluate(() => localStorage.clear());
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  const tabs = p.locator('.shelves [role=tab]');
  await expect(tabs).toHaveText(['All', 'Reading', 'Finished', 'Not started']);
  // the sample has never been opened
  await tabs.filter({ hasText: 'Not started' }).click();
  await expect(p.locator('.slot .book')).toHaveCount(1);
  await tabs.filter({ hasText: 'Reading' }).click();
  await expect(p.locator('.slot .book')).toHaveCount(0);
  await expect(p.locator('.none')).toBeVisible();
  // file it in a new collection from its dialog
  await tabs.filter({ hasText: 'All' }).click();
  await p.locator('.slot .book').first().focus();
  await p.keyboard.press('a');
  const dialog = p.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('New collection').fill('Essays');
  await p.keyboard.press('Enter');
  await expect(dialog.locator('.col-row')).toHaveCount(1);
  await expect(dialog.locator('.col-row input')).toBeChecked();
  // 1 takes it out again, and puts it back
  await dialog.getByRole('button', { name: /Done/ }).focus();
  await p.keyboard.press('1');
  await expect(dialog.locator('.col-row input')).not.toBeChecked();
  await p.keyboard.press('1');
  await expect(dialog.locator('.col-row input')).toBeChecked();
  await p.keyboard.press('Escape');
  await expect(tabs).toHaveText(['All', 'Reading', 'Finished', 'Not started', 'Essays']);
  // ] steps through the shelves to it; it holds the book; it is remembered
  await p.locator('.slot .book').first().focus();
  for (let i = 0; i < 4; i++) await p.keyboard.press(']');
  await expect(tabs.filter({ hasText: 'Essays' })).toHaveAttribute('aria-selected', 'true');
  await expect(p.locator('.slot .book')).toHaveCount(1);
  await p.reload();
  await expect(p.locator('.shelves [aria-selected=true]')).toHaveText('Essays');
  // renamed, then deleted: the book stays in the library
  await p.getByRole('button', { name: 'Rename or delete…' }).click();
  await p.getByRole('dialog').getByLabel('Name').fill('Long essays');
  await p.keyboard.press('Enter');
  await expect(tabs.last()).toHaveText('Long essays');
  await p.getByRole('button', { name: 'Rename or delete…' }).click();
  await p.getByRole('button', { name: 'Delete the collection' }).click();
  await expect(tabs).toHaveCount(4);
  await expect(p.locator('.shelves [aria-selected=true]')).toHaveText('All');
  await expect(p.locator('.slot .book')).toHaveCount(1);
});

test('library search: titles and authors at once, the text of every book beneath, a match opens there', async ({
  page: p,
}) => {
  test.setTimeout(120000);
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  if (!(await p.locator('.book[data-id]', { hasText: 'Art of War' }).count()))
    await p.setInputFiles('input[type=file]', '../bench/fixtures/artofwar.epub');
  await p.locator('.book[data-id]', { hasText: 'Art of War' }).waitFor({ timeout: 60000 });
  await p.keyboard.press('/');
  const field = p.getByLabel('Search the library');
  await expect(field).toBeFocused();
  // an author: the grid narrows to that book
  await field.fill('sun tzu');
  await expect(p.locator('.slot .book')).toHaveCount(1);
  await expect(p.locator('.slot .book')).toContainText('Art of War');
  // words in the text only: no title matches, the matches below, Thursday's first
  await field.fill('saffron park');
  await expect(p.locator('.slot .book')).toHaveCount(0);
  const bk = p.locator('.res .bk');
  await expect(bk.first().locator('h3')).toContainText('Thursday', { timeout: 15000 });
  // (the count as it reads: the rendered text, its source's line breaks collapsed)
  await expect.poll(() => p.locator('.res .sum').innerText()).toMatch(/\d+ match(es)? in \d+ book/);
  await expect(bk.first().locator('.hit b').first()).toHaveText(/saffron park/i);
  // the chapter it is in, named as the book names it (the search gives its parts)
  const chapter = await bk.first().locator('.hit .ch').first().innerText();
  // down to the first match, Enter: the book opens there with the search going on
  await p.keyboard.press('ArrowDown');
  await expect(bk.first().locator('.hit').first()).toBeFocused();
  await p.keyboard.press('Enter');
  await expect(p.locator('.reader')).toBeVisible();
  await expect(p.locator('.find .count')).toHaveText(/^1 of \d+$/, { timeout: 10000 });
  await expect(p.locator('.ln mark.h6')).toHaveCount(1);
  await expect(p.locator('.dialog')).toHaveCount(0);
  // the contents name the chapter the book opened in as the search did
  await p.keyboard.press('Escape');
  await p.keyboard.press('m');
  await expect(p.locator('.contents .row[aria-current="true"] .t')).toHaveText(chapter);
});

test('a file that is not a book: the library says what it is, and still opens books', async ({ page: p }) => {
  await p.goto('/');
  await p.locator('.book[data-id]').first().waitFor();
  await p.setInputFiles('input[type=file]', {
    name: 'IMG_0412.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]),
  });
  await expect(p.locator('.toast')).toHaveText('Couldn’t open IMG_0412.jpg: it is an image, not a book.');
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.strip && r.strip.layouts.size === r.book.sections.length;
  });
});

test('a large cover is kept as a thumbnail the shelf can show; covers share one frame', async ({ page: p }) => {
  await p.goto('/');
  await p.locator('.book[data-id]').first().waitFor();
  const id = await p.locator('.book[data-id]').first().getAttribute('data-id');
  // (the library's own work on the sample's cover done first: it writes it back smaller)
  await expect(p.locator('.cover.img img').first()).toBeVisible();
  // (that write is the library's own, in the background, and nothing shows it done: a time)
  await p.waitForTimeout(800);
  // a 1600 × 2400 cover, as some publishers ship them
  await p.evaluate(async id => {
    const c = document.createElement('canvas');
    c.width = 1600;
    c.height = 2400;
    const g = c.getContext('2d')!;
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `hsl(${i * 7} 60% 50%)`;
      g.fillRect((i * 97) % 1600, (i * 131) % 2400, 120, 90);
    }
    const b = await new Promise<Blob>(r => c.toBlob(x => r(x!), 'image/jpeg', 0.95));
    await (window as any).__typeset.reader.core.setCover(id, await b.arrayBuffer());
  }, id);
  await p.reload();
  await expect(p.locator('.cover.img img').first()).toBeVisible();
  await expect
    .poll(async () =>
      p.evaluate(async id => {
        const buf = await (window as any).__typeset.reader.core.cover(id);
        const bmp = await createImageBitmap(new Blob([buf]));
        return [bmp.width, bmp.height];
      }, id),
    )
    .toEqual([480, 720]);
  // every cover the same frame, a generated one with a long title among them
  await p.setInputFiles('input[type=file]', {
    name: 'long.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      'Title: The Extraordinarily Long and Winding Title of a Book Nobody Could Ever Fit on One Cover Whatever Its Size\nAuthor: Someone With a Rather Long Name Indeed\n\n' +
        'Words of a book. '.repeat(400),
    ),
  });
  await expect(p.locator('.book[data-id]')).toHaveCount(2);
  const sizes = await p.locator('.book .cover').evaluateAll(els =>
    els.map(e => {
      const r = e.getBoundingClientRect();
      return [Math.round(r.width), Math.round(r.height)];
    }),
  );
  expect(new Set(sizes.map(s => s.join('x'))).size).toBe(1);
});

test('the whole library backed up and restored into a browser with nothing in it', async ({ page: p, browser }) => {
  await openSample(p);
  await p.evaluate(() => {
    const v = (window as any).__typeset,
      r = v.reader,
      b = r.book.sections[3].blocks.find((x: any) => x.t.length > 120);
    r.ownNotes.add([{ key: b.key, s: 0, e: 40 }], 3, 'Backed up with the book.');
    v.settings.step = 6;
    v.kv.set('settings', { step: 6 });
    v.kv.set('me', { id: 'reader-one', name: 'Ann' });
    v.kv.set('vault.key', 'this-device');
  });
  await p.keyboard.press('q');
  await p.setInputFiles('input[type=file]', '../bench/fixtures/tables.epub');
  await expect(p.locator('.book[data-id]')).toHaveCount(2);
  const me = await p.evaluate(() => (window as any).__typeset.kv.get('me', null).id);
  const [dl] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('button', { name: 'Back up the library…' }).click(),
  ]);
  expect(savedName(dl)).toMatch(/^Volumen library .*\.vbackup$/);
  let file = await (await dl.createReadStream()).toArray().then(c => Buffer.concat(c));
  // what belongs to this device's sign-in is not in it; and one that says otherwise is not believed
  expect(file.subarray(0, 5).toString()).toBe('TSBK1');
  const len = file.readUInt32BE(5),
    m = JSON.parse(file.subarray(9, 9 + len).toString());
  expect(m.state['vault.key']).toBeUndefined();
  m.state['vault.key'] = 'theirs';
  const head = Buffer.from(JSON.stringify(m)),
    n = Buffer.alloc(4);
  n.writeUInt32BE(head.length);
  file = Buffer.concat([file.subarray(0, 5), n, head, file.subarray(9 + len)]);
  // another browser, nothing in it but the sample
  const ctx = await browser.newContext();
  await ctx.route('**/sample.epub', r => r.fulfill({ path: SAMPLE, contentType: 'application/epub+zip' }));
  const q = await ctx.newPage();
  await q.goto('/');
  await q.locator('.book[data-id]').first().waitFor();
  await q.evaluate(() => (window as any).__typeset.kv.set('vault.key', 'mine'));
  // (restored, the app starts again: the page's next load)
  const reloaded = q.waitForEvent('load', { timeout: 30_000 });
  await q.setInputFiles('input[type=file]', {
    name: 'Volumen library.vbackup',
    mimeType: 'application/octet-stream',
    buffer: file,
  });
  await expect(q.locator('.toast')).toContainText('Restored: 1 book added');
  await reloaded;
  await expect(q.locator('.book[data-id]')).toHaveCount(2);
  const back = await q.evaluate(() => {
    const kv = (window as any).__typeset.kv;
    const k = kv.keys('ann.')[0];
    return {
      me: kv.get('me', null)?.id,
      step: kv.get('settings', {}).step,
      note: k && kv.get(k, [])[0]?.note,
      vault: kv.get('vault.key', null),
    };
  });
  expect(back).toEqual({ me, step: 6, note: 'Backed up with the book.', vault: 'mine' });
  await ctx.close();
});

test('asked whether to remove a book, Enter does what the button it is on says', async ({ page: p }) => {
  await p.goto('/');
  const books = p.locator('.book[data-id]');
  await expect(books).toHaveCount(1);
  const ask = p.getByRole('dialog', { name: 'Remove a book' });
  await books.first().focus();
  await p.keyboard.press('x');
  await expect(ask.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await p.keyboard.press('Enter');
  await expect(ask).toHaveCount(0);
  await expect(books).toHaveCount(1);
  await p.keyboard.press('x');
  await p.keyboard.press('Tab');
  await expect(ask.getByRole('button', { name: 'Remove', exact: true })).toBeFocused();
  await p.keyboard.press('Enter');
  await expect(books).toHaveCount(0);
});

test("a book removed takes everything kept about it: place, highlights, notes, readers' feedback, collections", async ({
  page: p,
}) => {
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  await p.setInputFiles('input[type=file]', {
    name: 'manuscript.md',
    mimeType: 'text/markdown',
    buffer: readFileSync('../bench/fixtures/manuscript.md'),
  });
  await expect(p.locator('.toast')).toContainText('Added');
  const book = p.locator('.book[data-id]', { hasText: 'The Lantern Keeper' }).first();
  const id = (await book.getAttribute('data-id'))!;
  // in a collection of the reader's (read as the app starts)
  await p.evaluate(
    i => localStorage.setItem('typeset.collections', JSON.stringify([{ id: 'c1', name: 'Drafts', books: [i] }])),
    id,
  );
  await p.reload();
  await book.click();
  await p.waitForFunction(() => (window as any).__typeset.reader.reading);
  await p.evaluate(async () => {
    const r = (window as any).__typeset.reader,
      b = r.book.sections[0].blocks.find((x: any) => x.t.length > 40);
    r.ownNotes.add([{ key: b.key, s: 0, e: 12 }], 1, 'Mine');
    r.marking.toggleMark(b.key);
    await r.receiveNotes(
      JSON.stringify({
        format: 'typeset-notes/1',
        book: { id: r.book.id, title: r.book.title, author: '' },
        from: { id: 'ann', name: 'Ann' },
        sent: 5,
        notes: [
          {
            id: 'a1',
            kind: 'highlight',
            key: b.key,
            s: 0,
            e: 12,
            quote: b.t.slice(0, 12),
            prefix: '',
            suffix: b.t.slice(12, 44),
            note: 'Hm',
            created: 1,
            updated: 1,
          },
        ],
      }),
    );
  });
  await p.keyboard.press('q');
  const kept = () =>
    p.evaluate(i => {
      const kv = (window as any).__typeset.kv;
      return [
        ...kv.keys('').filter((k: string) => k.endsWith('.' + i)),
        ...(JSON.stringify(kv.get('collections', [])).includes(i) ? ['collections'] : []),
      ].sort();
    }, id);
  expect(await kept()).toEqual(expect.arrayContaining(['ann.' + id, 'fb.' + id, 'marks.' + id, 'collections']));
  await p.locator(`.book[data-id="${id}"]`).focus();
  await p.keyboard.press('x');
  await p
    .getByRole('dialog', { name: 'Remove a book' })
    .getByRole('button', { name: /^Remove/ })
    .click();
  await expect(p.locator('.toast')).toHaveText('Removed from the library.');
  expect(await kept()).toEqual([]);
});

test('a sample of some chapters saved as an EPUB holds only those, and reads back', async ({ page: p }) => {
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  await p.setInputFiles('input[type=file]', '../bench/fixtures/manuscript.docx');
  await expect(p.locator('.toast')).toContainText('Added');
  await p.locator('.book[data-id]', { hasText: 'The Lantern Keeper' }).click({ button: 'right' });
  await p.getByRole('button', { name: 'Save as EPUB…' }).click();
  const dialog = p.getByRole('dialog', { name: 'Save as EPUB' });
  await expect(dialog.getByRole('button', { name: 'Save the book' })).toBeVisible();
  await dialog.getByLabel('to').fill('1');
  const [dl] = await Promise.all([
    p.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Save the sample' }).click(),
  ]);
  expect(savedName(dl)).toBe('The Lantern Keeper — chapter 1.epub');
  const epub = await (await dl.createReadStream()).toArray().then(c => Buffer.concat(c));
  expect(epub.subarray(30, 38).toString()).toBe('mimetype');
  // read back: one chapter, the first
  await p.evaluate(() => {
    for (const k of (window as any).__typeset.kv.keys('ann.')) (window as any).__typeset.kv.del(k);
  });
  await p.setInputFiles('input[type=file]', { name: 'sample.epub', mimeType: 'application/epub+zip', buffer: epub });
  await expect(p.locator('.toast')).toContainText('Added');
  const book = p.locator('.book[data-id]', { hasText: 'The Lantern Keeper' }).first();
  await book.click();
  await p.waitForFunction(() => (window as any).__typeset.reader.reading);
  expect(await p.evaluate(() => (window as any).__typeset.reader.book.sections.map((s: any) => s.label))).toEqual([
    'Chapter One',
  ]);
});

test('what the browser has no room for is said, the rest is kept, and it is written once there is room', async ({
  page: p,
}) => {
  await p.goto('/');
  await p.locator('.book[data-id]').first().waitFor();
  const kept = () => p.evaluate(() => [localStorage.getItem('typeset.large'), localStorage.getItem('typeset.small')]);
  await p.evaluate(() => {
    const w = window as any;
    w.full = true;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (w.full && k === 'typeset.large') throw new DOMException('full', 'QuotaExceededError');
      set.call(this, k, v);
    };
    w.__typeset.kv.set('large', 'a note');
    w.__typeset.kv.set('small', 1);
  });
  await expect(p.locator('.toast')).toContainText('no room left');
  expect(await kept()).toEqual([null, '1']);
  await p.evaluate(() => {
    const w = window as any;
    w.full = false;
    w.__typeset.kv.set('small', 2);
  });
  await expect.poll(kept).toEqual(['"a note"', '2']);
});

test('adding a book asks the browser to keep the library for good', async ({ page: p }) => {
  await p.addInitScript(() => {
    (window as any).asked = 0;
    Object.defineProperty(navigator, 'storage', {
      value: {
        persisted: async () => false,
        persist: async () => {
          (window as any).asked++;
          return true;
        },
        estimate: async () => ({}),
      },
    });
  });
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  expect(await p.evaluate(() => (window as any).asked)).toBe(0); // not on opening: only once there is something of one's own
  await p.setInputFiles('input[type=file]', '../bench/fixtures/tables.epub');
  await expect(p.locator('.toast')).toContainText('Added');
  await expect.poll(() => p.evaluate(() => (window as any).asked)).toBe(1);
});

test('a book whose maker laid out its pages is added whole, and said to be read otherwise here', async ({
  page: p,
}) => {
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  const pages = ['<p>Night Fox</p>', '<p>For Ann.</p>', '<p>The fox ran.</p>', '<p>The end.</p>'];
  const add = (name: string, meta: string) =>
    p.setInputFiles('input[type=file]', {
      name: name + '.epub',
      mimeType: 'application/epub+zip',
      buffer: epubOf(name, meta, pages),
    });
  await add('Night Fox', '<meta property="rendition:layout">pre-paginated</meta>');
  await expect(p.locator('.toast')).toHaveText(
    'Added “Night Fox”. Its pages were laid out by its maker; here their pictures and words follow one another.',
  );
  await p.locator('.book[data-id]', { hasText: 'Night Fox' }).first().click();
  for (const t of ['Night Fox', 'For Ann.', 'The fox ran.', 'The end.'])
    await expect(p.locator('.col .ln', { hasText: t }).first()).toBeVisible();
});

test('the same book in two tabs: what is marked in one is not lost by marking in the other', async ({ page: a }) => {
  const mark = (p: Page, n: number, note: string) =>
    p.evaluate(
      ([n, note]) => {
        const r = (window as any).__typeset.reader;
        const b = r.book.sections[3].blocks.filter((x: any) => x.t.length > 120)[n as number];
        r.ownNotes.add([{ key: b.key, s: 0, e: 40 }], 1, note);
        r.marking.toggleMark(b.key);
      },
      [n, note],
    );
  const stored = () =>
    a.evaluate(() => {
      const id = (window as any).__typeset.reader.book.id;
      const of = (k: string) => JSON.parse(localStorage.getItem(`typeset.${k}.${id}`) ?? '[]');
      return [of('ann').map((x: any) => x.note), of('marks').length];
    });
  await openSample(a);
  await mark(a, 0, 'before');
  await expect.poll(stored).toEqual([['before'], 1]);
  const b = await a.context().newPage();
  await b.goto('/');
  await b.locator('.book[data-id]').first().click();
  await b.waitForFunction(() => (window as any).__typeset.reader.reading);
  await mark(a, 1, 'in one');
  await expect.poll(stored).toEqual([['before', 'in one'], 2]);
  await mark(b, 2, 'in the other');
  await expect.poll(stored).toEqual([['before', 'in one', 'in the other'], 3]);
  // one taken away in a tab, one written over in the other: each as it was left
  await a.evaluate(() => {
    const t = (window as any).__typeset.reader.ownNotes;
    t.remove(t.list[0].id);
  });
  await expect.poll(stored).toEqual([['in one', 'in the other'], 3]);
  await b.evaluate(() => {
    const t = (window as any).__typeset.reader.ownNotes;
    t.update(t.list[1].id, { note: 'there, again' });
  });
  await expect.poll(stored).toEqual([['in one', 'there, again'], 3]);
  // and the book opened again has all of it, in a tab that was not loaded again
  await b.keyboard.press('q');
  await b.locator('.book[data-id]').first().click();
  await b.waitForFunction(() => (window as any).__typeset.reader.reading);
  expect(await b.evaluate(() => (window as any).__typeset.reader.ownNotes.list.map((x: any) => x.note))).toEqual([
    'in one',
    'there, again',
  ]);
  await b.close();
});

test('books added in two tabs at once are both in the library', async ({ page: a }) => {
  const b = await a.context().newPage();
  for (const p of [a, b]) {
    await p.goto('/');
    await p.locator('.book[data-id]').first().waitFor();
  }
  const add = (p: Page, tab: string) =>
    p.evaluate(async tab => {
      const db = await import(/* @vite-ignore */ '/src/core/db.ts' as string);
      for (let i = 0; i < 40; i++) await db.changeList((l: any[]) => [...l, { ...l[0], id: tab + i }]);
    }, tab);
  await Promise.all([add(a, 'a'), add(b, 'b')]);
  const ids = await a.evaluate(async () => {
    const db = await import(/* @vite-ignore */ '/src/core/db.ts' as string);
    return (await db.library()).filter((e: any) => /^[ab]\d+$/.test(e.id)).length;
  });
  expect(ids).toBe(80);
  await b.close();
});

test('a shared book is kept while its link cannot be withdrawn, and goes once it can', async ({ page: p }) => {
  let online = false;
  const asked: string[] = [];
  await p.route('**/api/**', r => {
    if (!online) return r.abort();
    asked.push(r.request().method() + ' ' + new URL(r.request().url()).pathname);
    return r.fulfill({ json: { v: 1, turnstile: null, writer: { name: 'Ann' } } });
  });
  await p.goto('/');
  const book = p.locator('.book[data-id]').first();
  const id = await book.getAttribute('data-id');
  await p.evaluate(id => {
    (window as any).__typeset.kv.set('share.' + id, { id: 'the-link', key: 'k', expires: 0 });
  }, id);
  const remove = async () => {
    await book.click({ button: 'right' });
    await p.getByRole('button', { name: /^Remove from library/ }).click();
    await p
      .getByRole('dialog', { name: 'Remove a book' })
      .getByRole('button', { name: /^Remove/ })
      .click();
  };
  await remove();
  await expect(p.locator('.toast')).toContainText('The book was kept.');
  await expect(p.locator(`.book[data-id="${id}"]`)).toHaveCount(1);
  online = true;
  await remove();
  await expect(p.locator('.toast')).toHaveText('Removed from the library.');
  expect(asked).toContain('DELETE /api/shares/the-link');
});
