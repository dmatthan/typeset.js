/** Turning pages: keys, the wheel, a trackpad, a drag, a gesture during a turn. */
import { cur, expect, openSample, settled, test, toChapterOne, turn } from './fixtures';

test('less motion is the default: a key turns the page at once, and Aa says so', async ({ browser }, info) => {
  // (a context of its own: the tests' pages follow the system's motion, base.ts)
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL });
  const p = await ctx.newPage();
  await p.goto('/');
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r?.reading && r.strip && r.strip.layouts.size === r.book.sections.length;
  });
  await p.evaluate(() => (window as any).__typeset.reader.jump(6));
  const k = await p.evaluate(() => (window as any).__typeset.reader.cur);
  const turned = await p.evaluate(
    () =>
      new Promise<[number, boolean]>(done => {
        const r = (window as any).__typeset.reader;
        dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
        // (at once: the next frame finds it there, nothing moving)
        requestAnimationFrame(() => done([r.cur, r.motion.moving]));
      }),
  );
  expect(turned).toEqual([k + 1, false]);
  // (on Style, one step into Aa)
  await p.keyboard.press('s');
  await p.keyboard.press('c');
  await expect(p.getByRole('switch', { name: 'Less motion' })).toHaveAttribute('aria-checked', 'true');
  await ctx.close();
});

test('a trackpad: a swipe turns one page, however long it and its momentum run; a new swipe turns the next', async ({
  page: p,
}) => {
  await openSample(p);
  await p.evaluate(() => (window as any).__typeset.reader.jump(20));
  const rest = async () => {
    await p.waitForTimeout(80);
    await settled(p);
    await p.waitForTimeout(300);
    return cur(p);
  };
  // wheel events as a trackpad sends them, 16 ms apart (`legacy`: the engine's wheelDelta
  // along with them, as Safari's and Chrome's on a Mac have it, three times the delta)
  const swipe = (deltas: number[], legacy = false) =>
    p.evaluate(
      async ([deltas, legacy]) => {
        const st = (window as any).__typeset.reader.stage as HTMLElement;
        for (const d of deltas) {
          const e = new WheelEvent('wheel', { deltaY: d, deltaMode: 0, bubbles: true, cancelable: true });
          if (legacy) Object.defineProperty(e, 'wheelDeltaY', { value: -3 * d });
          st.dispatchEvent(e);
          await new Promise(r => setTimeout(r, 16));
        }
      },
      [deltas, legacy] as [number[], boolean],
    );
  // momentum as it comes: falling slowly, a value often twice, for a second and more (a
  // flick's runs to thousands of pixels: several columns, followed one to one)
  const tail = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => Math.max(1, +(from * 0.97 ** Math.floor(i / 2)).toFixed(1)));
  const k0 = await cur(p);
  // a Mac's swipe and a second of its momentum: one page
  await swipe([1.5, 4.2, 9.8, 18.4, 27.1, 33.6, ...tail(31, 60)], true);
  expect(await rest()).toBe(k0 + 1);
  // a laptop's, in whole steps of 20 px and more (Chrome on Linux): one page, not one an event
  await swipe([3, 8, 15, 24, 33, 41, 47, 50, ...tail(50, 70).map(Math.round)]);
  expect(await rest()).toBe(k0 + 2);
  // the fingers pushing again in the momentum of the last: the next page
  await swipe([2, 7, 16, 28, 36, ...tail(34, 14), 4, 11, 24, 37, 41, ...tail(38, 30)], true);
  expect(await rest()).toBe(k0 + 4);
  // back the other way
  await swipe([-2, -9, -21, -34, -30, ...tail(-26, 20)], true);
  expect(await rest()).toBe(k0 + 3);
  // a brush: nothing
  await swipe([1.2, 2.1, 1.4]);
  expect(await rest()).toBe(k0 + 3);
  // one that begins as a wheel's notch would (a whole 120): its next events say otherwise
  await swipe([120, 96, 140, 131, ...tail(120, 50).map(Math.round)]);
  expect(await rest()).toBe(k0 + 4);
});

