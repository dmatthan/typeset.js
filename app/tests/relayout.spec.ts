/** Tests a new layout after a change of text size, font or window: the place in the book is kept,
 *  and the page changes in one step. */
import type { Page } from '@playwright/test';
import { expect, laidOut, laidOutWhole, openSample, settled, test, toChapterOne } from './fixtures';

const anchor = (p: Page) =>
  p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    return JSON.stringify(r.strip.anchorAt(r.cur));
  });

/** Waits until the whole book is laid out for a window `w` wide and nothing moves. */
const laidAt = async (p: Page, w: number) => {
  // The width is set as soon as the window changes, and the rest when the text is laid out for it.
  await p.waitForFunction(w => {
    const r = (window as any).__typeset.reader,
      to = r.measure();
    return r.M.W === w && (['H', 'N', 'fs', 'colW', 'rows'] as const).every(k => r.M[k] === to[k]);
  }, w);
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  await settled(p);
};

/** Waits until the whole book is laid out at another text size than `fs` and nothing moves. */
const fsChanged = async (p: Page, fs: number) => {
  await p.waitForFunction(fs => (window as any).__typeset.reader.M.fs !== fs, fs);
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  await settled(p);
};

test('a change of size, font or window keeps the old page until the new one is ready', async ({ page: p }) => {
  // In a window of this size, the first estimate of the number of pages is wrong.
  await p.setViewportSize({ width: 1000, height: 640 });
  await openSample(p);
  // The numbers of the pages in this chapter are estimated wrongly too.
  await p.evaluate(() => (window as any).__typeset.reader.jump(14));
  await settled(p);
  await p.mouse.move(500, 300);
  // Checks every frame during a new layout:
  // - The columns do not overlap, and each line is within its column.
  // - The old page is never drawn with the new size, font or spacing.
  // - A fading copy covers the page only when the new page is under it. Over the old page it would
  //   hide that page, and what the user does there, for as long as the layout takes.
  // - While the window changes size, the page is in its middle. This is read in a ResizeObserver
  //   that is made after the reader's own, because observers run in the order they were made.
  const watch = () =>
    p.evaluate(() => {
      const w = window as any;
      w.bad = [];
      w.watching = true;
      w.held = 0;
      w.settling = 0;
      const stage = document.querySelector<HTMLElement>('.stage')!,
        r = w.__typeset.reader;
      const VARS = ['--f-text', '--fs', '--lh', '--colW', '--ls', '--ws', '--wb', '--fvs'];
      const vars = () => {
        const s = getComputedStyle(stage);
        return VARS.map(v => s.getPropertyValue(v)).join('|');
      };
      const was = vars(),
        old = new WeakSet(stage.querySelectorAll(':scope > .track .col'));
      const inView = () =>
        [...stage.querySelectorAll<HTMLElement>(':scope > .track .col')].filter(
          c => +c.dataset.col! >= r.cur && +c.dataset.col! < r.cur + r.M.N,
        );
      const check = () => {
        if (!w.watching) return;
        const cols = inView(),
          rs = cols.map(c => c.getBoundingClientRect());
        for (let i = 0; i < rs.length; i++)
          for (let j = i + 1; j < rs.length; j++)
            if (Math.min(rs[i].right, rs[j].right) - Math.max(rs[i].left, rs[j].left) > 1)
              w.bad.push('columns over each other');
        cols.forEach((c, i) => {
          for (const ln of c.querySelectorAll('.ln:not(.brk)')) {
            const g = document.createRange();
            g.selectNodeContents(ln);
            const b = g.getBoundingClientRect();
            // A mark at the end of a line hangs in the margin by about 4 px.
            if (b.width && b.right > rs[i].right + 6) {
              w.bad.push(`a line past its column by ${Math.round(b.right - rs[i].right)}`);
              break;
            }
          }
        });
        if (cols.some(c => old.has(c)) && vars() !== was) w.bad.push('the page as it was, drawn with the new style');
        if (document.querySelector('.hold')) {
          w.held++;
          if (cols.some(c => old.has(c))) w.bad.push('a copy over a page not yet set');
        }
        if (w.__typeset.ui.settling) w.settling++;
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
      new ResizeObserver(() => {
        if (!w.watching) return;
        const cs = inView().map(c => c.getBoundingClientRect()),
          st = stage.getBoundingClientRect();
        if (!cs.length) return;
        const mid = (Math.min(...cs.map(c => c.left)) + Math.max(...cs.map(c => c.right))) / 2;
        if (Math.abs(mid - (st.left + st.width / 2)) > 2)
          w.bad.push(`off the middle of the window by ${Math.round(mid - (st.left + st.width / 2))}`);
      }).observe(stage);
    });
  const seen = () =>
    p.evaluate(() => {
      const w = window as any;
      w.watching = false;
      return { bad: [...new Set(w.bad)], held: w.held, settling: w.settling };
    });

  // Changes the text size. The page's number may only be the old one or the final one, never an
  // estimate. The first call is for the section in view. The calls for the rest take 300 ms longer
  // here, as on a phone.
  await p.evaluate(() => {
    const core = (window as any).__typeset.reader.core,
      layout = core.layout.bind(core);
    core.layout = (id: string, secs: number[], ...how: unknown[]) =>
      secs.length === 1
        ? layout(id, secs, ...how)
        : new Promise(r => setTimeout(r, 300)).then(() => layout(id, secs, ...how));
  });
  await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
  const was = await p.locator('.pn').allTextContents();
  await watch();
  await p.evaluate(() => {
    const w = window as any;
    w.numbers = new Set();
    const look = () => {
      for (const n of document.querySelectorAll<HTMLElement>('.pn'))
        if (+getComputedStyle(n).opacity > 0.05) w.numbers.add(n.textContent);
      if (w.watching) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await p.evaluate(() => {
    const w = window as any;
    w.__typeset.settings.step = 6;
    return w.__typeset.reader.settingsChanged();
  });
  await laidOut(p);
  await expect(p.locator('.hold')).toHaveCount(0);
  const shown: string[] = await p.evaluate(() => [...(window as any).numbers]),
    last = await p.locator('.pn').allTextContents();
  expect(
    shown.filter(n => !was.includes(n) && !last.includes(n)),
    `${was} then ${last}`,
  ).toEqual([]);
  expect((await seen()).bad).toEqual([]);

  // Changes the font as the panel does: the setting at once, and the text 60 ms later.
  await watch();
  await p.evaluate(async () => {
    const w = window as any;
    w.__typeset.settings.theme = 'slate';
    await new Promise(r => setTimeout(r, 60));
    return w.__typeset.reader.settingsChanged();
  });
  await laidOut(p);
  await expect(p.locator('.hold')).toHaveCount(0);
  expect((await seen()).bad).toEqual([]);

  // Makes the window narrower in steps. The page stays in its middle until the new layout.
  await watch();
  for (const w of [900, 820, 760]) {
    await p.setViewportSize({ width: w, height: 640 });
    await p.waitForTimeout(40);
  }
  // After the new layout the page is within the window. Only the columns in view count, because
  // those built ahead are under the curtains at the sides.
  const inside = () =>
    p.evaluate(() => {
      const r = (window as any).__typeset.reader;
      return [...document.querySelectorAll<HTMLElement>('.stage > .track .col')]
        .filter(c => +c.dataset.col! >= r.cur && +c.dataset.col! < r.cur + r.M.N)
        .map(c => c.getBoundingClientRect())
        .every(b => b.left >= 0 && b.right <= innerWidth);
    });
  // The layout starts 140 ms after the last size that the reader has seen, which on a busy machine
  // may be the second of the three.
  await p.waitForTimeout(200);
  await expect.poll(inside).toBe(true);
  await laidOut(p);
  await expect(p.locator('.hold')).toHaveCount(0);
  expect((await seen()).bad).toEqual([]);

  // A change of height by a few pixels, as from a phone's bars, starts no layout.
  await watch();
  await p.setViewportSize({ width: 760, height: 636 });
  await p.waitForTimeout(400);
  const still = await seen();
  expect(still).toEqual({ bad: [], held: 0, settling: 0 });
});

test('a change of size moves the top line to its new place as the old page fades', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  // The user's place is the line at the top of the page.
  const at = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      a = r.strip.anchorAt(r.cur),
      h = r.strip.keyIndex.get(a.key);
    return { off: a.off, sec: h[0], b: h[1] };
  });
  // Stops the fade at its last frame.
  await p.evaluate(() => {
    const w = window as any;
    w.caught = false;
    const look = () => {
      const as = [...document.querySelectorAll('.hold, .held')].flatMap(e => e.getAnimations());
      if (as.length) {
        for (const a of as) {
          a.pause();
          a.currentTime = Number(a.effect!.getTiming().duration);
        }
        w.caught = true;
        return;
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await p.evaluate(() => {
    const w = window as any;
    w.__typeset.settings.step = 7;
    return w.__typeset.reader.settingsChanged();
  });
  await expect.poll(() => p.evaluate(() => (window as any).caught)).toBe(true);
  const [held, live] = await p.evaluate(at => {
    const r = (window as any).__typeset.reader;
    // `first` is the first line of the old page, in the copy. `ln` is the line that has its words
    // on the new page.
    const first = document.querySelector('.held .col .ln:not(.brk)')!.getBoundingClientRect();
    const lines = [...document.querySelectorAll<HTMLElement>('.stage > .track .col')]
      .filter(c => {
        const k = +c.dataset.col!;
        return k >= r.cur && k < r.cur + r.M.N && r.strip.itemAt(k)?.sec === at.sec;
      })
      .flatMap(c => [...c.querySelectorAll<HTMLElement>(`.ln[data-b="${at.b}"]`)])
      .filter(l => +l.dataset.s! <= at.off);
    const ln = lines.sort((a, z) => +z.dataset.s! - +a.dataset.s!)[0].getBoundingClientRect();
    return [
      [first.left, first.top],
      [ln.left, ln.top],
    ];
  }, at);
  expect(Math.abs(held[0] - live[0]), `${held} ${live}`).toBeLessThanOrEqual(2);
  expect(Math.abs(held[1] - live[1]), `${held} ${live}`).toBeLessThanOrEqual(2);
});

test('a change of window or text size keeps the place in the text', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  await p.keyboard.press('ArrowRight');
  await settled(p);
  const a = JSON.parse(await anchor(p));
  await p.setViewportSize({ width: 900, height: 700 });
  await laidAt(p, 900);
  const b = JSON.parse(await anchor(p));
  expect(b.key).toBe(a.key);
  const fs = await p.evaluate(() => (window as any).__typeset.reader.M.fs);
  await p.keyboard.press('s');
  await p.keyboard.press('=');
  await p.keyboard.press('=');
  await p.keyboard.press('Escape');
  await fsChanged(p, fs);
  const c = JSON.parse(await anchor(p));
  expect(c.key).toBe(a.key);
});

test('a window made narrower and wide again shows the page it began with', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const wide = p.viewportSize()!;
  for (let i = 0; i < 3; i++) {
    await p.keyboard.press('ArrowRight');
    await settled(p);
    const at = await anchor(p);
    for (const width of [420, 340, 380]) {
      await p.setViewportSize({ width, height: 600 });
      await laidAt(p, width);
    }
    await p.setViewportSize(wide);
    await laidAt(p, wide.width);
    expect(await anchor(p)).toBe(at);
  }
});

test('a passage that was gone to stays in view when the window changes', async ({ page: p }) => {
  await openSample(p);
  await laidOutWhole(p);
  const wide = p.viewportSize()!;
  const last = await p.evaluate(async () => {
    const { reader } = (window as any).__typeset;
    reader.finder.query = 'the';
    await reader.finder.run();
    return reader.finder.hits.length - 1;
  });
  // Results at different heights on their pages.
  for (const part of [0.2, 0.35, 0.5, 0.65, 0.8]) {
    await p.evaluate(i => (window as any).__typeset.reader.finder.go(i), Math.round(last * part));
    const shown = () =>
      p.evaluate(() => {
        const { reader } = (window as any).__typeset;
        return reader.focusCols().includes(reader.finder.colOf(reader.finder.hits[reader.finder.cur]));
      });
    await expect.poll(shown).toBe(true);
    await settled(p);
    await p.setViewportSize({ width: 420, height: 600 });
    await laidAt(p, 420);
    expect(await shown(), `result at ${part} of the book, narrower`).toBe(true);
    await p.setViewportSize(wide);
    await laidAt(p, wide.width);
    expect(await shown(), `result at ${part} of the book, wide again`).toBe(true);
  }
});

test("a newer change stops the older one's layout of the rest of the book", async ({ page: p }) => {
  await openSample(p);
  // Records each layout that the engine is asked for: its text size and its number of sections,
  // where 0 means all of them.
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      core = r.core,
      layout = core.layout.bind(core);
    (window as any).__asked = [];
    core.layout = (id: string, secs: number[], prm: { size: number }, files: unknown) => {
      (window as any).__asked.push([prm.size, secs.length]);
      return layout(id, secs, prm, files);
    };
  });
  const asked = () => p.evaluate(() => (window as any).__asked as [number, number][]);
  // Makes a change, and another while the engine lays out the rest of the book for the first.
  await step(p);
  await p.waitForFunction(() => (window as any).__asked.length >= 2);
  const first = (await asked())[0][0];
  await step(p);
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  const all = await asked(),
    second = all.find(([s]) => s !== first)![0];
  const n = (await p.evaluate(() => (window as any).__typeset.reader.book.sections.length)) as number;
  // The engine is never asked for the whole book at once.
  expect(all.filter(([, k]) => k === 0 || k >= n)).toEqual([]);
  // After the second change has begun, nothing is asked for the first.
  const from = all.findIndex(([s]) => s === second);
  expect(all.slice(from).filter(([s]) => s === first)).toEqual([]);
  // The whole book is laid out for the second change.
  expect(
    await p.evaluate(() => {
      const r = (window as any).__typeset.reader;
      return r.strip.layouts.size === r.book.sections.length && r.M.fs;
    }),
  ).toBe(second);
});

test('reader.whole resolves when a newer change replaces the one it waited for', async ({ page: p }) => {
  await openSample(p);
  const answered = await p.evaluate(async () => {
    const v = (window as any).__typeset,
      r = v.reader;
    v.settings.step += 1;
    r.settingsChanged();
    const waiting = r.whole;
    await new Promise(res => setTimeout(res, 30));
    v.settings.step += 1;
    r.settingsChanged();
    return Promise.race([waiting.then(() => true), new Promise(res => setTimeout(() => res(false), 15000))]);
  });
  expect(answered).toBe(true);
});

test('a change of type is kept when another layout starts before it is on the page', async ({ page: p }) => {
  await openSample(p);
  const bold = () => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--wb'));
  const was = await bold();
  await p.evaluate(() => {
    const v = (window as any).__typeset;
    v.setOption(v.themeById(v.settings.theme), 'boldText', true);
    void v.reader.settingsChanged();
    void v.reader.relayout();
  });
  await expect.poll(bold).not.toBe(was);
});

/** Records the text sizes that the engine is asked for, in order. With `held`, the engine's first
 *  answer waits until `window.__let` is called. */
const sizesAsked = (p: Page, held = false) =>
  p.evaluate(held => {
    const w = window as any,
      core = w.__typeset.reader.core,
      layout = core.layout.bind(core);
    w.__sizes = [];
    let first = held ? new Promise(r => (w.__let = r)) : null;
    core.layout = async (id: string, secs: number[], prm: { size: number }, files: unknown) => {
      if (w.__sizes.at(-1) !== prm.size) w.__sizes.push(prm.size);
      const wait = first;
      first = null;
      await wait;
      return layout(id, secs, prm, files);
    };
  }, held);
const step = (p: Page) =>
  p.evaluate(() => {
    const v = (window as any).__typeset;
    v.settings.step += 1;
    void v.reader.settingsChanged();
  });
const size = (p: Page) => p.evaluate(() => (window as any).__typeset.reader.M.fs as number);

test('a key for the text size takes effect without waiting for a timer', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('s');
  await expect(p.getByRole('dialog')).toBeVisible();
  const was = await size(p);
  await p.evaluate(() => (window.setTimeout = (() => 0) as unknown as typeof setTimeout));
  await p.keyboard.press('=');
  await expect.poll(() => size(p)).toBeGreaterThan(was);
});

