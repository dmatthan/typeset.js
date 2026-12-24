/** Tests turning pages with keys, the wheel, a trackpad and a drag, and a gesture made during a
 *  turn. */
import { cur, expect, openSample, settled, test, toChapterOne, turn, withSample } from './fixtures';

test('less motion is the default, and a key turns the page at once', async ({ browser }, info) => {
  // This test has a context of its own, because the pages of the others follow the system's setting
  // (base.ts).
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL });
  await withSample(ctx);
  const p = await ctx.newPage();
  await openSample(p);
  await p.evaluate(() => (window as any).__typeset.reader.jump(6));
  const k = await p.evaluate(() => (window as any).__typeset.reader.cur);
  const turned = await p.evaluate(
    () =>
      new Promise<[number, boolean]>(done => {
        const r = (window as any).__typeset.reader;
        dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
        // In the next frame the page has turned and nothing moves.
        requestAnimationFrame(() => done([r.cur, r.motion.moving]));
      }),
  );
  expect(turned).toEqual([k + 1, false]);
  // The switch is on the Style page of the panel.
  await p.keyboard.press('s');
  await p.keyboard.press('c');
  await expect(p.getByRole('switch', { name: 'Less motion' })).toHaveAttribute('aria-checked', 'true');
  await ctx.close();
});

test("a trackpad's swipe turns one page, however long its momentum runs", async ({ page: p }) => {
  await openSample(p);
  await p.evaluate(() => (window as any).__typeset.reader.jump(20));
  const rest = async () => {
    await p.waitForTimeout(80);
    await settled(p);
    await p.waitForTimeout(300);
    return cur(p);
  };
  // Sends wheel events as a trackpad does, 16 ms apart. With `legacy` they have a `wheelDelta` of
  // three times the delta, as in Safari and Chrome on a Mac.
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
  // Momentum falls slowly, often with the same value twice, for a second or more. A flick adds up
  // to thousands of pixels, which is the width of several columns.
  const tail = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => Math.max(1, +(from * 0.97 ** Math.floor(i / 2)).toFixed(1)));
  const k0 = await cur(p);
  // A swipe on a Mac with a second of momentum turns one page.
  await swipe([1.5, 4.2, 9.8, 18.4, 27.1, 33.6, ...tail(31, 60)], true);
  expect(await rest()).toBe(k0 + 1);
  // Chrome on Linux sends whole steps, of 20 px and more. They turn one page, not one for each
  // event.
  await swipe([3, 8, 15, 24, 33, 41, 47, 50, ...tail(50, 70).map(Math.round)]);
  expect(await rest()).toBe(k0 + 2);
  // A second swipe during the momentum of the first turns the next page.
  await swipe([2, 7, 16, 28, 36, ...tail(34, 14), 4, 11, 24, 37, 41, ...tail(38, 30)], true);
  expect(await rest()).toBe(k0 + 4);
  // A swipe the other way turns back.
  await swipe([-2, -9, -21, -34, -30, ...tail(-26, 20)], true);
  expect(await rest()).toBe(k0 + 3);
  // A light touch turns nothing.
  await swipe([1.2, 2.1, 1.4]);
  expect(await rest()).toBe(k0 + 3);
  // The first event is like a notch of a mouse wheel (a whole 120), but the next ones are not.
  await swipe([120, 96, 140, 131, ...tail(120, 50).map(Math.round)]);
  expect(await rest()).toBe(k0 + 4);
});

