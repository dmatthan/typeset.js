import type { Page } from '@playwright/test';
import { expect, openSample, test } from './fixtures';
import { createHash } from 'node:crypto';

// The compositor draws a move that is known when it starts, so the move continues while the page's
// main thread is busy or gets few frames (Low Power Mode, a hot phone). These tests block the main
// thread and count the frames in Chromium's screencast, which the compositor feeds. A screenshot
// would wait for the main thread.
test.skip(({ browserName }) => browserName !== 'chromium', "the screencast is Chromium's");

async function openBook(p: Page) {
  await openSample(p);
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return !r.motion.moving;
  });
  await builtAhead(p);
}

/** Waits until nothing moves and the columns of the next turn are built, on both sides. The surface
 *  builds them in idle time (`prebuild`): N + 1 columns beyond those in view, at most four. */
const builtAhead = (p: Page) =>
  p.waitForFunction(() => {
    const r = (window as any).__typeset.reader,
      s = r.surface;
    if (r.motion.moving) return false;
    const [lo, hi] = s.seen(r.motion.p);
    for (let d = 1; d <= Math.min(r.M.N + 1, 4); d++)
      for (const k of [hi + d, lo - d]) if (k >= 0 && k < r.strip.N && !s.columnEl(k)) return false;
    return true;
  });

/** Runs `start` in the page, then keeps the page's main thread busy for `ms`. Returns how many
 *  different frames the screen showed meanwhile. */
async function framesWhileBusy(p: Page, start: string, ms = 450) {
  const cdp = await p.context().newCDPSession(p);
  const frames: [number, string][] = [];
  cdp.on('Page.screencastFrame', f => {
    frames.push([f.metadata.timestamp ?? 0, createHash('md5').update(f.data).digest('hex')]);
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  // The frames are small, because on a loaded machine their encoding limits how many the screencast
  // delivers.
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 30,
    maxWidth: 400,
    maxHeight: 300,
    everyNthFrame: 1,
  });
  // The screencast sends nothing for its first moments.
  await p.waitForTimeout(250);
  const [a, z] = await p.evaluate(
    ([code, ms]) =>
      new Promise<[number, number]>(done => {
        new Function('r', code as string)((window as any).__typeset.reader);
        // After two frames the compositor has the move, and the main thread can be blocked.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const a = Date.now() / 1000,
              end = performance.now() + (ms as number);
            while (performance.now() < end);
            done([a, Date.now() / 1000]);
          }),
        );
      }),
    [start, ms] as const,
  );
  await cdp.send('Page.stopScreencast');
  await cdp.detach();
  return new Set(frames.filter(([t]) => t > a + 0.03 && t < z - 0.03).map(f => f[1])).size;
}

test("a page turn continues while the page's main thread is busy", async ({ page: p }) => {
  await openBook(p);
  expect(await framesWhileBusy(p, 'r.motion.tap(1, 1)')).toBeGreaterThanOrEqual(8);
  await p.waitForFunction(() => !(window as any).__typeset.reader.motion.moving);
  expect(await p.evaluate(() => (window as any).__typeset.reader.cur)).toBe(
    await p.evaluate(() => Math.round((window as any).__typeset.reader.motion.p)),
  );
});

test('after a new layout the old page fades out while the main thread is busy', async ({ page: p }) => {
  await openBook(p);
  // Takes a copy of the page and releases it at once, as a new layout does. The main thread is
  // blocked, so only the compositor can change the screen. Three different frames are enough: the
  // copy, the copy partly faded, and the page without it. How many more a fade of 180 ms gets
  // depends on the load of the machine.
  expect(
    await framesWhileBusy(
      p,
      'r.hold.take(r.stage, r.surface.track, [r.surface.columnEl(r.cur)], {}, null); r.hold.release()',
    ),
  ).toBeGreaterThanOrEqual(3);
  await expect(p.locator('.hold')).toHaveCount(0);
});

test('a glide with a held key continues while the main thread is busy', async ({ page: p }) => {
  await openBook(p);
  const from = await p.evaluate(() => (window as any).__typeset.reader.cur);
  // A key held this long starts a glide.
  await p.keyboard.down('ArrowRight');
  await p.waitForTimeout(700);
  expect(await p.evaluate(() => (window as any).__typeset.reader.motion.mode)).toBe('cruise');
  expect(await framesWhileBusy(p, '')).toBeGreaterThanOrEqual(8);
  await p.keyboard.up('ArrowRight');
  await p.waitForFunction(() => !(window as any).__typeset.reader.motion.moving);
  const at = await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    return { cur: r.cur, p: r.motion.p };
  });
  expect(at.p).toBe(at.cur);
  expect(at.cur).toBeGreaterThan(from + 1);
});

test("the next turn's columns are built before the turn begins", async ({ page: p }) => {
  await openBook(p);
  for (const d of [1, -1, 1]) {
    await builtAhead(p);
    const made = await p.evaluate(
      dir =>
        new Promise<number>(done => {
          const r = (window as any).__typeset.reader;
          let n = 0;
          const seen = new MutationObserver(m => {
            for (const x of m) n += x.addedNodes.length;
          });
          seen.observe(r.surface.track, { childList: true });
          r.step(dir);
          const wait = () => (r.motion.moving ? requestAnimationFrame(wait) : (seen.disconnect(), done(n)));
          requestAnimationFrame(wait);
        }),
      d,
    );
    expect(made).toBe(0);
  }
});
