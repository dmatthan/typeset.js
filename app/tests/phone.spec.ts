import type { Page } from '@playwright/test';
import { phone } from './base';
import { cur, expect, fillWindow, firstCol, openFile, openSample, settled, test } from './fixtures';

// A phone shows one column at a time. A tap in the outer fifth of the page turns it, a tap in the
// middle shows the bar, and key hints are hidden. The browser is the project's: Chromium, or WebKit
// as on an iPhone. Firefox cannot emulate a phone.
test.use(phone);

/** A finger's pointer events at points of the page, sent to the element under the first of them, or
 *  to `on`. `hold` is the time before the last. */
const finger = (
  p: Page,
  events: [type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number][],
  { on = '', hold = 0 } = {},
) =>
  p.evaluate(
    async ({ events, on, hold }) => {
      const [, x, y] = events[0];
      const el = on ? document.querySelector(on)! : document.elementFromPoint(x, y)!;
      for (const [i, [type, clientX, clientY]] of events.entries()) {
        if (hold && i === events.length - 1) await new Promise(r => setTimeout(r, hold));
        el.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 7,
            pointerType: 'touch',
            isPrimary: true,
            clientX,
            clientY,
            bubbles: true,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        );
      }
    },
    { events, on, hold },
  );
/** A drag from one x to another, in ten steps. */
const drag = (p: Page, from: number, to: number, y: number) =>
  finger(p, [
    ['pointerdown', from, y],
    ...Array.from({ length: 10 }, (_, i): ['pointermove', number, number] => [
      'pointermove',
      from + ((to - from) * (i + 1)) / 10,
      y,
    ]),
    ['pointerup', to, y],
  ]);

async function open(p: Page) {
  await openSample(p);
  await fillWindow(p);
  await p.evaluate(() => (window as any).__typeset.reader.jump(10));
  await settled(p);
}

/** Selects the words `from` to `to` of a line in the column in view, as the phone's selection
 *  handles would. A test cannot use the system's handles or its menu. */
