/** The text set again (a size, a face, the window): the place kept, the change seen at once. */
import type { Page } from '@playwright/test';
import { expect, laidOut, laidOutWhole, openSample, settled, test, toChapterOne } from './fixtures';

const anchor = (p: Page) =>
  p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    return JSON.stringify(r.strip.anchorAt(r.cur));
  });

/** Set again for a window `w` wide: measured, the whole book laid out, landed. */
const laidAt = async (p: Page, w: number) => {
  await p.waitForFunction(w => (window as any).__typeset.reader.M?.W === w, w);
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  await settled(p);
};

/** Set again at another size than `fs`: measured, the whole book laid out, landed. */
const fsChanged = async (p: Page, fs: number) => {
  await p.waitForFunction(fs => (window as any).__typeset.reader.M.fs !== fs, fs);
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  await settled(p);
};

test('set again (a size, a face, the window): the page as it was until the new one is set, then both at once; nothing held over it meanwhile', async ({
  page: p,
}) => {
  // (a window where the first pass's page count is not the book's)
  await p.setViewportSize({ width: 1000, height: 640 });
  await openSample(p);
  // (in a chapter whose pages the first pass guesses wrongly at this size)
  await p.evaluate(() => (window as any).__typeset.reader.jump(14));
  await settled(p);
  await p.mouse.move(500, 300);
  // every frame: the page shown whole (each line within its column, the columns apart);
  // the page as it was drawn as it was (a size, a face, spacing come with the page set for
  // them, never before it); a copy fading over the page only once the new one is under it
  // (never over one still being set: it would hide the page, and what is done to it, for
  // the wait); while the window changes size, the page in its middle (read once the reader
  // has heard of the size: resize observers run in the order they were made)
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
            // (a mark at a line's end hangs in the margin, some 4 px of it)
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

  // a size: the page's number, the old then the last (the whole book's layout as slow as a
  // phone's, so that the first pass's estimate would show)
  await p.evaluate(() => {
    const core = (window as any).__typeset.reader.core,
      layout = core.layout.bind(core);
    core.layout = (id: string, secs: number[], ...how: unknown[]) =>
      secs.length
        ? layout(id, secs, ...how)
        : new Promise(r => setTimeout(r, 500)).then(() => layout(id, secs, ...how));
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

  // a face, as the panel changes it (the setting at once, the text set again 60 ms later)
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

  // the window made narrower in steps: the page kept in its middle, set again once it rests
  await watch();
  for (const w of [900, 820, 760]) {
    await p.setViewportSize({ width: w, height: 640 });
    await p.waitForTimeout(40);
  }
  // set again once it rests: the page within the window (the columns in view: those built
  // ahead lie under the paper beside them)
  const inside = () =>
    p.evaluate(() => {
      const r = (window as any).__typeset.reader;
      return [...document.querySelectorAll<HTMLElement>('.stage > .track .col')]
        .filter(c => +c.dataset.col! >= r.cur && +c.dataset.col! < r.cur + r.M.N)
        .map(c => c.getBoundingClientRect())
        .every(b => b.left >= 0 && b.right <= innerWidth);
    });
  // (it does 140 ms after the last size it heard of, which on a busy machine is the second here)
  await p.waitForTimeout(200);
  await expect.poll(inside).toBe(true);
  await laidOut(p);
  await expect(p.locator('.hold')).toHaveCount(0);
  expect((await seen()).bad).toEqual([]);

  // a few pixels' change of height that sets nothing again (a phone's bars): nothing at all
  await watch();
  await p.setViewportSize({ width: 760, height: 636 });
  await p.waitForTimeout(400);
  const still = await seen();
  expect(still).toEqual({ bad: [], held: 0, settling: 0 });
});

test('set again, the line being read travels to its new place as the old page fades into the new', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  // where the reader is: the line at the head of the page
  const at = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      a = r.strip.anchorAt(r.cur),
      h = r.strip.keyIndex.get(a.key);
    return { off: a.off, sec: h[0], b: h[1] };
  });
  // the fade, caught at its last frame and kept there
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
    // the copy's: the first line of the page it shows; the page's: the line with those words now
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

test('resize and type size keep the sentence', async ({ page: p }) => {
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

test('a change made while the rest of the book is still being set goes first: the rest is asked of the engine a few chapters at a time, and a superseded change asks no more', async ({
  page: p,
}) => {
  await openSample(p);
  // every layout asked of the engine: its size, and how many chapters (none: all of them)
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
  const step = () =>
    p.evaluate(() => {
      const v = (window as any).__typeset;
      v.settings.step += 1;
      v.reader.settingsChanged();
    });
  const asked = () => p.evaluate(() => (window as any).__asked as [number, number][]);
  // a step; once the engine is setting the rest of the book for it, another
  await step();
  await p.waitForFunction(() => (window as any).__asked.length >= 2);
  const first = (await asked())[0][0];
  await step();
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  const all = await asked(),
    second = all.find(([s]) => s !== first)![0];
  const n = (await p.evaluate(() => (window as any).__typeset.reader.book.sections.length)) as number;
  // never the whole book at once
  expect(all.filter(([, k]) => k === 0 || k >= n)).toEqual([]);
  // the first change asks nothing once the second has begun
  const from = all.findIndex(([s]) => s === second);
  expect(all.slice(from).filter(([s]) => s === first)).toEqual([]);
  // and the second's book is whole
  expect(
    await p.evaluate(() => {
      const r = (window as any).__typeset.reader;
      return r.strip.layouts.size === r.book.sections.length && r.M.fs;
    }),
  ).toBe(second);
});

test("what waits for the whole book set (a page's goto, a test) is answered when a newer change sets it, not left waiting", async ({
  page: p,
}) => {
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

test('a change of type is not lost when the window is laid out again before it is on the page', async ({ page: p }) => {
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

/** The sizes the engine is asked for, one after another; with `held`, its first answer waits for
 *  `window.__let`. */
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

test('a press of the size control is answered at once: nothing waits for a timer', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('s');
  await expect(p.getByRole('dialog')).toBeVisible();
  const was = await size(p);
  await p.evaluate(() => (window.setTimeout = (() => 0) as unknown as typeof setTimeout));
  await p.keyboard.press('=');
  await expect.poll(() => size(p)).toBeGreaterThan(was);
});

test('changes made while the text is being set for one wait for it, and go in together', async ({ page: p }) => {
  await openSample(p);
  await sizesAsked(p, true);
  const was = await size(p);
  for (let i = 0; i < 4; i++) await step(p);
  await p.evaluate(() => (window as any).__let());
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  await expect.poll(() => size(p)).toBeGreaterThan(was + 1);
  // (the first, then the last of them: none between)
  const asked = await p.evaluate(() => (window as any).__sizes as number[]);
  expect(asked).toHaveLength(2);
  expect(asked[1]).toBe(await size(p));
});

test('a typeface still on its way holds up no change made after', async ({ page: p }) => {
  let fetched = () => {};
  const asked = new Promise<void>(r => (fetched = r));
  await p.route('**/fonts/Fraunces.ttf', () => fetched()); // (never answered)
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

test('a layout that fails part way leaves nothing waiting, and the next one completes it', async ({ page: p }) => {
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
  // (asked for by anything: here, the window laid out again at the size it has)
  await p.evaluate(() => void (window as any).__typeset.reader.relayout());
  await laidOutWhole(p);
});

test('with less motion, no copy of the page is made as the text is set again', async ({ page: p }) => {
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
