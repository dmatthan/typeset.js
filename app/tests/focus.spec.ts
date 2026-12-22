import { type Locator, type Page } from '@playwright/test';
import { test, expect } from './fixtures';

// The focus ring: drawn while the keyboard moves focus (Tab, or an arrow key that moved
// it), never for a click, a tap or focus put somewhere by script; one ring everywhere, set
// inside a scrolling list so it is never cut; text fields answer with their border.

/** The ring on what has focus, or on anything inside it: its style and offset, or null. */
const ring = (p: Page) =>
  p.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    for (const e of [el, ...el.querySelectorAll('*')]) {
      const s = getComputedStyle(e);
      if (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0)
        return { width: s.outlineWidth, offset: s.outlineOffset, color: s.outlineColor };
    }
    return null;
  });

/** What has focus: a book of the library, another button, or neither (a field, the page). */
const stop = (p: Page) =>
  p.evaluate(() => {
    const e = document.activeElement;
    return e?.matches('.book') ? 'book' : e?.tagName === 'BUTTON' ? 'button' : 'other';
  });

async function library(p: Page) {
  await p.goto('/');
  await p.evaluate(() => localStorage.clear());
  await p.goto('/');
  await p.locator('.book[data-id]').first().waitFor();
}

async function book(p: Page) {
  await library(p);
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.strip && r.strip.layouts.size === r.book.sections.length;
  });
}

const accent = (p: Page, at: Locator) => at.evaluate(e => getComputedStyle(e).getPropertyValue('--accent').trim());

test('the ring follows the keyboard: none when a dialog opened by the mouse gives focus back, one at Tab, none again after a click', async ({
  page: p,
}) => {
  await library(p);
  const keys = p.getByRole('button', { name: 'Keys' });
  // the mouse opens a dialog; Escape closes it and puts focus back where it came from
  await keys.click();
  await expect(p.getByRole('dialog')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(keys).toBeFocused();
  expect(await ring(p)).toBeNull();
  // Tab: the keyboard moves focus, and it shows
  await p.keyboard.press('Tab');
  await expect(keys).not.toBeFocused();
  expect(await ring(p)).toEqual(expect.objectContaining({ width: '2px', offset: '2px' }));
  // the mouse again: the same dialog, the same way back, no ring
  await keys.click();
  await expect(p.getByRole('dialog')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(keys).toBeFocused();
  expect(await ring(p)).toBeNull();
});

test('the ring is one ring: a book in the library by Tab has what a button has', async ({ page: p }) => {
  await library(p);
  await p.getByRole('button', { name: 'Keys' }).focus();
  const seen: { at: string; r: Awaited<ReturnType<typeof ring>> }[] = [];
  for (let i = 0; i < 12; i++) {
    await p.keyboard.press('Tab');
    const at = await stop(p);
    // (a text field answers with its border; past the last stop, the page itself)
    if (at !== 'other') seen.push({ at, r: await ring(p) });
  }
  // every button has a ring, and all are the same
  expect(seen.filter(s => !s.r)).toEqual([]);
  expect(new Set(seen.map(s => `${s.r!.width} ${s.r!.offset}`))).toEqual(new Set(['2px 2px']));
  expect(seen.some(s => s.at === 'book')).toBe(true);
});

test('a book closed with Q: the cover it came from has focus and no ring (no key moved focus)', async ({ page: p }) => {
  await book(p);
  await p.keyboard.press('q');
  await expect(p.locator('.book[data-id]').first()).toBeFocused();
  expect(await ring(p)).toBeNull();
});

test('inside a scrolling list the ring is drawn within the row, where the list cannot cut it', async ({ page: p }) => {
  await book(p);
  await p.keyboard.press('m');
  const rows = p.locator('.contents .list .row');
  await expect(rows.nth(1)).toBeVisible();
  await rows.first().focus();
  await p.keyboard.press('Tab');
  await expect(rows.nth(1)).toBeFocused();
  expect(await ring(p)).toEqual(expect.objectContaining({ width: '2px', offset: '-2px' }));
});

test('a text field answers focus with its border, by the mouse or the keyboard, never the ring', async ({
  page: p,
}) => {
  await book(p);
  await p.keyboard.press('m');
  await p.getByRole('tab', { name: 'Highlights' }).click();
  const filter = p.getByLabel('Filter the highlights');
  await filter.click();
  await expect(filter).toBeFocused();
  expect(await ring(p)).toBeNull();
  const border = () => filter.evaluate(e => getComputedStyle(e).borderTopColor);
  const want = await filter.evaluate(
    (e, a) => {
      // the accent as the browser resolves a colour
      const probe = document.createElement('i');
      probe.style.color = a;
      e.parentElement!.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    },
    await accent(p, filter),
  );
  expect(await border()).toBe(want);
  // by the keyboard: the same
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Tab');
  await expect(filter).toBeFocused();
  expect(await ring(p)).toBeNull();
  expect(await border()).toBe(want);
});

test('the place in the book, reached by the keyboard, shows its handle, not a box across the page', async ({
  page: p,
}) => {
  await book(p);
  const slider = p.getByRole('slider', { name: 'Place in the book' });
  // the keyboard in use, then focus on the slider (as Tab from the control before it)
  await p.keyboard.press('Tab');
  await slider.focus();
  await expect(slider).toBeFocused();
  expect(await slider.evaluate(e => getComputedStyle(e).outlineStyle)).toBe('none');
  expect(await slider.evaluate(e => getComputedStyle(e).opacity)).toBe('1');
});