async function select(p: Page, line: number | 'last', from = 1, to = 4) {
  return p.evaluate(
    ({ line, from, to }) => {
      const r = (window as any).__typeset.reader;
      const lns = [...document.querySelectorAll<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`)];
      const ln = lns[line === 'last' ? lns.length - 1 : line];
      const t = [...ln.childNodes].find(n => n.nodeType === 3 && /\S+\s+\S+\s+\S+\s+\S+/.test(n.textContent!)) as Text;
      const words = [...t.data.matchAll(/\S+/g)];
      getSelection()!.setBaseAndExtent(t, words[from].index!, t, words[to].index! + words[to][0].length);
      const b = getSelection()!.getRangeAt(0).getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, text: getSelection()!.toString() };
    },
    { line, from, to },
  );
}
const box = (p: Page) =>
  p.locator('.chip-pop').evaluate(e => {
    const r = e.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  });

test('text stays justified at a large size, and is ragged only with the setting off', async ({ page: p }) => {
  await open(p);
  // `set` changes a setting as the panel does, and starts a new layout. Four steps larger, the
  // column is narrower than 24 em, and the text is still justified, as in Apple Books on a phone.
  const set = async (fn: string) => {
    const fs = await p.evaluate(fn => {
      const v = (window as any).__typeset;
      new Function('v', 'b', fn)(v, v.themeById('book'));
      const fs = v.reader.M.fs;
      v.reader.settingsChanged();
      return fs;
    }, fn);
    return fs;
  };
  const was = await set('v.settings.step = 4');
  await p.waitForFunction(fs => {
    const M = (window as any).__typeset.reader.M;
    return M.fs !== fs && M.colW < M.fs * 24;
  }, was);
  await p.evaluate(() => (window as any).__typeset.reader.whole);
  await settled(p);
  // Only the lines in the reading columns count, not those of a probe. `j` marks a justified line.
  const justified = () => p.evaluate(() => document.querySelectorAll('.col[data-col] .ln.j').length);
  expect(await justified()).toBeGreaterThan(5);
  // With the setting off, no line is justified.
  await set("v.setOption(b, 'justify', false)");
  await expect.poll(justified).toBe(0);
});

test("the system's selection stays, and the reader's menu is in a band away from it", async ({ page: p }) => {
  await open(p);
  const k = await cur(p);
  const menu = p.locator('.chip-pop');
  // The two bands that have no text: the bar's at the top and the page number's at the foot.
  const bands = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      st = r.stage.getBoundingClientRect();
    return { top: st.top + r.M.y0, foot: st.top + r.M.y0 + r.M.colH };
  });
  // The system shows its own menu close to the selection, above or below it. The reader's menu is
  // therefore in the band that is farther from the selection.
  for (const [line, band] of [
    [8, 'foot'],
    [0, 'foot'],
    ['last', 'top'],
  ] as const) {
    const sel = await select(p, line);
    await expect(menu).toBeVisible();
    await expect
      .poll(async () => {
        const m = await box(p);
        return band === 'foot' ? m.top >= bands.foot : m.bottom <= bands.top;
      })
      .toBe(true);
    const m = await box(p);
    expect(Math.min(Math.abs(m.top - sel.bottom), Math.abs(sel.top - m.bottom))).toBeGreaterThan(60);
    // The menu has no Copy, because the system's menu has one. The text stays selected with the
    // menu open.
    expect(await menu.getByRole('button', { name: 'Copy' }).count()).toBe(0);
    expect(await p.evaluate(() => getSelection()!.toString())).toBe(sel.text);
  }
  // A tap elsewhere only removes the selection. It does not turn the page or show the bar.
  await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
  const away = await p.locator('.bar').getAttribute('class');
  const st = (await p.locator('.stage').boundingBox())!;
  await p.touchscreen.tap(st.x + st.width * 0.9, st.y + st.height * 0.5);
  await expect(menu).toHaveCount(0);
  expect(await p.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
  expect(await cur(p)).toBe(k);
  expect(await p.locator('.bar').getAttribute('class')).toBe(away);
  // A colour highlights the text. Note opens a dialog that quotes it.
  const sel = await select(p, 8);
  await menu.getByRole('button', { name: 'Highlight colour 2' }).tap();
  await expect(menu).toHaveCount(0);
  expect(
    await p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.map((a: any) => a.ranges[0].quote)),
  ).toEqual([sel.text]);
  await select(p, 4);
  await menu.getByRole('button', { name: 'Note' }).tap();
  const dialog = p.locator('.dialog');
  await expect(dialog.locator('.q')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Your note' }).fill('From a phone.');
  await dialog.getByRole('button', { name: 'Done' }).tap();
  await expect(dialog).toHaveCount(0);
  expect(
    await p.evaluate(() =>
      (window as any).__typeset.reader.ownNotes.list.filter((a: any) => a.note).map((a: any) => a.note),
    ),
  ).toEqual(['From a phone.']);
});

test('a tap on a highlight opens its menu in one row, clear of the text', async ({ page: p }) => {
  await open(p);
  // Adds a highlight over three lines in the middle of the page.
  const id = await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    const lns = [...document.querySelectorAll<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`)];
    const sec = r.strip.itemAt(r.cur).sec,
      blocks = r.book.sections[sec].blocks;
    // From the middle on, the first line that has 120 characters of its paragraph still to come.
    const ln = lns.slice(Math.floor(lns.length / 2)).find(l => blocks[+l.dataset.b!].t.length - +l.dataset.s! >= 120)!;
    const b = blocks[+ln.dataset.b!],
      s0 = +ln.dataset.s!;
    const a = r.ownNotes.add([{ key: b.key, s: s0, e: s0 + 120 }], 3, 'A thought.');
    r.marking.refreshSection(sec);
    return a.id ?? a;
  });
  const marks = p.locator(`.col mark[data-a="${id}"]`);
  await expect(marks.nth(1)).toBeVisible();
  await marks.nth(1).tap();
  const pop = p.locator('.chip-pop');
  await expect(pop).toBeVisible();
  await expect(pop.getByRole('button', { name: 'Remove highlight' })).toBeVisible();
  const rows = await pop
    .locator(':scope > button')
    .evaluateAll(els => new Set(els.map(e => Math.round(e.getBoundingClientRect().top))).size);
  expect(rows, 'the menu in one row').toBe(1);
  // The menu covers no line of the page, because it is in a band without text.
  const m = (await pop.boundingBox())!;
  const over = await p.locator('.col .ln').evaluateAll(
    (els, m) =>
      els.filter(e => {
        const r = e.getBoundingClientRect();
        return r.width && r.left < m.x + m.width && r.right > m.x && r.top < m.y + m.height && r.bottom > m.y;
      }).length,
    m,
  );
  expect(over).toBe(0);
});

