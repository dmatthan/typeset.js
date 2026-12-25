/** Tests what happens while a book opens: the user leaves it, changes a setting or turns the page.
 *  The place in the book is kept in every case. */
import type { Page } from '@playwright/test';
import { epubOf } from './epub';
import {
  comeBack,
  cur,
  expect,
  laidOut,
  laidOutWhole,
  openFile,
  openSample,
  reading,
  settled,
  test,
  toChapterOne,
  turn,
} from './fixtures';

/** Leaves the sample some way in and opens it again. The engine cannot lay out any line, because
 *  the font that it measures with is held back until `go` is called. */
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
  // It does not wait for the load event, which Firefox delays while fonts are being fetched.
  await p.reload({ waitUntil: 'commit' });
  // The book is open, but no line of it is laid out.
  await p.waitForFunction(() => {
    const { reader, ui } = (window as any).__typeset ?? {};
    return ui?.open && reader.strip && !reader.strip.layouts.size;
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

test('a book left before any line is laid out keeps its place', async ({ page: p }) => {
  const { at, pos, go } = await leftThenSlow(p);
  await p.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await kept(p)).toEqual(pos);
  // Opened again, the book is at the same place.
  go();
  await comeBack(p);
  await settled(p);
  expect(await cur(p)).toBe(at);
});

test('a setting changed while a book opens is applied, and the place is kept', async ({ page: p }) => {
  const { pos, go } = await leftThenSlow(p);
  const size = await p.evaluate(() => {
    const { settings, reader } = (window as any).__typeset;
    settings.step += 3;
    void reader.settingsChanged();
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

test('a book below the window opens before the user scrolls to it', async ({ page: p }) => {
  // WebKit runs an animation frame only every ten seconds or so in a frame that is out of view.
  await p.route('**/below.html', r =>
    r.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><div style="height: 3000px"></div><iframe src="${reading('/sample.epub')}" width="500" height="650"></iframe>`,
    }),
  );
  await p.goto('/below.html');
  const book = p.frames().find(f => f.url().includes('embed.html'))!;
  await book.waitForFunction(() => (window as any).__typeset?.reader?.reading, null, { timeout: 6000, polling: 100 });
  expect(await p.evaluate(() => scrollY)).toBe(0);
});

test('a stored book is loaded into the engine while its address is still being checked', async ({ page: p }) => {
  await openSample(p);
  await laidOutWhole(p);
  let answer = () => {};
  const asked = new Promise<void>(r => (answer = r));
  await p.route('**/*.epub', async r => {
    await asked;
    await r.continue();
  });
  // Records the calls to the engine and its answers. The call that gives it a book is `take`
  // (core/worker.ts).
  await p.addInitScript(() => {
    const { Worker } = window;
    window.Worker = class extends Worker {
      asked = new Map<number, string>();
      constructor(...a: ConstructorParameters<typeof Worker>) {
        super(...a);
        this.addEventListener('message', e => {
          if (this.asked.get(e.data.n) === 'take' && e.data.ok) (window as any).__taken = true;
        });
      }
      override postMessage(m: { n: number; op: string }, ...rest: any[]) {
        this.asked.set(m.n, m.op);
        super.postMessage(m, ...rest);
      }
    };
  });
  await p.reload({ waitUntil: 'commit' });
  await p.waitForFunction(() => (window as any).__taken);
  expect(await p.evaluate(() => (window as any).__typeset.ui.open)).toBe(false);
  answer();
  await laidOut(p);
});

test('a font that failed to load is reported, and is requested again when chosen', async ({ page: p }) => {
  let down = true;
  await p.route('**/fonts/Newsreader*.ttf', r => (down ? r.fulfill({ status: 503, body: 'down' }) : r.continue()));
  await openSample(p);
  await toChapterOne(p);
  const choose = (theme: string) =>
    p.evaluate(theme => {
      const v = (window as any).__typeset;
      v.settings.theme = theme;
      return v.reader.settingsChanged();
    }, theme);
  const face = () => p.evaluate(() => getComputedStyle(document.querySelector('.col .ln')!).fontFamily);
  const before = await face();
  await choose('slate');
  await expect(p.locator('.toast')).toContainText('typeface');
  // The page has not changed, and its number shows.
  expect(await face()).toBe(before);
  expect(await p.evaluate(() => (window as any).__typeset.ui.settling)).toBe(false);
  down = false;
  await choose('slate');
  await expect.poll(face).toContain('Newsreader');
  // The text is drawn in the font, not only measured with it.
  const widths = await p.evaluate(() => {
    const c = document.createElement('canvas').getContext('2d')!;
    const w = (f: string) => ((c.font = `40px ${f}`), c.measureText('Hamburgefons').width);
    return [w('Newsreader, monospace'), w('monospace')];
  });
  expect(widths[0]).not.toBe(widths[1]);
});

test('a book opens with only the fonts of its first page, and the others load later', async ({ page: p }) => {
  // The website's sample book. Its notes end in an arrow, which Literata does not have.
  await openFile(p, '../site/public/sample.epub');
  await laidOutWhole(p);
  const { first, rest } = await p.evaluate(() => {
    const shown = performance.getEntriesByName('open:shown')[0].startTime;
    const faces = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter(r => r.name.endsWith('.ttf'))
      .map(r => ({ name: r.name.split('/').pop()!, early: r.startTime < shown }));
    const named = (early: boolean) => [...new Set(faces.filter(f => f.early === early).map(f => f.name))].sort();
    return { first: named(true), rest: named(false) };
  });
  expect(first).toEqual(['Literata.ttf']);
  // Only Inter's file of symbols is needed, for the arrows, in its upright form.
  expect(rest).toEqual(['Inter.sym.ttf', 'Literata-Italic.ext.ttf', 'Literata-Italic.ttf']);
});

test('the Linen theme loads only those weights of its font that the text uses', async ({ page: p }) => {
  const fetched = new Set<string>();
  p.on('request', r => {
    const file = /\/fonts\/(Charis.*\.ttf)/.exec(r.url());
    if (file) fetched.add(file[1]);
  });
  await openSample(p);
  expect([...fetched]).toEqual([]);
  const linen = (bold: boolean) =>
    p.evaluate(bold => {
      const v = (window as any).__typeset;
      v.settings.theme = 'linen';
      v.setOption(v.themeById('linen'), 'boldText', bold);
      return v.reader.settingsChanged();
    }, bold);
  // This book has no characters outside a font's core file, and no text in bold italic.
  const of = (...names: string[]) => names.map(n => `Charis-${n}.ttf`);
  await linen(false);
  await laidOut(p);
  await expect.poll(() => [...fetched].sort()).toEqual(of('Bold', 'Italic', 'Regular'));
  await linen(true);
  await laidOut(p);
  await expect.poll(() => [...fetched].sort()).toEqual(of('Bold', 'Italic', 'Medium', 'MediumItalic', 'Regular'));
});

/** Lets the engine lay out only the first section it is asked for. The other requests are held back
 *  until `__rest` is called. */
const holdTheRest = (p: Page) =>
  p.addInitScript(() => {
    const { Worker } = window;
    const rest = new Promise<void>(r => ((window as any).__rest = r));
    window.Worker = class extends Worker {
      laid = 0;
      override postMessage(m: { op: string }, ...others: any[]) {
        const send = () => super.postMessage(m, ...others);
        if (m.op === 'layout' && this.laid++) void rest.then(send);
        else send();
      }
    };
  });

/** Opens a book of eight chapters at the sixth, with the layout of the others held back. Each
 *  chapter is longer than the one before and has a note in its first paragraph. */
async function openAtTheSixth(p: Page) {
  const text = '<p>The suburb lay on the sunset side of London, as red and ragged as a cloud of sunset.</p>';
  const chapter = (n: number) =>
    `<h1>Chapter ${n}</h1><p>Chapter ${n} has a note.<a epub:type="noteref" href="#n">1</a></p>${text.repeat(n * 30)}<aside epub:type="footnote" id="n"><p>What chapter ${n} notes.</p></aside>`;
  const body = epubOf('Eight', '', [1, 2, 3, 4, 5, 6, 7, 8].map(chapter));
  await p.route('**/eight.epub', r => r.fulfill({ body, contentType: 'application/epub+zip' }));
  await holdTheRest(p);
  await p.goto(`${reading('/eight.epub')}&start=6`);
  await expect(p.locator('.stage .ln', { hasText: 'Chapter 6 has a note' })).toBeVisible();
}

test('when the rest of the book is laid out, the page, a note and a selection stay', async ({ page: p }) => {
  await openAtTheSixth(p);
  await p.locator('.stage a.nr').first().click();
  const note = p.getByText('What chapter 6 notes.');
  await expect(note).toBeVisible();
  await p.evaluate(() => {
    const line = document.querySelector('.stage .ln')!;
    (window as any).__line = line;
    getSelection()!.selectAllChildren(line);
  });
  const was = await cur(p);
  await p.evaluate(() => (window as any).__rest());
  await laidOutWhole(p);
  // The lengths of the chapters before this one were estimates, so the page now has another number.
  expect(await cur(p)).not.toBe(was);
  await expect(p.locator('.pn').first()).toHaveText(String((await cur(p)) + 1));
  const [same, selected] = await p.evaluate(() => {
    const { __line: line, __typeset: t } = window as any;
    return [
      line.isConnected && line.closest('.col') === t.reader.surface.columnEl(t.reader.cur),
      getSelection()!.toString(),
    ];
  });
  expect(same).toBe(true);
  expect(selected).toContain('Chapter 6');
  await expect(note).toBeVisible();
  // The page before it is now the end of chapter 5.
  await p.keyboard.press('Escape');
  await turn(p, 'ArrowLeft');
  await expect(p.locator(`.col[data-col="${(await cur(p)) + 1}"]`)).toContainText('Chapter 6 has a note');
});

test('a turn under way when the rest of the book is laid out ends on the next page', async ({ page: p }) => {
  await openAtTheSixth(p);
  const next = await p.evaluate(() => {
    const w = window as any,
      { strip, cur } = w.__typeset.reader;
    const at = strip.anchorAt(cur + 1);
    document.querySelector('.stage')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    document.querySelector('.stage')!.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
    w.__rest();
    return at;
  });
  await laidOutWhole(p);
  await settled(p);
  expect(
    await p.evaluate(() => {
      const { strip, cur } = (window as any).__typeset.reader;
      return strip.anchorAt(cur);
    }),
  ).toEqual(next);
});

test('a book can be read as soon as its first section is laid out', async ({ page: p }) => {
  await holdTheRest(p);
  await p.goto(reading('/sample.epub'));
  await expect(p.locator('.stage .track .leaf, .stage .track .ln').first()).toBeVisible();
  await expect(p.locator('.busy')).toHaveCount(0);
  await expect(p.locator('.stage')).toBeFocused();
  // The arrows and keys work, and a new window size is applied.
  await p.getByRole('button', { name: 'Next page' }).click();
  await expect.poll(() => cur(p)).toBe(1);
  await p.keyboard.press('ArrowRight');
  await expect.poll(() => cur(p)).toBe(2);
  await p.keyboard.press('s');
  const dialog = p.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await p.setViewportSize({ width: 900, height: 700 });
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.M.W)).toBe(900);
  // When the rest has been laid out, the focus is still in the dialog.
  await p.evaluate(() => (window as any).__rest());
  await laidOutWhole(p);
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(d => d.contains(document.activeElement))).toBe(true);
});
