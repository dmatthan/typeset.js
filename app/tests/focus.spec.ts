import type { Locator, Page } from '@playwright/test';
import { expect, fillWindow, openSample, test } from './fixtures';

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

const accent = (p: Page, at: Locator) => at.evaluate(e => getComputedStyle(e).getPropertyValue('--accent').trim());

test('the ring follows the keyboard: none when a dialog opened by the mouse gives focus back, one at Tab, none again after a click', async ({
  page: p,
}) => {
  await openSample(p);
  const more = p.getByRole('button', { name: 'More' });
  const keys = p.getByRole('menuitem', { name: 'Keys and gestures' });
  // the mouse opens the menu, then a dialog; Escape closes it, and focus is not left ringed
  await more.click();
  await keys.click();
  await expect(p.getByRole('dialog')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.getByRole('dialog')).toHaveCount(0);
  expect(await ring(p)).toBeNull();
  // Tab: the keyboard moves focus, and it shows
  await more.focus();
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Tab');
  await expect(more).toBeFocused();
  expect(await ring(p)).toEqual(expect.objectContaining({ width: '2px', offset: '2px' }));
  // the mouse again: the same dialog, the same way back, no ring
  await more.click();
  await keys.click();
  await expect(p.getByRole('dialog')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.getByRole('dialog')).toHaveCount(0);
  expect(await ring(p)).toBeNull();
});

test('a dialog opened from the menu gives focus back to its button', async ({ page: p }) => {
  await openSample(p);
  const more = p.getByRole('button', { name: 'More' });
  for (const name of ['Keys and gestures', 'Type and appearance']) {
    await more.click();
    await p.getByRole('menuitem', { name }).click();
    await expect(p.getByRole('dialog')).toBeVisible();
    await p.keyboard.press('Escape');
    await expect(p.getByRole('dialog')).toHaveCount(0);
    await expect(more).toBeFocused();
  }
});

test('the ring is one ring: every button reached by Tab has the same', async ({ page: p }) => {
  await openSample(p);
  await fillWindow(p);
  const seen: Awaited<ReturnType<typeof ring>>[] = [];
  for (let i = 0; i < 8; i++) {
    await p.keyboard.press('Tab');
    // (the place in the book shows its handle instead: below)
    if (await p.evaluate(() => document.activeElement?.tagName === 'BUTTON')) seen.push(await ring(p));
  }
  expect(seen.length).toBeGreaterThan(2);
  expect(new Set(seen.map(r => r && `${r.width} ${r.offset}`))).toEqual(new Set(['2px 2px']));
});

test('inside a scrolling list the ring is drawn within the row, where the list cannot cut it', async ({ page: p }) => {
  await openSample(p);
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
  await openSample(p);
  await p.keyboard.press('m');
  await p.getByRole('button', { name: 'Highlights' }).click();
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
  await openSample(p);
  const slider = p.getByRole('slider', { name: 'Place in the book' });
  // the keyboard in use, then focus on the slider (as Tab from the control before it)
  await p.keyboard.press('Tab');
  await slider.focus();
  await expect(slider).toBeFocused();
  expect(await slider.evaluate(e => getComputedStyle(e).outlineStyle)).toBe('none');
  expect(await slider.evaluate(e => getComputedStyle(e).opacity)).toBe('1');
});

test('a dialog that closes before its first frame throws no error', async ({ page: p }) => {
  await openSample(p);
  await p.evaluate(async () => {
    const { ui } = (window as any).__typeset;
    ui.dialog = 'help';
    while (!document.querySelector('.dialog')) await null;
    ui.dialog = null;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await expect(p.locator('.dialog')).toHaveCount(0);
});
