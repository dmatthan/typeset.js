import { type BrowserContext, type Download, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { test as base, expect } from './base';

/** The tests read a book whose text they know (The Man Who Was Thursday), served as
 *  /sample.epub in every page they open (a context of a test's own asks for it: `withSample`). */
export const SAMPLE = new URL('../../bench/fixtures/thursday.epub', import.meta.url).pathname;
export const withSample = (c: BrowserContext) =>
  c.route('**/sample.epub', r => r.fulfill({ path: SAMPLE, headers: { etag: 'thursday' } }));
export const test = base.extend({
  context: async ({ context }, use) => {
    await withSample(context);
    await use(context);
  },
});
export { expect };

/** A download's name as the page offered it. Playwright's WebKit (27.2, from Playwright 1.65)
 *  reports a name's spaces as underscores, as it does for a bare `<a download>`, where
 *  Chromium and Firefox keep it as given; there the underscores are read back as spaces
 *  (the names the tests save have none of their own). */
export const savedName = (dl: Download) => {
  const name = dl.suggestedFilename();
  return dl.page().context().browser()?.browserType().name() === 'webkit' ? name.replaceAll('_', ' ') : name;
};

/** The whole book is set (reading begins before it is; tests want all of it). */
export const laidOutWhole = (p: Page) =>
  p.waitForFunction(() => {
    const r = (window as any).__typeset?.reader;
    return r?.reading && r.strip && r.strip.layouts.size === r.book.sections.length;
  });

/** The reader's own page on a book, as typeset.js puts it in a frame: `rem=1`, a page that
 *  asked for the reader's place and notes to be remembered. */
export const reading = (src: string) => `/embed.html#src=${encodeURIComponent(src)}&rem=1`;

/** The reader at a book's address, afresh: from an empty page, since another address of the
 *  same page differs in its fragment only, which loads nothing. */
export async function openAt(p: Page, src: string) {
  if (p.url() !== 'about:blank') await p.goto('about:blank');
  await p.goto(reading(src));
}

/** A book file opened (a path from here, or one made in the test), laid out whole. */
export async function openFile(p: Page, file: string | { name: string; buffer: Buffer }) {
  const { name, buffer } = typeof file === 'string' ? { name: basename(file), buffer: readFileSync(file) } : file;
  const src = `/books/${encodeURIComponent(name)}`;
  // (its tag, as a site's server gives one: opened again, it is not read again)
  const etag = createHash('sha1').update(buffer).digest('hex');
  await p.route('**' + src, r => r.fulfill({ body: buffer, headers: { etag } }));
  await openAt(p, src);
  await laidOutWhole(p);
}
/** The first column from the fourth on that shows `sel` (a note's marker, a picture). */
export const firstCol = (p: Page, sel: string) =>
  p.evaluate(sel => {
    const r = (window as any).__typeset.reader,
      s = r.strip;
    for (let k = 3; k < s.N; k++) {
      r.jump(k);
      if (document.querySelector(`.col[data-col="${k}"] ${sel}`)) return k;
    }
    return -1;
  }, sel);
/** Landed: nothing moving, and the track on a whole column (a test waits for this, never
 *  for a time). */
export const settled = (p: Page) =>
  p.waitForFunction(() => {
    const m = (window as any).__typeset.reader.motion;
    return !m.moving && Number.isInteger(m.p);
  });

/** The column the page begins at. */
export const cur = (p: Page) => p.evaluate(() => (window as any).__typeset.reader.cur as number);

/** Where the reader is, as a screen reader hears it: "Page 12 of 324, III · …". */
export const place = (p: Page) =>
  p
    .getByRole('slider', { name: 'Place in the book' })
    .getAttribute('aria-valuetext')
    .then(v => v ?? '');

/** The chapter the reader is in. */
export const runhead = async (p: Page) => (await place(p)).replace(/^Page \d+ of \d+, /, '');

/** A key that moves the track, pressed, and the track landed where it went. */
export const turn = async (p: Page, key: string) => {
  const from = await cur(p);
  await p.keyboard.press(key);
  await expect.poll(() => cur(p)).not.toBe(from);
  await settled(p);
};

export async function openSample(p: Page) {
  await openAt(p, '/sample.epub');
  await laidOutWhole(p);
}

/** The reader told that it fills the window, as typeset.js tells it when a reader expands the
 *  book: × Close, no arrows at the sides; the text set for it. */
export async function fillWindow(p: Page) {
  await p.evaluate(() => {
    const { reader, ui } = (window as any).__typeset;
    ui.place = 'window';
    // (on a page its frame grows with it, and the text is set for the new size)
    return reader.settingsChanged('layout');
  });
  await laidOut(p);
  expect(await p.evaluate(() => (window as any).__typeset.reader.M.arrows)).toBeNull();
}

/** The page loaded again: the same book, as its reader comes back to it. */
export async function comeBack(p: Page) {
  await p.reload();
  await laidOutWhole(p);
}

/** Moves to the first text column of chapter I through the contents, as a reader would. */
export async function toChapterOne(p: Page) {
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  await p.locator('.contents .row', { hasText: /^Chapter I ·/ }).click();
  await expect(p.locator('.contents')).toHaveCount(0);
  await expect.poll(() => runhead(p)).toMatch(/^I · /);
  await settled(p);
}

/** The whole book laid out again (a setting, the rail) and at rest. */
export const laidOut = async (p: Page) => {
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  await settled(p);
};
