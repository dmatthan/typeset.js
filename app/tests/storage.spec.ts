/** What the reader keeps in the browser: with no room for all of it, and with the same site
 *  open in two tabs. */
import { type Page } from '@playwright/test';
import { comeBack, expect, openSample, test, toChapterOne } from './fixtures';

test('what the browser has no room for costs nothing else, and is written once there is room', async ({ page: p }) => {
  await openSample(p);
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
  await expect.poll(kept).toEqual([null, '1']);
  await p.evaluate(() => {
    const w = window as any;
    w.full = false;
    w.__typeset.kv.set('small', 2);
  });
  await expect.poll(kept).toEqual(['"a note"', '2']);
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
  await openSample(b);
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
  // and the book opened again has all of it
  await comeBack(b);
  expect(await b.evaluate(() => (window as any).__typeset.reader.ownNotes.list.map((x: any) => x.note))).toEqual([
    'in one',
    'there, again',
  ]);
  await b.close();
});

test('books kept from two tabs at once are both kept', async ({ page: a }) => {
  const b = await a.context().newPage();
  for (const p of [a, b]) await openSample(p);
  const add = (p: Page, tab: string) =>
    p.evaluate(async tab => {
      const db = await import(/* @vite-ignore */ '/src/core/db.ts' as string);
      for (let i = 0; i < 40; i++) await db.changeList((l: any[]) => [...l, { ...l[0], id: tab + i }]);
    }, tab);
  await Promise.all([add(a, 'a'), add(b, 'b')]);
  const ids = await a.evaluate(async () => {
    const db = await import(/* @vite-ignore */ '/src/core/db.ts' as string);
    return (await db.kept()).filter((e: any) => /^[ab]\d+$/.test(e.id)).length;
  });
  expect(ids).toBe(80);
  await b.close();
});

test('a book the browser will not keep is read all the same, and said to the page’s author', async ({ page: p }) => {
  const said: string[] = [];
  p.on('console', m => said.push(m.text()));
  // (its engine's storage full, as it writes the book)
  await p.route(/\/core\/worker\.ts/, async r => {
    const got = await r.fetch();
    const full = `IDBObjectStore.prototype.put = () => { throw new DOMException('no room', 'QuotaExceededError'); };`;
    await r.fulfill({ response: got, body: `${await got.text()}\n${full}` });
  });
  await openSample(p);
  await toChapterOne(p);
  await expect.poll(() => said.filter(t => /could not be kept in this browser \(no room\)/.test(t)).length).toBe(1);
  expect(await p.evaluate(() => (window as any).__typeset.reader.core.kept())).toEqual([]);
});
