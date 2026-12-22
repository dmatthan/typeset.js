import { type Download, type Page } from '@playwright/test';
import { test as base, expect } from './base';

/** The tests read a book whose text they know (The Man Who Was Thursday, the sample
 *  before Meditations): served in place of the sample in every page they open. */
export const SAMPLE = new URL('../../bench/fixtures/thursday.epub', import.meta.url).pathname;
export const test = base.extend({
  context: async ({ context }, use) => {
    await context.route('**/sample.epub', r => r.fulfill({ path: SAMPLE, contentType: 'application/epub+zip' }));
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

/** A book from the fixtures opened (added to the library first when it is not there),
 *  laid out whole. */
export async function openFile(
  p: Page,
  file: string | { name: string; mimeType: string; buffer: Buffer },
  title: string,
) {
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  const book = p.locator('.book[data-id]', { hasText: title }).first();
  if (!(await book.count())) await p.setInputFiles('input[type=file]', file);
  await book.waitFor({ timeout: 90000 });
  await book.click();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.strip && r.strip.layouts.size === r.book.sections.length;
  });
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
  await p.goto('/');
  await p.evaluate(() => localStorage.clear());
  await p.goto('/');
  await p.locator('.book[data-id]').first().click();
  // reading begins before the whole book is laid out; tests want all of it
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.strip && r.strip.layouts.size === r.book.sections.length;
  });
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
