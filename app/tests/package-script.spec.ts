/** What a page's own script is told and may ask, for an interface of its own (`ui="none"`). */
import type { Page } from '@playwright/test';
import { expect, test } from './base';
import { heardOf, hostPage, ready } from './page';

test.use({ motion: null });

const show = async (p: Page, attrs = 'ui="none"') => {
  await hostPage(p, `<typeset-book src="/books/meditations.epub" ${attrs} style="height: 560px"></typeset-book>`);
  await ready(p);
};
const call = (p: Page, name: string, arg: unknown) =>
  p.evaluate(([n, a]) => (document.querySelector('typeset-book') as any)[n as string](a), [name, arg] as const);
const where = (p: Page) => heardOf(p, 'progress').then(a => a.at(-1));

test('the contents, and where the reader is, in the same words', async ({ page: p }) => {
  await show(p);
  const [{ chapters, contents }] = await heardOf(p, 'ready');
  expect(contents.length).toBeGreaterThanOrEqual(chapters);
  expect(contents.map((c: any) => c.section)).toEqual(contents.map((_: unknown, i: number) => i + 1));
  expect(contents.filter((c: any) => c.chapter).map((c: any) => c.chapter)).toEqual(
    Array.from({ length: chapters }, (_, i) => i + 1),
  );
  expect(contents.every((c: any) => typeof c.title === 'string' && c.title)).toBe(true);
  // the title page is no part of it
  await expect.poll(() => where(p)).toMatchObject({ page: 1, section: null, chapter: null, title: null });
  // an entry as it is given, one that is no chapter
  const front = contents.find((c: any) => !c.chapter);
  await call(p, 'goTo', front);
  await expect.poll(() => where(p)).toMatchObject(front);
  // each kind of place, told as the contents have it
  const third = contents.find((c: any) => c.chapter === 3);
  await call(p, 'goTo', { chapter: 3 });
  await expect.poll(() => where(p)).toMatchObject(third);
  const there = await where(p);
  await call(p, 'goTo', { section: 1 });
  await expect.poll(() => where(p)).toMatchObject(contents[0]);
  await call(p, 'goTo', { section: third.section });
  await expect.poll(() => where(p)).toEqual(there);
  // a page on, told as a page on
  await p.evaluate(() => (document.querySelector('typeset-book') as any).next());
  await expect.poll(() => where(p).then(w => w.page)).toBeGreaterThan(there.page);
  // the end is the last page; none there is, nowhere
  await call(p, 'goTo', { at: 1 });
  await expect.poll(() => where(p).then(w => w.at)).toBe(1);
  const end = await where(p);
  expect(end.page).toBeLessThanOrEqual(end.pages);
  await call(p, 'goTo', { section: 999 });
  await call(p, 'goTo', { section: 0 });
  await p.waitForTimeout(600);
  expect(await where(p)).toEqual(end);
  // the window narrower: other pages, told without a turn
  await p.locator('typeset-book').evaluate(b => ((b as HTMLElement).style.width = '340px'));
  await expect.poll(() => where(p).then(w => w.pages)).not.toBe(end.pages);
});

