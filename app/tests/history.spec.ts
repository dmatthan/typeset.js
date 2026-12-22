import { test, expect } from './fixtures';

// The browser's history over the app: one entry for each layer open over the library (the
// book, a dialog, the contents, a large picture). Back closes the one on top; a layer the app
// closes itself takes its entry back. The steps back never go past the library: one more
// leaves the app for the page before it.

test('a layer opened while the app is still going back for one it closed: history keeps count, and closing all of it stays in the app', async ({
  page: p,
}) => {
  // a page before the app, to come back to (the browser's first blank page is no such
  // page: Firefox replaces it with the first one opened)
  const before = 'data:text/html,<title>before</title>';
  await p.goto(before);
  await p.goto('/');
  await p.locator('.book[data-id]').first().click();
  await expect(p.locator('.reader')).toBeVisible();
  await p.evaluate(() => ((window as any).__typeset.ui.dialog = 'help'));
  await expect(p.getByRole('dialog')).toBeVisible();
  // the dialog closed by the app (its entry taken back: a step back the browser makes later)
  // and the contents opened in the same moment, before that step has landed: as reading a
  // new draft closes the book and its dialog and opens the book again, on a slow phone
  await p.evaluate(async () => {
    const t = (window as any).__typeset;
    t.ui.dialog = null;
    await Promise.resolve();
    t.contents.open();
    await Promise.resolve();
  });
  await expect(p.locator('.contents')).toBeVisible();
  await expect(p.getByRole('dialog')).toHaveCount(0);
  // closed by the app, one layer and then the other: the library, in the app still
  await p.evaluate(() => (window as any).__typeset.contents.close());
  await expect(p.locator('.contents')).toHaveCount(0);
  await p.keyboard.press('q');
  await expect(p.locator('.shelf')).toBeVisible();
  // (a step too far would have left for the page before the app, a moment after)
  await p.waitForTimeout(500);
  expect(p.url()).not.toBe(before);
  await expect(p.locator('.shelf')).toBeVisible();
  // and back, from the library, leaves the app: nothing of it is left in history
  await p.goBack();
  await expect.poll(() => p.url()).toBe(before);
});