test('a pointerdown without a pointerup does not block later taps', async ({ page: p }) => {
  await open(p);
  const box = (await p.locator('.stage').boundingBox())!;
  const y = box.y + box.height / 2;
  // iOS sends the pointerdown and then takes the press over for its selection. The pointerup goes
  // to the system, or lands outside the page.
  const x = box.x + box.width / 2;
  await finger(p, [['pointerdown', x, y]]);
  await finger(p, [['pointerup', x, y]], { on: 'body' });
  // The next tap at the edge turns the page. It counts as one finger, not as a second beside the
  // first.
  const k = await cur(p);
  await p.touchscreen.tap(box.x + box.width * 0.92, y);
  await settled(p);
  expect(await cur(p)).toBe(k + 1);
  // When no pointerup is sent at all, the next pointerdown is still taken as a first finger.
  await finger(p, [['pointerdown', x, y]]);
  await p.touchscreen.tap(box.x + box.width * 0.92, y);
  await settled(p);
  expect(await cur(p)).toBe(k + 2);
});

test('a long press on the text is not a tap', async ({ page: p }) => {
  await open(p);
  const k = await cur(p);
  // Waits until the bar that shows when a book opens has hidden.
  await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
  const away = await p.locator('.bar').getAttribute('class');
  const st = (await p.locator('.stage').boundingBox())!;
  // A tap in the middle would show the bar, and a tap at the edge would turn the page.
  for (const at of [0.5, 0.9]) {
    const x = st.x + st.width * at,
      y = st.y + st.height * 0.5;
    await finger(
      p,
      [
        ['pointerdown', x, y],
        ['pointerup', x, y],
      ],
      { on: '.stage', hold: 700 },
    );
    await settled(p);
    expect(await cur(p)).toBe(k);
    expect(await p.locator('.bar').getAttribute('class')).toBe(away);
  }
});
test('a tap outside the menu only closes it', async ({ page: p }) => {
  await open(p);
  const k = await cur(p),
    st = (await p.locator('.stage').boundingBox())!;
  const middle = [st.x + st.width / 2, st.y + st.height * 0.2] as const,
    edge = [st.x + st.width * 0.95, st.y + st.height * 0.2] as const;
  await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
  await p.touchscreen.tap(...middle);
  await p.getByRole('button', { name: 'More' }).tap();
  await expect(p.getByRole('menu')).toBeVisible();
  await p.touchscreen.tap(...edge);
  await expect(p.getByRole('menu')).toHaveCount(0);
  await settled(p);
  expect(await cur(p)).toBe(k);
  // The next tap there turns the page.
  await p.touchscreen.tap(...edge);
  await expect.poll(() => cur(p)).toBe(k + 1);
});

