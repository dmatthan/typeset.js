/** What a book holds beside its text: notes, pictures, rich blocks, links; Word and plain
 *  text; the page as a screen reader hears it. */
import { epubOf } from './epub';
import {
  comeBack,
  cur,
  expect,
  firstCol,
  laidOutWhole,
  openFile,
  openSample,
  settled,
  test,
  toChapterOne,
  turn,
} from './fixtures';

test('plain-text import', async ({ page: p }) => {
  const txt =
    'Title: A Small Test\nAuthor: Nobody\n\nCHAPTER I\n\nThe First\n\n' +
    Array(30).fill('It was a "quiet" day -- the kind that _rarely_ comes. '.repeat(6)).join('\n\n') +
    '\n\nCHAPTER II\n\nThe Second\n\n' +
    Array(25).fill('Another paragraph of plain words for testing. '.repeat(5)).join('\n\n');
  await openFile(p, { name: 'small-test.txt', buffer: Buffer.from(txt) });
  const book = await p.evaluate(() => {
    const b = (window as any).__typeset.reader.book;
    return { title: b.title, author: b.author, chapters: b.sections.map((x: any) => x.label) };
  });
  expect(book).toEqual({ title: 'A Small Test', author: 'Nobody', chapters: ['Chapter I', 'Chapter II'] });
});

test('text struck through, and code in a sentence: seen as such, and every line as wide as it was measured', async ({
  page: p,
}) => {
  const said =
    'Run `cargo test --workspace` first, and ~~never~~ always read *what `it` says*, ~~all *of* it~~, as **`git push`** is final. ';
  const text = `# Tools\n\n${Array(8).fill(said.repeat(4)).join('\n\n')}\n`;
  await openFile(p, { name: 'tools.md', buffer: Buffer.from(text) });
  await laidOutWhole(p);
  await turn(p, 'ArrowRight');
  const r = await p.evaluate(() => {
    const lines = [...document.querySelectorAll<HTMLElement>('.col .ln:not(.brk)')];
    const codes = [...document.querySelectorAll<HTMLElement>('.col .ln code')];
    return {
      over: lines.filter(ln => Math.abs((window as any).__typeset.residual(ln)) > 0.5).map(ln => ln.textContent),
      struck: new Set([...document.querySelectorAll('.col .ln s')].map(s => s.textContent)).has('never'),
      codes: codes.length,
      look: [
        ...new Set(
          codes.map(
            c => `${getComputedStyle(c).fontFamily.replace(/"/g, '').split(',')[0]} ${getComputedStyle(c).fontStyle}`,
          ),
        ),
      ],
      loaded: [...document.fonts].some(f => /JetBrains Mono/.test(f.family) && f.status === 'loaded'),
    };
  });
  expect(r.codes).toBeGreaterThan(20);
  expect(r).toMatchObject({ over: [], struck: true, look: ['JetBrains Mono normal'], loaded: true });
});

test('a screen reader hears the page in view as a document, not as lines', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  await turn(p, 'ArrowRight');
  const r = await p.evaluate(() => {
    const rd = (window as any).__typeset.reader,
      said = document.querySelector('.spoken')!;
    const words = (t: string) => t.replace(/-$/, '').replace(/\s+/g, ' ').trim();
    // the lines in view, each found in what is said (a hyphenated word whole)
    const inView: string[] = [],
      beside: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('.col')) {
      const k = +el.dataset.col!,
        lines = [...el.querySelectorAll<HTMLElement>('.ln:not(.brk)')]
          .map(l => words(l.textContent!))
          .filter(t => t.length > 30);
      (k >= rd.cur && k < rd.cur + rd.M.N ? inView : beside).push(...lines);
    }
    const text = said.textContent!.replace(/\s+/g, ' ');
    return {
      paragraphs: said.querySelectorAll('p').length,
      missing: inView.filter(l => !text.includes(l.split(' ').slice(1, -1).join(' '))),
      besideSaid: beside.filter(l => text.includes(l)).length,
      textHidden: [...document.querySelectorAll('.col:not(.leafcol)')].every(
        c => c.getAttribute('aria-hidden') === 'true',
      ),
      inView: inView.length,
    };
  });
  expect(r.inView).toBeGreaterThan(20);
  expect(r.paragraphs).toBeGreaterThan(0);
  expect(r.missing).toEqual([]);
  expect(r.besideSaid).toBe(0);
  expect(r.textHidden).toBe(true);
  await expect(p.locator('.stage')).toMatchAriaSnapshot(`- region:\n  - paragraph`);
});

