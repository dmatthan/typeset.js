/** Tests a book that the page gives as a file instead of an address: one that its visitor chose, or
 *  one that the page fetched or made. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './base';
import { OTHER, heardOf, hostPage, kitSite, place, ready } from './page';

// No setting is stored before the page loads (base.ts).
test.use({ motion: null });

const SAMPLE = join(process.cwd(), '../site/public/sample.epub');
const titles = async (p: Page) => (await heardOf(p, 'ready')).map((d: any) => d.title);

for (const [where, origin] of [
  ['on the page’s own site', ''],
  ['with the reader on another site', 'http://site.test'],
])
  test(`a chosen file opens ${where}, and its place is kept by its content`, async ({ page: p }) => {
    await kitSite(p);
    const visit = async (name: string) => {
      await hostPage(p, '<input type="file" id="f">', origin);
      await p.evaluate(
        async script => {
          const { open } = await import(script);
          const f = document.getElementById('f') as HTMLInputElement;
          f.onchange = () => open({ src: f.files![0], remember: true });
        },
        `${origin && OTHER}/typeset/typeset.js`,
      );
      await p.locator('#f').setInputFiles({ name, mimeType: 'application/epub+zip', buffer: readFileSync(SAMPLE) });
      await ready(p);
    };
    await visit('sample.epub');
    expect(await titles(p)).toEqual(['Meditations']);
    await p.evaluate(() => (document.querySelector('typeset-book') as any).goTo({ chapter: 5 }));
    await expect.poll(() => place(p)).toMatch(/\bV\b/);
    const there = await place(p);
    await visit('the same, renamed.epub');
    await expect.poll(() => place(p)).toBe(there);
  });

test('load() opens a Blob or bytes under a name, in place of the last book', async ({ page: p }) => {
  await hostPage(p, '<typeset-book style="height: 560px; width: 640px"></typeset-book><div id="over"></div>');
  const load = (text: string, name?: string, bytes = false) =>
    p.evaluate(
      ([text, name, bytes]) => {
        const book = document.querySelector('typeset-book') as any;
        const blob = new Blob([text as string]);
        return bytes ? blob.arrayBuffer().then(b => book.load(b, name)) : book.load(blob, name);
      },
      [text, name, bytes] as const,
    );
  await load('---\ntitle: One\n---\nThe *first* book.', 'one.md');
  await expect.poll(() => titles(p)).toEqual(['One']);
  await expect(p.frameLocator('typeset-book iframe').locator('.track')).toContainText('The first book.');
  // The same name with another book.
  await load('---\ntitle: Two\n---\nThe second book.', 'one.md', true);
  await expect.poll(() => titles(p)).toEqual(['One', 'Two']);
  // When the element is moved on the page, its frame loads again and shows the same book.
  await p.evaluate(() => document.getElementById('over')!.append(document.querySelector('typeset-book')!));
  await expect.poll(() => titles(p)).toEqual(['One', 'Two', 'Two']);
  // A file that is not a book gives an error with the file's name.
  await p.evaluate(() => (document.querySelector('typeset-book') as any).load(new Blob([]), 'nothing.epub'));
  await expect
    .poll(async () => (await heardOf(p, 'error')).map((d: any) => d.message).join())
    .toContain('“nothing.epub”');
  // A `src` that is set later replaces the file.
  await p.evaluate(() => document.querySelector('typeset-book')!.setAttribute('src', '/books/meditations.epub'));
  await expect.poll(() => titles(p)).toEqual(['One', 'Two', 'Two', 'Meditations']);
  // load() does not take an address.
  const no = await p.evaluate(() => {
    try {
      (document.querySelector('typeset-book') as any).load('/books/meditations.epub');
    } catch (e) {
      return (e as Error).message;
    }
  });
  expect(no).toMatch(/File, a Blob or an ArrayBuffer.*src/);
});
