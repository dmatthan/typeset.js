/** A book opening, and what the reader does meanwhile: leave it, change the page, open
 *  another. Where they were in it is never lost. */
import { type Page } from '@playwright/test';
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

test('a book known here is in the engine by the time its address says it is the same', async ({ page: p }) => {
  await openSample(p);
  await laidOutWhole(p);
  let answer = () => {};
  const asked = new Promise<void>(r => (answer = r));
  await p.route('**/*.epub', async r => {
    await asked;
    await r.continue();
  });
  // (what the engine is asked and has answered: the book is given it by `take`, core/worker.ts)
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

test('a typeface that did not come is said, and comes the next time it is chosen', async ({ page: p }) => {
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

test('a book opens with the faces its first page is set in; the rest come with the rest of it', async ({ page: p }) => {
  // (the site's sample: its notes each end in an arrow back, which Literata has not got)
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
  // (of Inter, only its symbols, in the upright the arrows are in)
  expect(rest).toEqual(['Inter.sym.ttf', 'Literata-Italic.ext.ttf', 'Literata-Italic.ttf']);
});

test('Linen, whose face has a file for each weight, fetches those it sets and no others', async ({ page: p }) => {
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
  // (this book has no character beyond a face's core, and nothing in it is bold and italic)
  const of = (...names: string[]) => names.map(n => `Charis-${n}.ttf`);
  await linen(false);
  await laidOut(p);
  await expect.poll(() => [...fetched].sort()).toEqual(of('Bold', 'Italic', 'Regular'));
  await linen(true);
  await laidOut(p);
  await expect.poll(() => [...fetched].sort()).toEqual(of('Bold', 'Italic', 'Medium', 'MediumItalic', 'Regular'));
});

/** The engine is asked for the first section alone, and for the others once `__rest` is called. */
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

/** A book of eight chapters, the later the longer, each with a note in its first paragraph,
 *  opened at the sixth with the others still to come. */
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

test('the rest of the book arriving leaves the page as it is, with a note open and text selected', async ({
  page: p,
}) => {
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
  // the chapters before it were longer or shorter than their estimate: the page has another number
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
  // and the pages either side of it follow on
  await p.keyboard.press('Escape');
  await turn(p, 'ArrowLeft');
  await expect(p.locator(`.col[data-col="${(await cur(p)) + 1}"]`)).toContainText('Chapter 6 has a note');
});

test('a turn under way as the rest of the book arrives ends on the next page', async ({ page: p }) => {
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
  // its arrows and keys work, and a new size of the window is taken up
  await p.getByRole('button', { name: 'Next page' }).click();
  await expect.poll(() => cur(p)).toBe(1);
  await p.keyboard.press('ArrowRight');
  await expect.poll(() => cur(p)).toBe(2);
  await p.keyboard.press('s');
  const dialog = p.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await p.setViewportSize({ width: 900, height: 700 });
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.M.W)).toBe(900);
  // the rest arriving takes the focus from nothing
  await p.evaluate(() => (window as any).__rest());
  await laidOutWhole(p);
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(d => d.contains(document.activeElement))).toBe(true);
});