test('a Word manuscript opens as a book: its title, chapters and footnotes', async ({ page: p }) => {
  await openFile(p, '../bench/fixtures/manuscript.docx');
  const s = await p.evaluate(() => {
    const b = (window as any).__typeset.reader.book;
    return { title: b.title, author: b.author, chapters: b.sections.map((x: any) => x.label), notes: b.notes.length };
  });
  expect(s).toEqual({
    title: 'The Lantern Keeper',
    author: 'Ada Morrow',
    chapters: ['Chapter One', 'Chapter Two'],
    notes: 2,
  });
  await p.evaluate(() => (window as any).__typeset.reader.jump((window as any).__typeset.reader.strip.secStart[0]));
  await expect(p.locator('.col .ln a.nr').first()).toBeVisible();
});

test("a Word file's table, picture and links are set, and a link within it is followed", async ({ page: p }) => {
  await openFile(p, '../bench/fixtures/word.docx');
  await p.evaluate(() => (window as any).__typeset.reader.jump((window as any).__typeset.reader.strip.secStart[0]));
  await expect(p.locator('.col .ln', { hasText: 'at high water' }).first()).toBeVisible();
  const img = p.locator('figure.img img[alt="The harbour at dusk"]').first();
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(960);
  await expect(p.getByRole('img', { name: 'Picture: The harbour at dusk' }).first()).toBeAttached();
  await expect(p.locator('.col .ln a.ur').first()).toHaveAttribute(
    'data-u',
    'https://example.org/survey?year=1901&sheet=2',
  );
  const before = await cur(p);
  await p.locator('.col .ln a.xr').first().click();
  await expect.poll(() => cur(p)).toBeGreaterThan(before);
});

test('a note marker opens its note; G goes to where it is printed', async ({ page: p }) => {
  test.setTimeout(120000);
  await openFile(p, '../bench/fixtures/artofwar.epub');
  const k = await firstCol(p, 'a.nr');
  expect(k).toBeGreaterThan(0);
  await settled(p);
  await p.locator(`.col[data-col="${k}"] a.nr`).first().click();
  const card = p.getByRole('dialog', { name: /^Note / });
  await expect(card).toContainText('Published at Paris in 1782.');
  const before = await cur(p);
  // a press on the card's text is the card's: the page beneath does not turn (a turn would
  // have begun within the click)
  await card.locator('.body').click();
  expect([await cur(p), await p.evaluate(() => (window as any).__typeset.reader.motion.moving)]).toEqual([
    before,
    false,
  ]);
  await expect(card).toHaveCount(1);
  await p.keyboard.press('g');
  await expect(card).toHaveCount(0);
  await expect.poll(() => cur(p)).toBeGreaterThan(before + 20); // the endnotes are at the back
  await settled(p);
});

test('a note on a chapter’s heading: its marker as those of the text, and it opens', async ({ page: p }) => {
  await openFile(p, '../bench/fixtures/artofwar.epub');
  const marker = p.locator(`.col[data-col="${await firstCol(p, '.chead a.nr')}"] .chead a.nr`);
  const look = (sel: string) =>
    p
      .locator(sel)
      .first()
      .evaluate(el => {
        const s = getComputedStyle(el);
        return [s.color, s.cursor, getComputedStyle(el.querySelector('sup')!).verticalAlign];
      });
  expect(await look('.chead a.nr')).toEqual(await look('.ln a.nr'));
  await marker.click();
  await expect(p.getByRole('dialog', { name: /^Note/ })).toContainText('the only possible meaning');
});