test("a tap on a picture opens it large, and the tap's own click does not close it", async ({ page: p }) => {
  test.setTimeout(120000);
  await openFile(p, '../bench/fixtures/beagle.epub');
  const k = await firstCol(p, 'figure.img');
  await settled(p);
  // Waits for the click that a touch screen sends after the tap.
  const clicked = p.evaluate(
    () => new Promise<void>(r => addEventListener('click', () => r(), { capture: true, once: true })),
  );
  await p.locator(`.col[data-col="${k}"] figure.img img`).first().tap();
  await clicked;
  await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(p.locator('.lb.shown')).toBeVisible();
  expect(await p.evaluate(() => !!(window as any).__typeset.ui.lightbox)).toBe(true);
  // A tap on the large picture closes it.
  await p.locator('.lb').tap();
  await expect(p.locator('.lb')).toHaveCount(0);
});

test("a tap on a link opens its dialog, and the tap's own click does not close it", async ({ page: p }) => {
  const md =
    '---\ntitle: Linked\n---\n\n# One\n\nThe rest of the story is in [the archive](https://example.org/archive), which goes on for some time.\n';
  await openFile(p, { name: 'linked.md', buffer: Buffer.from(md) });
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    r.jump(r.strip.secStart[0]);
  });
  await settled(p);
  const clicked = p.evaluate(
    () => new Promise<void>(r => addEventListener('click', () => r(), { capture: true, once: true })),
  );
  await p.locator('.col a.ur').first().tap();
  await clicked;
  await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const ask = p.getByRole('dialog', { name: 'Open this link' });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('https://example.org/archive');
  // A tap on Cancel closes the dialog.
  await ask.getByRole('button', { name: 'Cancel' }).tap();
  await expect(ask).toHaveCount(0);
});

test('a tap at an edge or a swipe turns the page, a tap in the middle shows the bar', async ({ page: p }) => {
  await open(p);
  const M = await p.evaluate(() => {
    const m = (window as any).__typeset.reader.M;
    return { N: m.N, x0: m.x0, colW: m.colW };
  });
  expect(M.N).toBe(1);
  expect(M.x0).toBeGreaterThanOrEqual(16);
  const box = (await p.locator('.stage').boundingBox())!;
  const y = box.y + box.height / 2;
  const k = await cur(p);
  await p.touchscreen.tap(box.x + box.width * 0.92, y);
  await settled(p);
  expect(await cur(p)).toBe(k + 1);
  await p.touchscreen.tap(box.x + box.width * 0.08, y);
  await settled(p);
  expect(await cur(p)).toBe(k);
  // A tap in the middle shows the bar, and another hides it. Without the bar there is only the
  // page's number under the text. With it there are the progress line and "N of Total".
  await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
  await expect(p.locator('.pn')).toHaveText([String(k + 1)]);
  await expect(p.locator('.where')).not.toBeVisible();
  await p.touchscreen.tap(box.x + box.width * 0.5, y);
  await expect(p.locator('.bar')).not.toHaveClass(/away/);
  const N = await p.evaluate(() => (window as any).__typeset.reader.strip.N);
  await expect(p.locator('.where')).toHaveText(`${k + 1} of ${N}`);
  // Find is opened from the menu at the foot, because a phone has no / key.
  await p.getByRole('button', { name: 'More' }).tap();
  await p.getByRole('menuitem', { name: 'Find in the book' }).tap();
  await expect(p.getByRole('textbox', { name: 'Find in book' })).toBeFocused();
  await p
    .locator('.find')
    .getByRole('button', { name: /End the search/ })
    .tap();
  await expect(p.locator('.find')).toHaveCount(0);
  await expect(p.locator('.bar')).not.toHaveClass(/away/);
  await expect(p.locator('.pn')).not.toBeVisible();
  expect(await cur(p)).toBe(k);
  await p.touchscreen.tap(box.x + box.width * 0.5, y);
  await expect(p.locator('.bar')).toHaveClass(/away/);
  // A swipe to the left turns to the next page.
  await drag(p, box.x + 300, box.x + 80, y);
  await settled(p);
  expect(await cur(p)).toBe(k + 1);
  // A touch screen shows no key hints.
  await p.evaluate(() => {
    (window as any).__typeset.ui.dialog = 'settings';
  });
  await expect(p.locator('kbd').first()).toBeHidden();
});

