/** A book the page hands over, a file and not an address: one its visitor chose, or one it
 *  fetched itself or made. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './base';
import { OTHER, heardOf, hostPage, kitSite, ready } from './page';

// (the pages as they come: an embed's storage is what one of these checks; base.ts)
test.use({ motion: null });

const SAMPLE = join(process.cwd(), '../site/public/sample.epub');
const titles = async (p: Page) => (await heardOf(p, 'ready')).map((d: any) => d.title);
const at = (p: Page) =>
  p
    .frameLocator('typeset-book iframe')
    .getByRole('slider', { name: 'Place in the book' })
    .getAttribute('aria-valuetext');

for (const [where, origin] of [
  ['on the page’s own site', ''],
  ['with the reader on another site', 'http://site.test'],
])
  test(`a file the visitor chose opens over the page, ${where}; its place is kept by what is in it`, async ({
    page: p,
  }) => {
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
    await expect.poll(() => at(p)).toMatch(/\bV\b/);
    const there = await at(p);
    await p.waitForTimeout(1000); // (the place is kept a moment after the page rests)
    await visit('the same, renamed.epub');
    await expect.poll(() => at(p)).toBe(there);
  });

test('load(): a book in its box from a Blob or bytes, with a name; another in its place; then an address', async ({
  page: p,
}) => {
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
  // (the same name again, and another book)
  await load('---\ntitle: Two\n---\nThe second book.', 'one.md', true);
  await expect.poll(() => titles(p)).toEqual(['One', 'Two']);
  // moved on the page, its frame loads again: the same book
  await p.evaluate(() => document.getElementById('over')!.append(document.querySelector('typeset-book')!));
  await expect.poll(() => titles(p)).toEqual(['One', 'Two', 'Two']);
  // what is no book says so, by its name
  await p.evaluate(() => (document.querySelector('typeset-book') as any).load(new Blob([]), 'nothing.epub'));
  await expect
    .poll(async () => (await heardOf(p, 'error')).map((d: any) => d.message).join())
    .toContain('“nothing.epub”');
  // the last named is the book
  await p.evaluate(() => document.querySelector('typeset-book')!.setAttribute('src', '/books/meditations.epub'));
  await expect.poll(() => titles(p)).toEqual(['One', 'Two', 'Two', 'Meditations']);
  // an address is not a file
  const no = await p.evaluate(() => {
    try {
      (document.querySelector('typeset-book') as any).load('/books/meditations.epub');
    } catch (e) {
      return (e as Error).message;
    }
  });
  expect(no).toMatch(/File, a Blob or an ArrayBuffer.*src/);
});