test('a long note scrolls under the wheel; the page beneath stays, and a turn puts it away', async ({ page: p }) => {
  test.setTimeout(120000);
  await openFile(p, '../bench/fixtures/artofwar.epub');
  // the book's longest note, opened from its marker
  const i = await p.evaluate(() => {
    const ns = (window as any).__typeset.reader.book.notes as { t: string }[];
    return ns.reduce((m, n, j) => (n.t.length > ns[m].t.length ? j : m), 0);
  });
  const k = await firstCol(p, `a.nr[data-n="${i}"]`);
  expect(k).toBeGreaterThan(0);
  await settled(p);
  await p.locator(`.col[data-col="${k}"] a.nr[data-n="${i}"]`).first().click();
  const body = p.getByRole('dialog', { name: /^Note / }).locator('.body');
  await expect(body).toBeVisible();
  const before = await cur(p);
  expect(await body.evaluate(b => b.scrollHeight > b.clientHeight + 20)).toBe(true);
  // the wheel over the note: the note scrolls, the book does not turn
  const bb = (await body.boundingBox())!;
  await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await p.mouse.wheel(0, 120);
  await expect.poll(() => body.evaluate(b => b.scrollTop)).toBeGreaterThan(0);
  // to its end and past it: still the note's (nothing passes on to the page)
  for (let n = 0; n < 12; n++) await p.mouse.wheel(0, 240);
  await expect.poll(() => body.evaluate(b => Math.ceil(b.scrollTop + b.clientHeight) >= b.scrollHeight)).toBe(true);
  await settled(p);
  expect(await cur(p)).toBe(before);
  expect(await p.evaluate(() => (window as any).__typeset.reader.motion.p)).toBe(before);
  // a turn takes the note away with its marker
  await p.keyboard.press('ArrowRight');
  await expect(p.getByRole('dialog', { name: /^Note / })).toHaveCount(0);
});

test('an image opens large and goes back; the keyboard can open it too', async ({ page: p }) => {
  test.setTimeout(120000);
  await openFile(p, '../bench/fixtures/beagle.epub');
  const k = await firstCol(p, 'figure.img');
  expect(k).toBeGreaterThan(0);
  await settled(p);
  const img = p.locator(`.col[data-col="${k}"] figure.img img`).first();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
  await p.locator(`.col[data-col="${k}"] figure.img`).first().click();
  const lb = p.locator('.lb');
  await expect(lb).toBeVisible();
  // the reader's keys do nothing to the book under it
  const at = await cur(p);
  for (const key of ['ArrowRight', 's', 'm', '/', 'f']) await p.keyboard.press(key);
  expect(await cur(p)).toBe(at);
  await expect(p.locator('.panel, .contents, .find')).toHaveCount(0);
  // the window at another size: the picture is fitted to it
  const size = p.viewportSize()!;
  await p.setViewportSize({ width: 420, height: 700 });
  await expect
    .poll(async () => {
      const b = (await lb.locator('img').boundingBox())!;
      return b.x >= 0 && b.x + b.width <= 420 && Math.abs(b.x * 2 + b.width - 420) < 2;
    })
    .toBe(true);
  await p.setViewportSize(size);
  await p.keyboard.press('Escape');
  await expect(lb).toHaveCount(0);
  // V picks paragraphs; O opens the picked image
  await p.keyboard.press('v');
  for (let i = 0; i < 30 && !(await p.locator('.col .img.pick').count()); i++) await p.keyboard.press('j');
  await p.keyboard.press('o');
  await expect(lb).toBeVisible();
  await p.keyboard.press('Escape');
});

