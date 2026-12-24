import type { BrowserContext, Download, Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { test as base, expect } from './base';

/** The book that most tests read: The Man Who Was Thursday. Every page of a test finds it at
 *  /sample.epub. A test that makes its own browser context calls `withSample` for it. */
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

/** A download's file name as the page gave it. Playwright's WebKit (27.2, from Playwright 1.65)
 *  reports the spaces in a name as underscores, for a plain `<a download>` too; Chromium and
 *  Firefox keep them. In WebKit the underscores are turned back into spaces here. No name in the
 *  tests has an underscore of its own. */
export const savedName = (dl: Download) => {
  const name = dl.suggestedFilename();
  return dl.page().context().browser()?.browserType().name() === 'webkit' ? name.replaceAll('_', ' ') : name;
};

/** Waits until the whole book is laid out. The first page shows before that. */
export const laidOutWhole = (p: Page) =>
  p.waitForFunction(() => {
    const r = (window as any).__typeset?.reader;
    return r?.reading && r.strip && r.strip.layouts.size === r.book.sections.length;
  });

/** The address of the reader's page for a book, as typeset.js gives it to its frame. `rem=1` says
 *  that the page wants the place and the highlights remembered. */
export const reading = (src: string) => `/embed.html#src=${encodeURIComponent(src)}&rem=1`;

/** Opens the reader at a book's address. It goes to an empty page first: a second address of the
 *  same page differs only in its fragment, and that loads nothing. */
async function openAt(p: Page, src: string) {
  if (p.url() !== 'about:blank') await p.goto('about:blank');
  await p.goto(reading(src));
}

/** Opens a book file and waits until it is laid out. `file` is a path from app/, or a file made in
 *  the test. */
export async function openFile(p: Page, file: string | { name: string; buffer: Buffer }) {
  const { name, buffer } = typeof file === 'string' ? { name: basename(file), buffer: readFileSync(file) } : file;
  const src = `/books/${encodeURIComponent(name)}`;
  // With an etag, as a site's server gives, the reader does not read the book again on a reload.
  const etag = createHash('sha1').update(buffer).digest('hex');
  await p.route('**' + src, r => r.fulfill({ body: buffer, headers: { etag } }));
  await openAt(p, src);
  await laidOutWhole(p);
}
/** Moves to the first column from the fourth on that contains `sel` (a note's marker, a picture),
 *  and returns its number, or -1. */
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
/** Waits until nothing moves and the track is at a whole column. Tests use this instead of a fixed
 *  wait. */
export const settled = (p: Page) =>
  p.waitForFunction(() => {
    const m = (window as any).__typeset.reader.motion;
    return !m.moving && Number.isInteger(m.p);
  });

/** The number of the first column in view. */
export const cur = (p: Page) => p.evaluate(() => (window as any).__typeset.reader.cur as number);

/** The user's place as the slider gives it to a screen reader: "Page 12 of 324, III · …". */
export const place = (p: Page) =>
  p
    .getByRole('slider', { name: 'Place in the book' })
    .getAttribute('aria-valuetext')
    .then(v => v ?? '');

/** The chapter at the user's place: "III · …". */
export const runhead = async (p: Page) => (await place(p)).replace(/^Page \d+ of \d+, /, '');

/** Presses a key that turns the page, and waits until another column is in view and nothing
 *  moves. */
export const turn = async (p: Page, key: string) => {
  const from = await cur(p);
  await p.keyboard.press(key);
  await p.waitForFunction(from => (window as any).__typeset.reader.cur !== from, from);
  await settled(p);
};

export async function openSample(p: Page) {
  await openAt(p, '/sample.epub');
  await laidOutWhole(p);
}

/** Tells the reader that it fills the window, as typeset.js does when the user expands the book.
 *  The reader then has × Close and no arrows, and lays the text out again. */
export async function fillWindow(p: Page) {
  await p.evaluate(() => {
    const { reader, ui } = (window as any).__typeset;
    ui.place = 'window';
    // On a real page the frame grows as well, and the text is laid out for its new size.
    return reader.settingsChanged();
  });
  await laidOut(p);
  await expect(p.locator('.arrow')).toHaveCount(0);
}

/** Reloads the page and waits until the book is laid out again. */
export async function comeBack(p: Page) {
  await p.reload();
  await laidOutWhole(p);
}

/** Moves to the first text column of chapter I through the contents. */
export async function toChapterOne(p: Page) {
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  await p.locator('.contents .row', { hasText: /^Chapter I ·/ }).click();
  await expect(p.locator('.contents')).toHaveCount(0);
  await expect.poll(() => runhead(p)).toMatch(/^I · /);
  await settled(p);
}

/** Waits until the whole book is laid out again, after a change of settings, and nothing moves. */
export const laidOut = async (p: Page) => {
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  await settled(p);
};
