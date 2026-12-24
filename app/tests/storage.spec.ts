/** What the reader keeps in the browser: with no room for all of it, and with the same site
 *  open in two tabs. */
import type { Page } from '@playwright/test';
import { comeBack, expect, openFile, openSample, test, toChapterOne } from './fixtures';

const BEAGLE = new URL('../../bench/fixtures/beagle.epub', import.meta.url).pathname;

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
      },
      [n, note],
    );
  const stored = () =>
    a.evaluate(() => {
      const id = (window as any).__typeset.reader.book.id;
      return JSON.parse(localStorage.getItem(`typeset.ann.${id}`) ?? '[]').map((x: any) => x.note);
    });
  await openSample(a);
  await mark(a, 0, 'before');
  await expect.poll(stored).toEqual(['before']);
  const b = await a.context().newPage();
  await openSample(b);
  await mark(a, 1, 'in one');
  await expect.poll(stored).toEqual(['before', 'in one']);
  await mark(b, 2, 'in the other');
  await expect.poll(stored).toEqual(['before', 'in one', 'in the other']);
  // one taken away in a tab, one written over in the other: each as it was left
  await a.evaluate(() => {
    const t = (window as any).__typeset.reader.ownNotes;
    t.remove(t.list[0].id);
  });
  await expect.poll(stored).toEqual(['in one', 'in the other']);
  await b.evaluate(() => {
    const t = (window as any).__typeset.reader.ownNotes;
    t.update(t.list[1].id, { note: 'there, again' });
  });
  await expect.poll(stored).toEqual(['in one', 'there, again']);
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
      const [k] = await db.kept();
      for (let i = 0; i < 40; i++) await db.keep({ kept: { ...k, id: tab + i }, saved: new Uint8Array(1), images: [] });
    }, tab);
  await Promise.all([add(a, 'a'), add(b, 'b')]);
  const ids = await a.evaluate(async () => {
    const db = await import(/* @vite-ignore */ '/src/core/db.ts' as string);
    return (await db.kept()).filter((e: any) => /^[ab]\d+$/.test(e.id)).length;
  });
  expect(ids).toBe(80);
  await b.close();
});

for (const [how, refuse, why] of [
  [
    'has no room for',
    () => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException('no room', 'QuotaExceededError');
      };
    },
    'no room',
  ],
  [
    // (site data blocked, as Chrome and Firefox do it in a frame of another site's)
    'may not store',
    () => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('denied', 'SecurityError');
        },
      });
      IDBFactory.prototype.open = () => {
        throw new DOMException('denied', 'SecurityError');
      };
    },
    'denied',
  ],
] as const)
  test(`a book the browser ${how} is read all the same, its pictures shown, and its page's author told`, async ({
    page: p,
  }) => {
    const said: string[] = [];
    p.on('console', m => said.push(m.text()));
    await p.addInitScript(refuse);
    await openFile(p, BEAGLE);
    await expect.poll(() => said.filter(t => t.includes(`could not store the book (${why})`)).length).toBe(1);
    const at = await p.evaluate(async () => {
      const R = (window as any).__typeset.reader;
      await R.whole;
      const sec = R.book.sections.findIndex((s: any) => s.blocks.some((b: any) => b.img !== undefined));
      const block = R.book.sections[sec].blocks.find((b: any) => b.img !== undefined);
      await R.travelTo(R.strip.resolve({ key: block.key, off: 0 }));
      return { kept: await R.core.kept(), img: block.img };
    });
    expect(at.kept).toEqual([]);
    const shown = () =>
      p
        .locator(`.col img[data-i="${at.img}"]`)
        .first()
        .evaluate(im => (im as HTMLImageElement).naturalWidth);
    await expect.poll(shown).toBeGreaterThan(0);
    // the engine started again has the book from the page
    const after = await p.evaluate(async () => {
      const R = (window as any).__typeset.reader;
      await R.core.faultForTest().catch(() => {});
      return R.core.layout(R.book.id, [1], R.appearance.params(R.M), [['Literata', 'Literata.ttf']]).then(
        () => 'ok',
        (e: Error) => e.message,
      );
    });
    expect(after).toBe('ok');
  });

test('the place is saved when the window is hidden, before any timer runs', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const { saved, at } = await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    r.jump(r.cur + 3);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    return { saved: localStorage.getItem(`typeset.pos.${r.book.id}`), at: JSON.stringify(r.strip.anchorAt(r.cur)) };
  });
  expect(saved).toBe(at);
});