test('a drag past either end moves the track a little, and back with the hand', async ({ page: p }) => {
  await openSample(p);
  const r = await p.evaluate(() => {
    const rd = (window as any).__typeset.reader,
      m = rd.motion,
      ends = [0, m.host.max()];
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

test('one notch of a mouse wheel turns one page', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const k0 = await cur(p);
  await p.mouse.move(640, 400);
  await p.mouse.wheel(0, 100);
  await expect.poll(() => cur(p)).toBe(k0 + 1);
  await settled(p);
  expect(await cur(p)).toBe(k0 + 1);
});

test('a drag moves the track with the pointer and ends at the nearest column', async ({ page: p }) => {
  // The drag starts beside the text, because a mouse drag in the text selects.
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
    await p.waitForTimeout(120); // after a pause, the release has no speed
    await p.mouse.up();
    await settled(p);
    return mid;
  };
  expect((await drag(0.3)) - k0).toBeCloseTo(0.3, 1);
  expect(await cur(p)).toBe(k0); // 0.3 of a column returns
  expect((await drag(0.7)) - k0).toBeCloseTo(0.7, 1);
  expect(await cur(p)).toBe(k0 + 1); // 0.7 of a column goes on to the next
});

test('with less motion a key turns at once, and a released drag still moves to its column', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  await p.evaluate(() => {
    (window as any).__typeset.settings.motion = 'reduce';
  });
  const k0 = await cur(p);
  // A key turns the page at once, with no frames in between.
  await p.keyboard.press('ArrowRight');
  expect(await p.evaluate(() => (window as any).__typeset.reader.motion.p)).toBe(k0 + 1);
  // After a drag of 0.7 of a column, the track goes on to the next column over a few frames, not in
  // one.
  const P = await p.evaluate(() => (window as any).__typeset.reader.M.P);
  await p.mouse.move(1260, 500);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) {
    await p.mouse.move(1260 - (i * P * 0.7) / 10, 500);
    await p.waitForTimeout(16);
  }
  // Records the position in every frame, from just before the release.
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
  // Some frames are on the way to the end, so it is not a single jump.
  const between = trail.filter(x => x > k0 + 1.72 && x < k0 + 1.99);
  expect(between.length).toBeGreaterThan(1);
  // It takes only a few frames, which is less than a turn.
  expect(trail.length).toBeLessThan(15);
});

test('during a turn one more gesture is kept, and key repeats are ignored', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const k0 = await cur(p);
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowRight');
  // The first press turns the page. Only one of the two presses during that turn is kept.
  await expect.poll(() => cur(p)).toBe(k0 + 2);
  await settled(p);
  expect(await cur(p)).toBe(k0 + 2);
  // A repeated keydown, which the system sends for a held key, starts no turn.
  const [before, after, moving] = await p.evaluate(() => {
    const m = (window as any).__typeset.reader.motion,
      t = m.target;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: true }));
    return [t, m.target, m.moving];
  });
  expect([after, moving]).toEqual([before, false]);
});

test('a key or a press in the margin turns the page once, however long it is held', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const k0 = await cur(p);
  await p.keyboard.down('ArrowRight');
  await expect.poll(() => cur(p)).toBe(k0 + 1);
  await p.waitForTimeout(600); // longer than a press, with nothing to wait for
  await p.keyboard.up('ArrowRight');
  await settled(p);
  expect(await cur(p)).toBe(k0 + 1);
  // A press in the margin turns all the columns in view, as a click does.
  const N = await p.evaluate(() => (window as any).__typeset.reader.M.N);
  await p.mouse.move(1260, 500);
  await p.mouse.down();
  await p.waitForTimeout(600);
  expect(await cur(p)).toBe(k0 + 1);
  await p.mouse.up();
  await expect.poll(() => cur(p)).toBe(k0 + 1 + N);
  await settled(p);
  expect(await cur(p)).toBe(k0 + 1 + N);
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

test('every wheel notch counts, partial ones add up, and a short push turns the page', async ({ page: p }) => {
  await openSample(p);
  await p.evaluate(() => (window as any).__typeset.reader.jump(20));
  // These waits are part of the input. A wheel gesture ends after a time without events (`QUIET` in
  // wheel.ts), so the pauses make each spin a separate gesture.
  const rest = async () => {
    await p.waitForTimeout(80);
    await settled(p);
    await p.waitForTimeout(250);
    return cur(p);
  };
  // Sends wheel events as a browser does, spaced in time.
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
  await wheel([100], 0); // one notch
  expect(await rest()).toBe(k0 + 1);
  await wheel(Array(12).fill(100), 30); // a spin of twelve notches
  expect(await rest()).toBe(k0 + 13);
  await p.waitForTimeout(500);
  await wheel(Array(8).fill(12.5), 40); // eight steps of an eighth of a notch, turned slowly
  expect(await rest()).toBe(k0 + 14);
  await p.waitForTimeout(500);
  await wheel([3.1, 7.4, 14.9, 22.3, 25.8, 21.6, 15.2, 9.3, 4.1], 16); // a trackpad push of a fifth of a column
  expect(await rest()).toBe(k0 + 15);
  await p.waitForTimeout(500);
  await wheel([1.2, 2.1, 1.4], 16); // a light touch turns nothing
  expect(await rest()).toBe(k0 + 15);
  await p.waitForTimeout(500);
  await wheel([-153], 0); // WebKitGTK's notch, backwards
  expect(await rest()).toBe(k0 + 14);
});