test('an image opened before its file is read appears when it is, and is read again after an error', async ({
  page: p,
}) => {
  await openFile(p, '../bench/fixtures/beagle.epub');
  const k = await firstCol(p, 'figure.img');
  await settled(p);
  const figure = p.locator(`.col[data-col="${k}"] figure.img`).first();
  // The first time that the image is read again, there is an error. The next time, it waits.
  await figure.evaluate(async el => {
    const { images } = (window as any).__typeset.reader;
    const { imageURL } = images.core;
    const error = Promise.reject(new Error('not read'));
    images.urls.clear();
    images.core.imageURL = () => error;
    images.src(Number(el.dataset.i));
    await error.catch(() => {});
    images.core.imageURL = async (...of: unknown[]) => {
      await new Promise(read => ((window as any).read = read));
      return imageURL.apply(images.core, of);
    };
  });
  await figure.click();
  const image = p.locator('.lb img');
  await expect(image).toBeVisible();
  expect(await image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(0);
  await p.evaluate(() => (window as any).read());
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
});

test('rich blocks: a genealogy, a figure and a formula drawn as the publisher made them, measured once', async ({
  page: p,
}) => {
  await openFile(p, '../bench/fixtures/rich.epub');
  const sizes = await p.evaluate(() => (window as any).__typeset.reader.book.images.map((i: any) => [i[0], i[1]]));
  expect(sizes.length).toBe(3);
  for (const [w, h] of sizes) {
    expect(w).toBeGreaterThan(20);
    expect(h).toBeGreaterThan(20);
  }
  // the genealogy, drawn in its column
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    r.jump(r.strip.secStart[0]);
  });
  const img = p.locator('figure.img.rich img').first();
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(300);
  // kept with the book: opened again, nothing to measure
  await comeBack(p);
  expect(await p.evaluate(() => (window as any).__typeset.reader.book.images.map((i: any) => [i[0], i[1]]))).toEqual(
    sizes,
  );
  // on dark paper, the ink turns light
  await p.evaluate(() => {
    const v = (window as any).__typeset;
    v.settings.appearance = 'dark';
    v.reader.appearance.themeChanged();
    const r = v.reader;
    r.jump(r.strip.secStart[0]);
  });
  await expect
    .poll(() =>
      p
        .locator('figure.img.rich img')
        .first()
        .evaluate(i => getComputedStyle(i).filter),
    )
    .toContain('invert');
});

test('a link out of the book asks first, naming the address, then opens in a new tab; from a tap or the keyboard; only to the web and mail', async ({
  page: p,
}) => {
  const md =
    '---\ntitle: Linked\n---\n\n# One\n\nSee [the archive](https://example.org/archive) for the rest of the story, which goes on for some time.\n';
  await openFile(p, { name: 'linked.md', buffer: Buffer.from(md) });
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    r.jump(r.strip.secStart[0]);
  });
  const link = p.locator('.col a.ur').first();
  await expect(link).toHaveText('the archive');
  const popups: string[] = [];
  p.on('popup', t => popups.push(t.url()));
  // a press on it leaves nothing yet: it asks, naming where it goes
  await link.click();
  const ask = p.getByRole('dialog', { name: 'Open this link' });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('https://example.org/archive');
  // cancelled, or put away: still in the book
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await link.click();
  await expect(ask).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  expect(popups).toEqual([]);
  // opened: a new tab, nothing of this page going with it
  await link.click();
  const [tab] = await Promise.all([p.waitForEvent('popup'), ask.getByRole('button', { name: 'Open' }).click()]);
  expect(tab.url()).toBe('https://example.org/archive');
  expect(await tab.evaluate(() => window.opener)).toBeNull();
  await tab.close();
  await expect(ask).toHaveCount(0);
  // the keyboard: V picks the paragraph, O asks for what it holds, Enter opens it
  await p.locator('.stage').focus();
  await p.keyboard.press('v');
  await p.keyboard.press('o');
  await expect(ask).toBeVisible();
  const [again] = await Promise.all([p.waitForEvent('popup'), p.keyboard.press('Enter')]);
  expect(again.url()).toBe('https://example.org/archive');
  await again.close();
  // and an address that is neither is refused, said plainly
  expect(
    await p.evaluate(() => (window as any).__typeset.reader.references.openLink('javascript:alert(1)')),
  ).toBeUndefined();
  await expect(p.locator('.toast')).toContainText('This link can’t be opened');
  await expect(ask).toHaveCount(0);
});

test('a drawing of no size of its own fills the column, one with a size keeps it', async ({ page: p }) => {
  await openSample(p);
  const sizes = await p.evaluate(async () => {
    const path = '/src/reader/rich.ts';
    const { measureRich }: typeof import('../src/reader/rich') = await import(/* @vite-ignore */ path);
    const block = (css: string, svg: string) =>
      `<div class="typeset-rich"><style>${css}</style><svg xmlns="http://www.w3.org/2000/svg" ${svg}><path d="M0 0h9"/></svg></div>`;
    return measureRich([
      block('', 'viewBox="0 0 240 120"'),
      block('svg { width: 100%; height: auto }', 'viewBox="0 0 240 120"'),
      block('', 'viewBox="0 0 240 120" width="240" height="120"'),
      block('svg { width: 12em }', 'viewBox="0 0 240 120"'),
    ]);
  });
  const near = (h: number) => expect.closeTo(h, -1);
  expect(sizes).toEqual([
    { w: 900, h: near(450) },
    { w: 900, h: near(450) },
    { w: 240, h: near(120) },
    { w: 192, h: near(96) },
  ]);
});