test('find: what is found, marked in the book and gone to; asked again, the last answer stands', async ({
  page: p,
}) => {
  await show(p);
  const f = p.frameLocator('typeset-book iframe');
  const found: any = await call(p, 'find', 'Rusticus');
  expect(found.total).toBeGreaterThan(1);
  expect(found.results).toHaveLength(found.total);
  expect(found.results.map((r: any) => r.result)).toEqual(found.results.map((_: unknown, i: number) => i + 1));
  const [{ contents }] = await heardOf(p, 'ready');
  for (const r of found.results) {
    expect(r.match).toMatch(/rusticus/i);
    expect(contents).toContainEqual({ section: r.section, chapter: r.chapter, title: r.title });
  }
  // words that are not found as a phrase: every match of each word is counted
  const words: any = await call(p, 'find', 'Rusticus from');
  expect(words.results.length).toBeGreaterThan(1);
  expect(words.total).toBe(words.results.length);
  expect(new Set(words.results.map((r: any) => r.match.toLowerCase())).size).toBeGreaterThan(1);
  await call(p, 'find', 'Rusticus');
  // gone to: its part of the book, its words marked there
  const last = found.results.at(-1);
  await call(p, 'goTo', { result: last.result });
  await expect.poll(() => where(p)).toMatchObject({ section: last.section });
  await expect(f.locator('.col mark.h6').filter({ hasText: /rusticus/i })).toBeInViewport();
  await expect(f.getByRole('searchbox')).toHaveCount(0);
  const there = await where(p);
  await call(p, 'goTo', { result: found.total + 1 });
  // two at once: each its own
  const two: any = await p.evaluate(() => {
    const b = document.querySelector('typeset-book') as any;
    return Promise.all([b.find('virtue'), b.find('Rusticus')]);
  });
  expect(two[1].total).toBe(found.total);
  expect(two[0].results.every((r: any) => /virtue/i.test(r.match))).toBe(true);
  // nothing asked, nothing marked
  expect(await call(p, 'find', '')).toEqual({ total: 0, results: [] });
  expect(await where(p)).toEqual(there);
  // the book opened again: what was asked of the one before is answered, one way or the other
  const gone = await p.evaluate(() => {
    const b = document.querySelector('typeset-book') as any;
    const asked = b.find('virtue').then(
      () => 'answered',
      (e: Error) => e.message,
    );
    b.setAttribute('chapters', '2');
    return asked;
  });
  expect(gone).toMatch(/reopened or removed/);
});

test('find gives the first 1000 matches and the number of all', async ({ page: p }) => {
  await show(p);
  const { total, results }: any = await call(p, 'find', 'the');
  expect(total).toBeGreaterThan(1000);
  expect(results).toHaveLength(1000);
});

test('before typeset-ready, methods that need an open book throw or reject', async ({ page: p }) => {
  await hostPage(p, '<typeset-book style="height: 560px"></typeset-book>');
  const said = await p.evaluate(async () => {
    const b = document.querySelector('typeset-book') as any;
    const of = async (run: () => unknown) => {
      try {
        const answer = run();
        return answer instanceof Promise ? await answer.then(String, (e: Error) => `rejects: ${e.message}`) : 'nothing';
      } catch (e) {
        return `throws: ${(e as Error).message}`;
      }
    };
    return [await of(() => b.next()), await of(() => b.goTo({ chapter: 2 })), await of(() => b.find('virtue'))];
  });
  const why = 'The book is not open yet. Wait for the typeset-ready event.';
  expect(said).toEqual([`throws: ${why}`, `throws: ${why}`, `rejects: ${why}`]);
});

test('with `chapters`, goTo and the events count from the first chapter shown', async ({ page: p }) => {
  await show(p);
  const [whole] = await heardOf(p, 'ready');
  const title = (n: number) => whole.contents.find((c: any) => c.chapter === n).title;
  await show(p, 'ui="none" chapters="3-4" start="2"');
  const [part] = await heardOf(p, 'ready');
  expect(part.chapters).toBe(2);
  expect(part.contents.map((c: any) => c.title)).toEqual([title(3), title(4)]);
  await expect.poll(() => where(p)).toMatchObject({ chapter: 2, title: title(4) });
  await call(p, 'goTo', { chapter: 1 });
  await expect.poll(() => where(p)).toMatchObject({ chapter: 1, title: title(3) });
});

test('a place kept as a CFI is come back to, whatever the type; a stretch by its beginning', async ({ page: p }) => {
  // the lines in view, less their spaces and hyphens, which go as the lines break
  const lines = () =>
    p
      .frameLocator('typeset-book iframe')
      .locator('.ln[data-b]')
      .evaluateAll(all =>
        all
          .map(l => ({ x: l.getBoundingClientRect(), words: l.textContent!.replace(/[\s-]/g, '') }))
          .filter(({ x }) => x.left >= 0 && x.right <= innerWidth)
          .map(({ words }) => words),
      );
  await show(p);
  await expect.poll(() => where(p)).toMatchObject({ page: 1, cfi: null });
  await call(p, 'goTo', { at: 0.6 });
  await expect.poll(() => where(p).then(w => w.cfi)).toMatch(/^epubcfi\(\/6\/\d+.*!\/4\/.*:\d+\)$/);
  const { cfi, at } = await where(p);
  const [first] = await lines();
  await call(p, 'goTo', { at: 0 });
  await expect.poll(() => where(p).then(w => w.cfi)).toBeNull();
  await call(p, 'goTo', { cfi });
  await expect.poll(() => where(p)).toMatchObject({ cfi, at });
  // opened there, in larger type
  await show(p, `ui="none" size="5" start="${cfi}"`);
  await expect.poll(async () => (await lines()).join('')).toContain(first.slice(0, 12));
  // (told a moment after it is drawn)
  await expect.poll(() => where(p)).toBeTruthy();
  // a stretch, and what is no place in it, said to the page's author
  const stretch = cfi.replace(/(\/\d+):\d+\)$/, ',$1:0,$1:9)');
  await call(p, 'goTo', { at: 0 });
  await expect.poll(() => where(p).then(w => w.cfi)).toBeNull();
  await call(p, 'goTo', { cfi: stretch });
  await expect.poll(() => where(p).then(w => w.cfi)).not.toBeNull();
  const said = p.waitForEvent('console', m => m.type() === 'warning');
  await call(p, 'goTo', { cfi: 'epubcfi(nowhere)' });
  expect((await said).text()).toContain('epubcfi(nowhere)');
});

