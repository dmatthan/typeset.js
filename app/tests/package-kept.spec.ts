/** Tests what the reader keeps between visits for a book with `remember`, and that a book without
 *  it is not kept. */
import type { Page } from '@playwright/test';
import { expect, test } from './base';
import { hostPage, ready } from './page';

// No setting is stored before the page loads (base.ts).
test.use({ motion: null });

/** The ids of the books in this site's storage. */
const kept = (p: Page) =>
  p.evaluate(async () => {
    const req = indexedDB.open('typeset');
    const d: IDBDatabase = await new Promise(r => (req.onsuccess = () => r(req.result)));
    const got = d.transaction(['meta', 'books']).objectStore('meta').get('library');
    await new Promise(r => (got.onsuccess = r));
    d.close();
    return (got.result ?? []).map((e: any) => e.id as string);
  });

test("when its author has changed a book, the user's place and bookmark are kept", async ({ page: p }) => {
  const para = (i: number) =>
    `Paragraph ${i} of the story, which has words of its own to be known by, ${i * 7919}. `.repeat(4);
  const book = (more: string) => `# One\n\n${more}${Array.from({ length: 60 }, (_, i) => para(i)).join('\n\n')}\n`;
  let text = book('');
  await p.route('**/books/story.md', r =>
    r.fulfill({ body: text, contentType: 'text/markdown', headers: { etag: `"${text.length}"` } }),
  );
  const body = '<typeset-book src="/books/story.md" remember style="height: 500px"></typeset-book>';
  await hostPage(p, body);
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  const slider = f.getByRole('slider', { name: 'Place in the book' });
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.5 }));
  await expect(slider).not.toHaveAttribute('aria-valuetext', /^Page [12] /);
  await f.locator('.stage').press('b');
  /** The paragraphs that begin on the page in view. */
  const seen = () =>
    f.locator('.ln').evaluateAll(ls => {
      const seen = ls.filter(l => l.getBoundingClientRect().left > 0 && l.getBoundingClientRect().left < innerWidth);
      return [
        ...seen
          .map(l => l.textContent)
          .join(' ')
          .matchAll(/Paragraph (\d+)/g),
      ].map(m => Number(m[1]));
    });
  const was = (await seen())[0];
  expect(was).toBeGreaterThan(10);
  const own = (k: string) =>
    p.evaluate(
      k =>
        Object.entries(localStorage)
          .filter(([n]) => n.startsWith('typeset.' + k))
          .map(([, v]) => JSON.parse(v)),
      k,
    );
  await expect.poll(() => own('bm.')).toHaveLength(1);
  await expect.poll(() => own('pos.')).toHaveLength(1);
  text = book('A new beginning, which the author added later on.\n\n'.repeat(3));
  await p.goto('about:blank');
  await hostPage(p, body);
  await ready(p);
  // The page in view has the same paragraph as before, or the one next to it.
  await expect.poll(async () => (await seen()).some(n => Math.abs(n - was) <= 1), { timeout: 10000 }).toBe(true);
  // There is one book and one bookmark. Nothing is kept twice for the earlier text.
  expect(await kept(p)).toHaveLength(1);
  expect((await own('bm.')).flat()).toHaveLength(1);
});

test('a book stored by an earlier version is imported again, and its place is kept', async ({ page: p }) => {
  const body = '<typeset-book src="/books/meditations.epub" remember style="height: 500px"></typeset-book>';
  await hostPage(p, body);
  await ready(p);
  const f = p.frameLocator('typeset-book iframe');
  await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ at: 0.5 }));
  await expect(f.getByRole('slider', { name: 'Place in the book' })).not.toHaveAttribute(
    'aria-valuetext',
    /^Page [12] /,
  );
  const place = () =>
    p.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('typeset.pos.'))?.[1] ?? '');
  await expect.poll(place).toContain('key');
  const was = await place();
  // Returns the version of the importer that the stored book was read with. With `to`, that version
  // is stored instead, as an earlier reader would have left it.
  const importer = (to?: number) =>
    p.evaluate(
      to =>
        new Promise<number>((done, no) => {
          const open = indexedDB.open('typeset');
          open.onerror = () => no(open.error);
          open.onsuccess = () => {
            const s = open.result.transaction('meta', 'readwrite').objectStore('meta');
            const got = s.get('library');
            got.onsuccess = () => {
              const [e] = got.result;
              if (to !== undefined) s.put([{ ...e, importer: to }], 'library');
              s.transaction.oncomplete = () => (open.result.close(), done(e.importer));
            };
          };
        }),
      to,
    );
  const now = await importer(1);
  expect(now).toBeGreaterThan(1);
  await p.goto('about:blank');
  await hostPage(p, body);
  await ready(p);
  await expect.poll(() => importer()).toBe(now);
  expect(await place()).toBe(was);
  expect(await kept(p)).toHaveLength(1);
});

test('a book opened without remember does not stay in the storage', async ({ page: p }) => {
  const open = async (src: string, more = '') => {
    await hostPage(p, `<typeset-book src="/books/${src}.epub" ${more} style="height: 460px"></typeset-book>`);
    await ready(p);
  };
  await open('tables');
  const [tables] = await kept(p);
  // Two days later.
  await p.addInitScript(() => {
    const now = Date.now;
    Date.now = () => now() + 2 * 86_400_000;
  });
  await open('meditations', 'remember');
  await expect.poll(() => kept(p)).not.toContain(tables);
  const [meditations, ...others] = await kept(p);
  expect(others).toEqual([]);
  await p.addInitScript(() => {
    const now = Date.now;
    Date.now = () => now() + 2 * 86_400_000;
  });
  // A remembered book stays, even when a page without `remember` opens it.
  await open('meditations');
  await open('tables');
  await expect.poll(() => kept(p)).toEqual([meditations, tables]);
});