test('past either end a drag meets a band: the track goes a little way and no further, and follows the hand back', async ({
  page: p,
}) => {
  await openSample(p);
  const r = await p.evaluate(() => {
    const rd = (window as any).__typeset.reader,
      m = rd.motion,
      ends = [m.host.min(), m.host.max()];
    const out: { most: number; back: number }[] = [];
    for (const [end, d] of [
      [ends[1], 1],
      [ends[0], -1],
    ]) {
      rd.jump(end);
      m.directStart();
      let most = 0;
      for (let i = 0; i < 40; i++) {
        m.directBy(d);
        most = Math.max(most, Math.abs(m.p - end));
      }
      for (let i = 0; i < 40; i++) m.directBy(-d);
      out.push({ most, back: Math.abs(m.p - end) });
      m.directEnd();
    }
    return out;
  });
  for (const { most, back } of r) {
    expect(most).toBeGreaterThan(0.3);
    expect(most).toBeLessThanOrEqual(0.6);
    expect(back).toBeLessThan(1e-6);
  }
});

test('a mouse wheel notch is one turn', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const k0 = await cur(p);
  await p.mouse.move(640, 400);
  await p.mouse.wheel(0, 100);
  await expect.poll(() => cur(p)).toBe(k0 + 1);
  await settled(p);
  expect(await cur(p)).toBe(k0 + 1);
});

test('a drag moves the track one to one and settles on the column nearest where it let go', async ({ page: p }) => {
  // (a mouse takes the track from beside the text; in the text it selects)
  await openSample(p);
  await toChapterOne(p);
  const k0 = await cur(p);
  const P = await p.evaluate(() => (window as any).__typeset.reader.M.P);
  const drag = async (cols: number) => {
    await p.mouse.move(1260, 500);
    await p.mouse.down();
    for (let i = 1; i <= 10; i++) {
      await p.mouse.move(1260 - (i * P * cols) / 10, 500);
      await p.waitForTimeout(16);
    }
    const mid = await p.evaluate(() => (window as any).__typeset.reader.motion.p);
    await p.waitForTimeout(120); // the hand pauses, then lets go
    await p.mouse.up();
    await settled(p);
    return mid;
  };
  expect((await drag(0.3)) - k0).toBeCloseTo(0.3, 1);
  expect(await cur(p)).toBe(k0); // 0.3 of the way: stays
  expect((await drag(0.7)) - k0).toBeCloseTo(0.7, 1);
  expect(await cur(p)).toBe(k0 + 1); // 0.7 of the way: the next column
});

test('with less motion, a tap moves at once and a drag let go finishes briefly rather than snapping', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  await p.evaluate(() => {
    (window as any).__typeset.settings.motion = 'reduce';
  });
  const k0 = await cur(p);
  // a key: at once, no frames between
  await p.keyboard.press('ArrowRight');
  expect(await p.evaluate(() => (window as any).__typeset.reader.motion.p)).toBe(k0 + 1);
  // a drag of 0.7 let go: carried to the next column over a few frames, not in one
  const P = await p.evaluate(() => (window as any).__typeset.reader.M.P);
  await p.mouse.move(1260, 500);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) {
    await p.mouse.move(1260 - (i * P * 0.7) / 10, 500);
    await p.waitForTimeout(16);
  }
  // every frame's position from just before the hand lets go
  await p.evaluate(() => {
    const m = (window as any).__typeset.reader.motion,
      out: number[] = [];
    (window as any).trail = out;
    const f = () => {
      out.push(m.p);
      if (out.length < 40) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  await p.mouse.up();
  await settled(p);
  const trail: number[] = await p.evaluate(() => (window as any).trail);
  expect(await cur(p)).toBe(k0 + 2);
  // in between: positions short of the end (not a single jump)
  const between = trail.filter(x => x > k0 + 1.72 && x < k0 + 1.99);
  expect(between.length).toBeGreaterThan(1);
  // (and quickly: the settle is a few frames, not a turn's length)
  expect(trail.length).toBeLessThan(15);
});

test('a gesture during a turn waits; key repeat is ignored', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const k0 = await cur(p);
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowRight');
  // one turn, then at most one waiting gesture
  await expect.poll(() => cur(p)).toBe(k0 + 2);
  await settled(p);
  expect(await cur(p)).toBe(k0 + 2);
  // a repeated keydown (a key held by the system's own repeat) asks nothing of the motion
  const [before, after, moving] = await p.evaluate(() => {
    const m = (window as any).__typeset.reader.motion,
      t = m.target;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: true }));
    return [t, m.target, m.moving];
  });
  expect([after, moving]).toEqual([before, false]);
});