test('rich blocks are measured where nothing runs or fetches, never in the page', async ({ page: p }) => {
  await openSample(p);
  let fetched = 0;
  await p.route('**/beacon*', r => {
    fetched++;
    return r.fulfill({ status: 404, body: '' });
  });
  // markup as a book saved by an earlier importer may hold it: a handler, a picture to fetch
  const r = await p.evaluate(async () => {
    // (the dev server's module, as the reader loads it)
    const path = '/src/reader/rich.ts';
    const { measureRich }: typeof import('../src/reader/rich') = await import(/* @vite-ignore */ path);
    const w = window as any;
    w.ran = 0;
    // what reached the page itself (the reader's own work adds and removes its probes meanwhile)
    const added: string[] = [];
    new MutationObserver(ms =>
      ms.forEach(m =>
        m.addedNodes.forEach(n => {
          if (n.nodeName === 'IFRAME' || n.textContent?.includes('Edward III')) added.push(n.nodeName);
        }),
      ),
    ).observe(document.body, { childList: true, subtree: true });
    const [size] = await measureRich([
      '<div style="background: url(/beacon1)">Edward III<img src="/beacon2" onerror="parent.ran = 1; window.ran = 1"/></div>',
    ]);
    await new Promise(r => setTimeout(r, 300));
    return { size, ran: w.ran, added, left: document.querySelectorAll('iframe').length };
  });
  expect(r.ran).toBe(0);
  expect(fetched).toBe(0);
  expect(r.size.w).toBeGreaterThan(40);
  // only its frame touched the page, and it is gone
  expect(r.added).toEqual(['IFRAME']);
  expect(r.left).toBe(0);
});

for (const [lang, dir] of [
  ['en', 'ltr'],
  ['he', 'rtl'],
] as const)
  test(`a list's marks hang before its items, inside the column, and are said (${dir})`, async ({ page: p }) => {
    const long = (
      lang === 'he' ? 'בראשית ברא אלהים את השמים ואת הארץ ' : 'An item that runs on to a second line. '
    ).repeat(5);
    const body =
      `<h1>1</h1><p>${long}</p><ol start="99"><li>${long}</li>` +
      `<li>${long}<ul><li>${long}</li></ul><p>${long}</p></li><li>“${long}”</li></ol>`;
    const spine = dir === 'rtl' ? 'page-progression-direction="rtl"' : '';
    await openFile(p, { name: 'l.epub', buffer: epubOf('L', `<dc:language>${lang}</dc:language>`, [body], spine) });
    await turn(p, ' ');
    const marks = await p.locator('.col .ln:has(.bul)').evaluateAll((ls, rtl) => {
      // (as distances from the edge the text begins at, whichever that is)
      const col = ls[0].closest('.col')!.getBoundingClientRect();
      const from = (r: DOMRect) =>
        rtl ? [col.right - r.right, col.right - r.left] : [r.left - col.left, r.right - col.left];
      return ls.map(l => {
        const mark = l.querySelector('.bul')!;
        const [a, b] = from(mark.getBoundingClientRect());
        return { said: mark.textContent, from: a, to: b, text: from(l.getBoundingClientRect())[0] };
      });
    }, dir === 'rtl');
    expect(marks.map(m => m.said)).toEqual(['99.', '100.', '•', '101.']);
    for (const m of marks) {
      expect(m.from).toBeGreaterThan(-0.5);
      expect(m.text - m.to).toBeGreaterThan(3);
    }
    expect(marks[1].text).toBeCloseTo(marks[0].text, 1);
    // (a quotation's mark, which hangs in the margin elsewhere, moves neither item nor number)
    expect(marks[3].text).toBeCloseTo(marks[0].text, 1);
    expect(marks[2].text).toBeGreaterThan(marks[1].text + 15);
    const heard = await p.locator('.spoken p').allTextContents();
    const first = long.split(' ')[0];
    expect(heard.slice(-5).map(t => t.split(' ')[0])).toEqual(['99.', '100.', '•', first, '101.']);
  });