test('changes made during a layout wait for it and are applied together', async ({ page: p }) => {
  await openSample(p);
  await sizesAsked(p, true);
  const was = await size(p);
  for (let i = 0; i < 4; i++) await step(p);
  await p.evaluate(() => (window as any).__let());
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  await expect.poll(() => size(p)).toBeGreaterThan(was + 1);
  // The engine is asked for the first size and the last, and for none between.
  const asked = await p.evaluate(() => (window as any).__sizes as number[]);
  expect(asked).toHaveLength(2);
  expect(asked[1]).toBe(await size(p));
});

test('a font that is still loading does not delay a later change', async ({ page: p }) => {
  let fetched = () => {};
  const asked = new Promise<void>(r => (fetched = r));
  await p.route('**/fonts/Fraunces.ttf', () => fetched()); // the request never gets an answer
  await openSample(p);
  const was = await size(p);
  const choose = (theme: string) =>
    p.evaluate(theme => {
      const v = (window as any).__typeset;
      v.settings.theme = theme;
      void v.reader.settingsChanged();
    }, theme);
  await choose('warm');
  await asked;
  await choose('book');
  await step(p);
  await expect.poll(() => size(p)).toBeGreaterThan(was);
});

test('a layout that fails part way ends, and the next one completes the book', async ({ page: p }) => {
  await openSample(p);
  await p.evaluate(() => {
    const v = (window as any).__typeset,
      core = v.reader.core,
      layout = core.layout.bind(core);
    let calls = 0;
    core.layout = (...a: unknown[]) => (++calls === 2 ? Promise.reject(new Error('no typeface')) : layout(...a));
    v.settings.step += 1;
    void v.reader.settingsChanged();
  });
  await expect(p.locator('.toast')).toContainText('no typeface');
  const settledWhole = await p.evaluate(() =>
    Promise.race([
      (window as any).__typeset.reader.whole.then(() => true),
      new Promise(r => setTimeout(() => r(false), 2000)),
    ]),
  );
  expect(settledWhole).toBe(true);
  // Any new layout completes the book. Here the size has not changed.
  await p.evaluate(() => void (window as any).__typeset.reader.relayout());
  await laidOutWhole(p);
});

test('with reduced motion, a new layout makes no copy of the page', async ({ page: p }) => {
  await openSample(p);
  const copies = await p.evaluate(async () => {
    const v = (window as any).__typeset;
    v.settings.motion = 'reduce';
    let copies = 0;
    new MutationObserver(ms => {
      for (const m of ms) for (const n of m.addedNodes) if (n instanceof Element && n.matches('.hold')) copies++;
    }).observe(document.querySelector('.stage')!, { childList: true });
    v.settings.step += 1;
    await v.reader.settingsChanged();
    return copies;
  });
  expect(copies).toBe(0);
});