test("a tap in the bar's band shows the bar, and the contents take the whole width", async ({ page: p }) => {
  await openSample(p);
  await fillWindow(p);
  // The page cannot be scrolled sideways.
  expect(
    await p.evaluate(() => {
      window.scrollTo(300, 0);
      return [window.scrollX, document.documentElement.scrollWidth <= innerWidth];
    }),
  ).toEqual([0, true]);
  // While the bar is hidden, a tap in its band shows it.
  await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
  const bar = (await p.locator('.bar').boundingBox())!;
  await p.touchscreen.tap(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await expect(p.locator('.bar')).not.toHaveClass(/away/);
  // The contents open from the menu at the foot.
  await p.getByRole('button', { name: 'More' }).tap();
  await p.getByRole('menuitem', { name: 'Contents' }).tap();
  await expect(p.locator('.contents')).toBeVisible();
  expect((await p.locator('.contents').boundingBox())!.width).toBeCloseTo(p.viewportSize()!.width, 0);
});

test('the settings are a dialog at the bottom edge, and the help lists the gestures', async ({ page: p }) => {
  await open(p);
  const vw = p.viewportSize()!;
  await p.evaluate(() => {
    (window as any).__typeset.ui.dialog = 'settings';
  });
  const panel = p.locator('.panel');
  await expect(panel).toBeVisible();
  // The panel is measured after it has slid in.
  await panel.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}))));
  const r = (await panel.boundingBox())!;
  expect(r.x).toBe(0);
  expect(Math.round(r.width)).toBe(vw.width);
  expect(Math.round(r.y + r.height)).toBe(vw.height);
  // The panel does not offer columns, which a phone has no room for.
  await expect(panel.getByRole('group', { name: 'Columns' })).toHaveCount(0);
  // A tap on the page beside the panel closes the panel and does not turn the page.
  const k = await cur(p);
  await p.touchscreen.tap(vw.width * 0.92, 60);
  await expect(panel).toHaveCount(0);
  // A turn would have started within the tap.
  expect([await cur(p), await p.evaluate(() => (window as any).__typeset.reader.motion.moving)]).toEqual([k, false]);
  // On a touch screen, the help lists the gestures.
  await p.evaluate(() => {
    (window as any).__typeset.ui.dialog = 'settings';
  });
  await panel.getByRole('button', { name: 'Gestures' }).tap();
  await expect(p.locator('.dialog h2')).toHaveText('Gestures');
  await expect(p.locator('.dialog')).toContainText('Tap an edge');
});

