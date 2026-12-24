/** What a book with `remember` keeps between visits, and what one without it does not. */
import type { Page } from '@playwright/test';
import { expect, test } from './base';
import { hostPage, ready } from './page';

// (the storage as a visitor's: base.ts)
test.use({ motion: null });

/** The books kept in this site's storage: their ids. */
const kept = (p: Page) =>
  p.evaluate(async () => {
    const req = indexedDB.open('typeset');
    const d: IDBDatabase = await new Promise(r => (req.onsuccess = () => r(req.result)));
    const got = d.transaction(['meta', 'books']).objectStore('meta').get('library');
    await new Promise(r => (got.onsuccess = r));
    d.close();
    return (got.result ?? []).map((e: any) => e.id as string);
  });

test('a book its author changed: a reader who is remembered keeps their place, highlights and bookmarks', async ({
  page: p,
}) => {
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
  // (the page begins with the same words, or has them further down)
  await expect.poll(async () => (await seen()).some(n => Math.abs(n - was) <= 1), { timeout: 10000 }).toBe(true);
  // (one book, one bookmark: what was kept of the earlier text is not kept twice)
  expect(await kept(p)).toHaveLength(1);
  expect((await own('bm.')).flat()).toHaveLength(1);
});

test('a remembered book read by an earlier version of the reader is read again, its place and marks kept', async ({
  page: p,
}) => {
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
  // (as a version before this one left it)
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

test('a book on a page that does not remember its reader is not kept for good', async ({ page: p }) => {
  const open = async (src: string, more = '') => {
    await hostPage(p, `<typeset-book src="/books/${src}.epub" ${more} style="height: 460px"></typeset-book>`);
    await ready(p);
  };
  await open('tables');
  const [tables] = await kept(p);
  // two days later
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
  // (a remembered one is, though it is read again on a page that does not)
  await open('meditations');
  await open('tables');
  await expect.poll(() => kept(p)).toEqual([meditations, tables]);
});
