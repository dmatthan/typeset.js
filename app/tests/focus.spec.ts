import type { Locator, Page } from '@playwright/test';
import { expect, fillWindow, openSample, test } from './fixtures';

// The focus ring is drawn when the keyboard has moved the focus (Tab, or an arrow key). It is not
// drawn after a click, a tap or a call of `focus()`. It is the same everywhere, except that in a
// scrolling list it is drawn inside the row, so that the list does not clip it. A text field shows
// its focus by its border.

/** The focus ring on the focused element or on anything inside it, or null. */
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

test('the focus ring shows after Tab and not after a click', async ({ page: p }) => {
  await openSample(p);
  const more = p.getByRole('button', { name: 'More' });
  const keys = p.getByRole('menuitem', { name: 'Keys and gestures' });
  // The mouse opens the menu and then a dialog. Escape closes the dialog, and no ring is drawn.
  await more.click();
  await keys.click();
  await expect(p.getByRole('dialog')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.getByRole('dialog')).toHaveCount(0);
  expect(await ring(p)).toBeNull();
  // Tab moves the focus, and the ring is drawn.
  await more.focus();
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Tab');
  await expect(more).toBeFocused();
  expect(await ring(p)).toEqual(expect.objectContaining({ width: '2px', offset: '2px' }));
  // With the mouse again, no ring is drawn.
  await more.click();
  await keys.click();
  await expect(p.getByRole('dialog')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.getByRole('dialog')).toHaveCount(0);
  expect(await ring(p)).toBeNull();
});

test("closing a dialog that the menu opened returns focus to the menu's button", async ({ page: p }) => {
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

test('every button reached by Tab has the same focus ring', async ({ page: p }) => {
  await openSample(p);
  await fillWindow(p);
  const seen: Awaited<ReturnType<typeof ring>>[] = [];
  for (let i = 0; i < 8; i++) {
    await p.keyboard.press('Tab');
    // The slider "Place in the book" shows its handle instead; a test below checks it.
    if (await p.evaluate(() => document.activeElement?.tagName === 'BUTTON')) seen.push(await ring(p));
  }
  expect(seen.length).toBeGreaterThan(2);
  expect(new Set(seen.map(r => r && `${r.width} ${r.offset}`))).toEqual(new Set(['2px 2px']));
});

test('in a scrolling list the focus ring is drawn inside the row', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('m');
  const rows = p.locator('.contents .list .row');
  await expect(rows.nth(1)).toBeVisible();
  await rows.first().focus();
  await p.keyboard.press('Tab');
  await expect(rows.nth(1)).toBeFocused();
  expect(await ring(p)).toEqual(expect.objectContaining({ width: '2px', offset: '-2px' }));
});

test('a focused text field has a border in the accent colour and no ring', async ({ page: p }) => {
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
      // The accent as the browser computes a colour.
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
  // With the keyboard it is the same.
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Tab');
  await expect(filter).toBeFocused();
  expect(await ring(p)).toBeNull();
  expect(await border()).toBe(want);
});

test('the slider for the place in the book shows its handle on focus, not a ring', async ({ page: p }) => {
  await openSample(p);
  const slider = p.getByRole('slider', { name: 'Place in the book' });
  // After a Tab, the browser treats the focus on the slider as the keyboard's.
  await p.keyboard.press('Tab');
  await slider.focus();
  await expect(slider).toBeFocused();
  expect(await slider.evaluate(e => getComputedStyle(e).outlineStyle)).toBe('none');
  expect(await slider.evaluate(e => getComputedStyle(e).opacity)).toBe('1');
});

test('closing a dialog before its first frame causes no error', async ({ page: p }) => {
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