test("the browser's bars have the colour of the paper, and nothing scrolls or zooms", async ({ page: p }) => {
  const edge = () => p.evaluate(() => document.querySelector('meta[name="theme-color"]')?.getAttribute('content'));
  await openSample(p);
  // The paper of the book as it is painted.
  const paper = await p.evaluate(() => {
    const c = document.createElement('canvas').getContext('2d')!;
    c.fillStyle = getComputedStyle(document.querySelector('.reader')!).backgroundColor;
    c.fillRect(0, 0, 1, 1);
    return '#' + [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join('');
  });
  await expect.poll(edge).toBe(paper);
  // Safari colours its top bar from a fixed box at the top of the window. Without such a box it
  // blurs the top, and the reader's bar with it. The box is as high as the status bar, which has no
  // height here.
  if (p.context().browser()?.browserType().name() === 'webkit') {
    const top = () =>
      p.evaluate(() => {
        const el = document.querySelector('.edge-strip.top')!,
          s = getComputedStyle(el);
        const c = document.createElement('canvas').getContext('2d')!;
        c.fillStyle = s.backgroundColor;
        c.fillRect(0, 0, 1, 1);
        return {
          seen: s.visibility,
          position: s.position,
          wide: el.getBoundingClientRect().width / innerWidth >= 0.9,
          z: +s.zIndex,
          colour:
            '#' + [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join(''),
        };
      });
    const bar = +(await p.locator('.bar').evaluate(e => getComputedStyle(e).zIndex));
    await expect.poll(top).toMatchObject({ seen: 'visible', position: 'fixed', wide: true, colour: paper });
    expect((await top()).z).toBeGreaterThan(bar);
  }
  // The page itself never zooms.
  expect(await p.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe('pan-x pan-y');
  // Controls at the bottom of the screen take the focus, and nothing scrolls.
  await p.evaluate(() => {
    (window as any).__typeset.ui.dialog = 'settings';
  });
  await p.locator('.panel .row.nav').first().tap();
  await p.locator('.panel .back').first().tap();
  await p.locator('.panel .row.nav').nth(1).tap();
  expect(
    await p.evaluate(() => [
      document.querySelector('.app')!.scrollTop,
      document.querySelector('.app')!.scrollLeft,
      visualViewport!.scale,
    ]),
  ).toEqual([0, 0, 1]);
  await p.evaluate(() => {
    (window as any).__typeset.ui.dialog = null;
  });
  // The selection's menu, for a selection in a corner. It is on the screen, clear of the screen's
  // sides, and in a band without text.
  const vw = p.viewportSize()!;
  const text = await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    return [r.M.y0, r.M.y0 + r.M.colH];
  });
  for (const [x, y] of [
    [vw.width - 10, 20],
    [10, vw.height - 70],
  ]) {
    await p.evaluate(
      ([x, y]) => {
        (window as any).__typeset.ui.chip = null;
        (window as any).__typeset.ui.chip = {
          x,
          y,
          b: y + 20,
          finger: true,
          sel: { a: [3, 2, 0], z: [3, 2, 20] },
          ann: null,
        };
      },
      [x, y],
    );
    await expect(p.locator('.chip-pop')).toBeVisible();
    const r = (await p.locator('.chip-pop').boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(10);
    expect(r.x + r.width).toBeLessThanOrEqual(vw.width - 10);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.y + r.height).toBeLessThanOrEqual(vw.height);
    expect(r.y + r.height <= text[0] || r.y >= text[1]).toBe(true);
  }
});

test('the bookmark button adds a bookmark without turning the page, and removes it', async ({ page: p }) => {
  await open(p);
  await p.evaluate(() => (window as any).__typeset.reader.go(6));
  await expect.poll(() => cur(p)).toBe(6);
  // A tap in the middle of the page shows the bar, once the bar from the opening has hidden.
  await expect(p.locator('header.bar.away')).toHaveCount(1);
  const st = (await p.locator('.stage').boundingBox())!;
  await p.touchscreen.tap(st.x + st.width / 2, st.y + st.height / 2);
  const bm = p
    .locator('.bar')
    .getByRole('button', { name: /Bookmark this page|Remove this page’s bookmark|Remove the bookmark/ });
  await expect(bm).toBeVisible();
  const marked = () =>
    p.evaluate(() => {
      const r = (window as any).__typeset.reader;
      return { cur: r.cur, on: r.bookmarks.list.map((b: any) => r.strip.resolve({ key: b.key, off: b.off })) };
    });
  await bm.tap();
  await expect.poll(marked).toEqual({ cur: 6, on: [6] });
  await bm.tap();
  await expect.poll(marked).toEqual({ cur: 6, on: [] });
});

test('a tap on the progress line moves nothing, and a drag along it moves the place', async ({ page: p }) => {
  await open(p);
  await p.evaluate(() => (window as any).__typeset.reader.go(6));
  await expect.poll(() => cur(p)).toBe(6);
  await expect(p.locator('header.bar.away')).toHaveCount(1);
  const line = p.getByRole('slider', { name: 'Place in the book' });
  const box = (await line.boundingBox())!;
  // While the line is hidden, a tap where it would be shows the bar and does not move the book.
  await p.touchscreen.tap(box.x + box.width * 0.85, box.y + box.height / 2);
  await expect(p.locator('header.bar.away')).toHaveCount(0);
  expect(await cur(p)).toBe(6);
  // While the line shows, a tap on it far from the user's place does not move the book either.
  await p.touchscreen.tap(box.x + box.width * 0.85, box.y + box.height / 2);
  await p.waitForTimeout(600);
  expect(await cur(p)).toBe(6);
  // A drag from anywhere on the line moves the place by the distance of the drag.
  await expect(p.locator('header.bar.away')).toHaveCount(0);
  const y = box.y + box.height / 2,
    x0 = box.x + box.width * 0.3;
  await drag(p, x0, x0 + box.width * 0.2, y);
  await expect.poll(() => cur(p)).toBeGreaterThan(30);
  // The bar then has a button that returns to the previous place, where the title was.
  const back = p.locator('.bar').getByRole('button', { name: 'Back to page 7' });
  await expect(back).toBeVisible();
  await back.tap();
  await expect.poll(() => cur(p)).toBe(6);
  await expect(back).toHaveCount(0);
});

test('two notes on one line have two dots in the gutter, clear of each other', async ({ page: p }) => {
  await open(p);
  const menu = p.locator('.chip-pop'),
    dialog = p.locator('.dialog');
  for (const [from, to, text] of [
    [0, 1, 'One.'],
    [2, 3, 'Two.'],
  ] as const) {
    await select(p, 4, from, to);
    await menu.getByRole('button', { name: 'Note' }).tap();
    await dialog.getByRole('textbox', { name: 'Your note' }).fill(text);
    await dialog.getByRole('button', { name: 'Done' }).tap();
    await expect(dialog).toHaveCount(0);
  }
  const dots = p.locator('.col .nd');
  await expect(dots).toHaveCount(2);
  const { fade, boxes } = await p.evaluate(() => ({
    fade: document.querySelector('.curtain.r')!.getBoundingClientRect().left,
    boxes: [...document.querySelectorAll('.col .nd')].map(d => {
      const b = d.getBoundingClientRect();
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
    }),
  }));
  for (const b of boxes) expect(b.right, JSON.stringify({ fade, boxes })).toBeLessThanOrEqual(fade);
  // The dots do not overlap, so that each can be tapped.
  const [a, b] = boxes;
  expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, JSON.stringify(boxes)).toBe(
    true,
  );
  // Each dot opens its own note.
  for (const [i, text] of [
    [0, 'One.'],
    [1, 'Two.'],
  ] as const) {
    await dots.nth(i).tap();
    const field = dialog.getByRole('textbox', { name: 'Your note' });
    await expect(field).toHaveValue(text);
    // The field has no focus, so the keyboard shows only when the user taps the field.
    await expect(field).not.toBeFocused();
    await dialog.getByRole('button', { name: 'Done' }).tap();
    await expect(dialog).toHaveCount(0);
  }
});

