/** A book opening, and what the reader does meanwhile: leave it, change the page, open
 *  another. Where they were in it is never lost. */
import { type Page } from '@playwright/test';
import * as app from './app';
import { comeBack, cur, expect, laidOutWhole, openSample, settled, test, toChapterOne, turn } from './fixtures';

/** The sample left some way in, then come back to with the engine kept from setting a line:
 *  the typeface it measures by is held until `go`. */
async function leftThenSlow(p: Page) {
  await openSample(p);
  await toChapterOne(p);
  await turn(p, 'ArrowRight');
  const at = await cur(p);
  let go = () => {};
  const going = new Promise<void>(r => (go = r));
  await p.route('**/fonts/*.ttf', async r => {
    await going;
    await r.continue();
  });
  // (not till it has loaded: Firefox holds a page's load for the faces it is fetching)
  await p.reload({ waitUntil: 'commit' });
  // the book is open but not a line of it set
  await p.waitForFunction(() => {
    const { reader, ui } = (window as any).__typeset ?? {};
    return ui?.view === 'reader' && reader.strip && !reader.strip.layouts.size;
  });
  await expect(p.locator('.busy')).toBeVisible();
  const pos = await kept(p);
  expect(pos).toHaveProperty('key');
  return { at, pos, go };
}
const kept = (p: Page) =>
  p.evaluate(() => {
    const kv = (window as any).__typeset.kv;
    return kv.get(kv.keys('pos.')[0], null);
  });

test('a book left before a line of it is set keeps its place', async ({ page: p }) => {
  const { at, pos, go } = await leftThenSlow(p);
  await p.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await kept(p)).toEqual(pos);
  // and come back to, it is where it was
  go();
  await comeBack(p);
  await settled(p);
  expect(await cur(p)).toBe(at);
});

test('the page changed while a book opens: it opens at its place, as the page was changed to', async ({ page: p }) => {
  const { pos, go } = await leftThenSlow(p);
  const size = await p.evaluate(() => {
    const { settings, reader } = (window as any).__typeset;
    settings.step += 3;
    void reader.settingsChanged('layout');
    return reader.appearance.params(reader.measure()).size;
  });
  go();
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.M?.fs)).toBe(size);
  await laidOutWhole(p);
  await expect(p.locator('.busy')).toHaveCount(0);
  await settled(p);
  const { col, now } = await p.evaluate(pos => {
    const r = (window as any).__typeset.reader;
    return { col: r.strip.resolve(pos), now: r.cur };
  }, pos);
  expect(now).toBe(col);
});

test('a book that fails to open late leaves the one opened since alone', async ({ page: p }) => {
  await app.openSample(p);
  await p.keyboard.press('q');
  const id = (await p.locator('.book[data-id]').first().getAttribute('data-id'))!;
  await p.evaluate(id => {
    const w = window as any,
      { reader } = w.__typeset,
      open = reader.core.open;
    reader.core.open = (which: string) =>
      which === 'gone' ? new Promise((_, no) => (w.fail = () => no(new Error('it is not there')))) : open(which);
    void reader.open('gone');
    void reader.open(id);
  }, id);
  await laidOutWhole(p);
  await p.evaluate(() => (window as any).fail());
  await p.waitForTimeout(100);
  await expect(p.locator('.toast', { hasText: 'Couldn’t open' })).toHaveCount(0);
  expect(await p.evaluate(() => (window as any).__typeset.ui.view)).toBe('reader');
  // one that fails with nothing opened since: said, and the library as it was
  await p.keyboard.press('q');
  await p.evaluate(() => {
    void (window as any).__typeset.reader.open('gone');
    (window as any).fail();
  });
  await expect(p.locator('.toast')).toContainText('Couldn’t open the book: it is not there');
  await expect(p.locator('.shelf')).toBeVisible();
  await expect(p.locator('.busy')).toHaveCount(0);
});

test('a typeface that did not come is said, and comes the next time it is chosen', async ({ page: p }) => {
  let down = true;
  await p.route('**/fonts/Newsreader*.ttf', r => (down ? r.fulfill({ status: 503, body: 'down' }) : r.continue()));
  await openSample(p);
  await toChapterOne(p);
  const choose = (theme: string) =>
    p.evaluate(theme => {
      const v = (window as any).__typeset;
      v.settings.theme = theme;
      return v.reader.settingsChanged('layout');
    }, theme);
  const face = () => p.evaluate(() => getComputedStyle(document.querySelector('.col .ln')!).fontFamily);
  const before = await face();
  await choose('slate');
  await expect(p.locator('.toast')).toContainText('typeface');
  // the page is as it was, its number shown
  expect(await face()).toBe(before);
  expect(await p.evaluate(() => (window as any).__typeset.ui.settling)).toBe(false);
  down = false;
  await choose('slate');
  await expect.poll(face).toContain('Newsreader');
  // drawn in it, not only measured in it
  const widths = await p.evaluate(() => {
    const c = document.createElement('canvas').getContext('2d')!;
    const w = (f: string) => ((c.font = `40px ${f}`), c.measureText('Hamburgefons').width);
    return [w('Newsreader, monospace'), w('monospace')];
  });
  expect(widths[0]).not.toBe(widths[1]);
});