test('holding a key glides and settles on a whole column', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const k0 = await cur(p);
  await p.keyboard.down('ArrowRight');
  await p.waitForTimeout(1800);
  await p.keyboard.up('ArrowRight');
  await settled(p);
  const k1 = await cur(p);
  expect(k1 - k0).toBeGreaterThanOrEqual(2);
  const pos = await p.evaluate(() => (window as any).__typeset.reader.motion.p);
  expect(pos).toBe(k1);
});

test('Space turns the whole set in view; an arrow moves one column', async ({ page: p }) => {
  await p.setViewportSize({ width: 1600, height: 900 });
  await openSample(p);
  await toChapterOne(p);
  expect(await p.evaluate(() => (window as any).__typeset.reader.M.N)).toBe(2);
  const k0 = await cur(p);
  await turn(p, 'Space');
  expect(await cur(p)).toBe(k0 + 2);
  await turn(p, 'ArrowRight');
  expect(await cur(p)).toBe(k0 + 3);
  await turn(p, 'Shift+Space');
  expect(await cur(p)).toBe(k0 + 1);
});

test('C cycles the columns in view', async ({ page: p }) => {
  await p.setViewportSize({ width: 1600, height: 900 });
  await openSample(p);
  await p.keyboard.press('c'); // auto → one
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.M.N)).toBe(1);
  await p.keyboard.press('c'); // one → two
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.M.N)).toBe(2);
});

test('the wheel: every notch counts, partial notches add up, a short push does not fall back', async ({ page: p }) => {
  await openSample(p);
  await p.evaluate(() => (window as any).__typeset.reader.jump(20));
  // (times here are the input's own: a quiet spell is what ends a wheel gesture and lets the
  // next be read, `QUIET` in wheel.ts; the gaps between spins make them separate gestures,
  // as a hand's would)
  const rest = async () => {
    await p.waitForTimeout(80);
    await settled(p);
    await p.waitForTimeout(250);
    return cur(p);
  };
  // wheel events as a webview delivers them, spaced in time
  const wheel = (deltas: number[], gap: number) =>
    p.evaluate(
      async ([deltas, gap]) => {
        const st = (window as any).__typeset.reader.stage as HTMLElement;
        for (const d of deltas) {
          st.dispatchEvent(new WheelEvent('wheel', { deltaY: d, deltaMode: 0, bubbles: true, cancelable: true }));
          await new Promise(r => setTimeout(r, gap));
        }
      },
      [deltas, gap] as [number[], number],
    );
  const k0 = await cur(p);
  await wheel([100], 0); // a classic notch
  expect(await rest()).toBe(k0 + 1);
  await wheel(Array(12).fill(100), 30); // a spin: every notch counts
  expect(await rest()).toBe(k0 + 13);
  await p.waitForTimeout(500);
  await wheel(Array(8).fill(12.5), 40); // eighth-notch steps, turned slowly
  expect(await rest()).toBe(k0 + 14);
  await p.waitForTimeout(500);
  await wheel([3.1, 7.4, 14.9, 22.3, 25.8, 21.6, 15.2, 9.3, 4.1], 16); // a trackpad push of a fifth of a column
  expect(await rest()).toBe(k0 + 15);
  await p.waitForTimeout(500);
  await wheel([1.2, 2.1, 1.4], 16); // a brush does nothing
  expect(await rest()).toBe(k0 + 15);
  await p.waitForTimeout(500);
  await wheel([-153], 0); // WebKitGTK's notch, backwards
  expect(await rest()).toBe(k0 + 14);
});