test('each tap on smaller or larger type changes the text size, from the first on', async ({ page: p }) => {
  await open(p);
  const fs = () => p.evaluate(() => (window as any).__typeset.reader.M.fs as number);
  const f0 = await fs();
  // The defaults on a phone, as measured in Apple Books: 13 px in the Book theme, and margins of a
  // tenth of the width.
  expect(f0).toBe(13);
  expect(await p.evaluate(() => (window as any).__typeset.reader.M.x0)).toBe(39);
  await expect(p.locator('header.bar.away')).toHaveCount(1);
  const st = (await p.locator('.stage').boundingBox())!;
  await p.touchscreen.tap(st.x + st.width / 2, st.y + st.height / 2);
  await p.getByRole('button', { name: 'More' }).tap();
  await p.getByRole('menuitem', { name: 'Type and appearance' }).tap();
  await p.getByRole('button', { name: 'Smaller type' }).tap();
  await expect.poll(fs).toBeLessThan(f0);
  const f1 = await fs();
  await p.getByRole('button', { name: 'Larger type' }).tap();
  await expect.poll(fs).toBe(f0);
  await p.getByRole('button', { name: 'Larger type' }).tap();
  await expect.poll(fs).toBeGreaterThan(f0);
  expect(f1).toBeLessThan(f0);
});