test("highlights: what is selected is told, and highlighted, changed, listed, gone to and removed by the page's asking", async ({
  page: p,
}) => {
  await show(p, 'ui="none" start="2" remember');
  await p.evaluate(() => {
    (window as any).told = [];
    for (const t of ['select', 'highlights'])
      addEventListener('typeset-' + t, e => (window as any).told.push([t, (e as CustomEvent).detail]));
  });
  const told = (t: string) =>
    p.evaluate(t => (window as any).told.filter((x: any) => x[0] === t).map((x: any) => x[1]), t);
  const f = p.frameLocator('typeset-book iframe');
  expect(await call(p, 'highlights', undefined)).toEqual([]);
  expect(await call(p, 'highlight', {})).toBeNull();
  // a word in view, as a mouse selects it
  await expect.poll(() => where(p).then(w => w?.chapter)).toBe(2);
  const at = await where(p);
  const word = await f.locator('.reader').evaluate(el => {
    for (const l of el.querySelectorAll('.col .ln[data-b]')) {
      const texts = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
      for (let t; (t = texts.nextNode());) {
        const found = /[a-z]{6,}/.exec(t.nodeValue!);
        if (!found) continue;
        const range = document.createRange();
        range.setStart(t, found.index);
        range.setEnd(t, found.index + found[0].length);
        const r = range.getBoundingClientRect();
        if (r.left >= 0 && r.right <= innerWidth) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
    }
    return null;
  });
  const box = (await p.locator('typeset-book').boundingBox())!;
  await p.mouse.dblclick(box.x + word!.x, box.y + word!.y);
  await expect.poll(() => told('select').then(a => a.at(-1)?.text)).toMatch(/^\S+$/);
  const chosen = (await told('select')).at(-1);
  expect(chosen).toMatchObject({ section: at.section, chapter: 2, title: at.title });
  const made: any = await call(p, 'highlight', { color: 'green', note: 'Mine' });
  expect(made).toMatchObject({ ...chosen, highlight: expect.any(String), color: 'green', note: 'Mine' });
  await expect(f.locator('.col mark.h2')).toHaveText(chosen.text);
  // the selection is over, and the page knows it, and of the highlight
  await expect.poll(() => told('select').then(a => a.at(-1)?.text)).toBe('');
  await expect.poll(() => told('highlights').then(a => a.at(-1))).toEqual({ highlights: [made] });
  // changed
  const change = (id: string, as: object) =>
    p.evaluate(([id, as]) => (document.querySelector('typeset-book') as any).changeHighlight(id, as), [
      id,
      as,
    ] as const);
  expect(await change(made.highlight, { color: 'pink' })).toEqual({ ...made, color: 'pink' });
  await expect(f.locator('.col mark.h4')).toHaveText(chosen.text);
  expect(await change('none', { color: 'pink' })).toBeNull();
  await expect(change(made.highlight, { color: 'red' })).rejects.toThrow(/yellow, green, blue or pink/);
  // left, and gone back to
  await call(p, 'goTo', { at: 0.9 });
  await expect.poll(() => where(p).then(w => w.at)).toBeGreaterThan(0.8);
  await call(p, 'goTo', { highlight: made.highlight });
  await expect(f.locator('.col mark.h4')).toBeInViewport();
  // kept with the book, and removed
  await show(p, 'ui="none" start="2" remember');
  expect(await call(p, 'highlights', undefined)).toEqual([{ ...made, color: 'pink' }]);
  await call(p, 'removeHighlight', made.highlight);
  expect(await call(p, 'highlights', undefined)).toEqual([]);
  await expect(f.locator('.col mark')).toHaveCount(0);
});

test('in a Markdown book, places and highlights have no CFI', async ({ page: p }) => {
  await hostPage(p, '<typeset-book style="height: 560px"></typeset-book>');
  await p.evaluate(() => {
    const file = new Blob(['# One\n\nThe first words.\n\n# Two\n\nThe second words.']);
    (document.querySelector('typeset-book') as any).load(file, 'notes.md');
  });
  await ready(p);
  await call(p, 'goTo', { chapter: 2 });
  await expect.poll(() => where(p)).toMatchObject({ title: 'Two', cfi: null });
  // A short text without `before` and `after` is found if it occurs once in the book.
  const [kept]: any = await call(p, 'setHighlights', [{ text: 'second words' }]);
  expect(kept).toMatchObject({ text: 'second words', title: 'Two', before: 'The ', after: '.', cfi: null });
});

test('highlights the page kept are put back, by their CFIs or their words, and one pressed is told', async ({
  page: p,
}) => {
  const opened = async (src: string, attrs: string) => {
    await hostPage(p, `<typeset-book src="${src}" ui="none" ${attrs} style="height: 560px"></typeset-book>`);
    await ready(p);
  };
  const marks = p.frameLocator('typeset-book iframe').locator('.col mark.hl');
  await opened('/books/meditations.epub', '');
  // as little as the words found, which are short
  const found: any = await call(p, 'find', 'reverence');
  const results = found.results.filter((r: any) => /^\W/.test(r.after));
  await call(p, 'find', '');
  const some = [
    { ...results[1], text: results[1].match, note: 'Second' },
    { ...results[0], text: results[0].match, color: 'blue' },
  ];
  const made: any = await call(p, 'setHighlights', some);
  expect(made).toMatchObject([
    { text: results[0].match, section: results[0].section, color: 'blue', note: '' },
    { text: results[1].match, section: results[1].section, color: 'yellow', note: 'Second' },
  ]);
  expect(made[0].cfi).toMatch(/^epubcfi\(/);
  // elsewhere, later: the same, whatever they are found by; and twice over is once
  const gone = { highlight: 'gone', text: 'words this book has never had in it', note: 'Mine' };
  await opened('/books/meditations.epub', 'size="4"');
  const nowhere = { ...gone, section: null, cfi: null };
  expect(await call(p, 'setHighlights', [gone, ...made])).toMatchObject([...made, nowhere]);
  await expect.poll(() => heardOf(p, 'highlights').then(a => a.length)).toBe(1);
  await call(p, 'setHighlights', [gone, ...made]);
  const bare = made.map(({ highlight, cfi, color, note }: any) => ({ highlight, cfi, color, note }));
  expect(await call(p, 'setHighlights', bare)).toEqual(made);
  const worded = made.map(({ cfi: _, ...h }: any) => h);
  expect(await call(p, 'setHighlights', worded)).toEqual(made);
  // pressed, with no menu of the reader's own
  await call(p, 'goTo', { highlight: made[0].highlight });
  await expect(marks.first()).toBeInViewport();
  await marks.first().click();
  await expect.poll(() => heardOf(p, 'press')).toEqual([made[0]]);
  await expect(p.frameLocator('typeset-book iframe').locator('.chip-pop')).toHaveCount(0);
  // the dot of one with a note, the same; and the book turns after it
  await call(p, 'goTo', { highlight: made[1].highlight });
  const dot = p.frameLocator('typeset-book iframe').locator('.col .nd').first();
  await expect(dot).toBeInViewport();
  await dot.click();
  await expect.poll(() => heardOf(p, 'press')).toEqual([made[0], made[1]]);
  // The event for the page of the second highlight comes 250 ms after the turn to it.
  await expect.poll(() => where(p)).toMatchObject({ section: made[1].section });
  const { at } = await where(p);
  await p.locator('typeset-book').evaluate((b: any) => b.next());
  await expect.poll(() => where(p).then(w => w.at)).toBeGreaterThan(at);
  // none
  expect(await call(p, 'setHighlights', [])).toEqual([]);
  await expect(marks).toHaveCount(0);
});
