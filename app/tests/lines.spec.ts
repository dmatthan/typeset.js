/** Tests the text as it is laid out: every line fits its box, whatever the theme, script or
 *  language. Also chapter heads, margins, line spacing and text from right to left. */
import type { Page } from '@playwright/test';
import { arabic, epubOf, hebrew, korean } from './epub';
import { cur, expect, fillWindow, laidOut, openFile, openSample, settled, test, toChapterOne } from './fixtures';

test('in a very small box the text keeps its margins and ends inside the box', async ({ page: p }) => {
  await openSample(p);
  const bad = await p.evaluate(async () => {
    const at = '/src/reader/geometry.ts';
    const { metrics } = await import(/* @vite-ignore */ at);
    const out: string[] = [];
    for (const [W, H] of [
      [200, 600],
      [236, 600],
      [320, 120],
      [800, 120],
      [800, 160],
      [800, 200],
      [180, 140],
    ]) {
      const M = metrics(W, H, { size: 13, lineSpacing: 1.2, margins: 0 });
      if (M.x0 < 12 || M.x0 + M.focusW > W - 12) out.push(`${W}×${H}: the text from ${M.x0} to ${M.x0 + M.focusW}`);
      if (M.rows < 1 || M.y0 + M.colH > H) out.push(`${W}×${H}: ${M.rows} rows ending at ${M.y0 + M.colH}`);
    }
    return out;
  });
  expect(bad).toEqual([]);
});

test('the running head does not cover the text, however low the box is', async ({ page: p }) => {
  await openSample(p);
  // A chapter's first column. After a move through the contents, a button is in the title's place.
  await p.evaluate(() => {
    const { strip } = (window as any).__typeset.reader;
    const sec = [...strip.layouts].find(([, l]) => l.headRows)[0];
    (window as any).__typeset.reader.jump(strip.secStart[sec]);
  });
  for (const [height, shown] of [
    [80, false],
    [120, false],
    [200, false],
    [260, true],
    [400, true],
  ] as const) {
    await p.setViewportSize({ width: 420, height });
    await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.M.H)).toBe(height);
    await laidOut(p);
    const r = await p.evaluate(() => {
      const col = document.querySelector(`.col[data-col="${(window as any).__typeset.reader.cur}"]`)!;
      const text = [...col.querySelectorAll('.chead > *, .ln')].map(e => e.getBoundingClientRect().top);
      const { height, bottom } = document.querySelector('.runhead')!.getBoundingClientRect();
      return { shown: height > 0, over: height > 0 && bottom > Math.min(...text) };
    });
    expect(r, `${height} px`).toEqual({ shown, over: false });
  }
});

test('a right-to-left paragraph is aligned to the right edge', async ({ page: p }) => {
  const he = 'בראשית ברא אלהים את השמים ואת הארץ. והארץ היתה תהו ובהו וחשך על פני תהום ורוח אלהים מרחפת על פני המים. ';
  const txt =
    'Title: Bereshit\nAuthor: Nobody\n\nCHAPTER I\n\n' +
    Array(12).fill(he.repeat(4)).join('\n\n') +
    '\n\n' +
    'A paragraph in English among them, set as before. '.repeat(6);
  await openFile(p, { name: 'bereshit.txt', buffer: Buffer.from(txt) });
  const r = await p.evaluate(() => {
    const rd = (window as any).__typeset.reader;
    const out = { rtl: 0, ltr: 0, over: 0, misplaced: [] as string[] };
    for (let k = 0; k < rd.strip.N; k++) {
      rd.jump(k);
      for (const ln of document.querySelectorAll<HTMLElement>(`.col[data-col="${k}"] .ln:not(.brk)`)) {
        if ((window as any).__typeset.residual(ln) > 0.5) out.over++;
        const rtl = ln.classList.contains('rtl');
        if (rtl) out.rtl++;
        else out.ltr++;
        if (rtl !== /[\u0590-\u05FF]/.test(ln.textContent!)) out.misplaced.push(ln.textContent!.slice(0, 20));
        // The words reach the right edge of the line's box. An indent moves that edge inwards.
        if (rtl) {
          const box = ln.getBoundingClientRect(),
            range = document.createRange();
          range.selectNodeContents(ln);
          if (Math.abs(range.getBoundingClientRect().right - box.right) > 1)
            out.misplaced.push('not at the right: ' + ln.textContent!.slice(0, 20));
        }
      }
    }
    return out;
  });
  expect(r.rtl).toBeGreaterThan(30);
  expect(r.ltr).toBeGreaterThan(0);
  expect(r.misplaced).toEqual([]);
  expect(r.over).toBe(0);
});

test('a table goes from right to left if most of its cells do', async ({ page: p }) => {
  // The horizontal place and the direction of each cell of the first table.
  const cells = async (rows: string[]) => {
    const table = ['| | |', '|---|---|', ...rows.map(r => `| ${r} |`)].join('\n');
    const text = `# One\n\n${'Some words before it. '.repeat(20)}\n\n${table}\n`;
    await openFile(p, { name: 'table.md', buffer: Buffer.from(text) });
    return p.evaluate(() => {
      const lines = [...document.querySelectorAll<HTMLElement>('.ln')].filter(l =>
        /^[חקל]|^Hebrew|^Greek/.test(l.textContent!),
      );
      return lines.map(l => ({ x: l.getBoundingClientRect().left, rtl: l.classList.contains('rtl') }));
    });
  };
  const [word, name] = await cells(['חן | Hebrew.', 'Κητος | Greek.', 'Cetus | Latin.']);
  expect([word!.rtl, name!.rtl]).toEqual([false, false]);
  expect(word!.x).toBeLessThan(name!.x);
  const [first, second] = await cells(['חן | קיטוס', 'לויתן | Greek.']);
  expect([first!.rtl, second!.rtl]).toEqual([true, true]);
  expect(first!.x).toBeGreaterThan(second!.x);
});

// Paragraphs as in a bibliography: the first line starts 1.5 em outside the column.
const outdented = () => {
  const entry = 'A long entry of a list of books, its author first, that runs on to a second line. '.repeat(3);
  return epubOf('O', '', [`<h1>1</h1>${`<p style="text-indent: -1.5em">${entry}</p>`.repeat(24)}`]);
};
// There is a comma after every word, so every line ends in one, and the comma hangs in the margin.
const commas = () => {
  const text = 'בראשית, ברא, אלהים, את, השמים, ואת, הארץ, '.repeat(12);
  return epubOf('ב', '<dc:language>he</dc:language>', [`<h1>1</h1>${`<p>${text}</p>`.repeat(24)}`]);
};
for (const [way, book] of [
  ['left to right', null],
  ['right to left', commas],
  ['first lines set further out', outdented],
] as const)
  test(`the background of a paragraph picked with V has straight edges: ${way}`, async ({ page: p }) => {
    if (book) await openFile(p, { name: 'b.epub', buffer: book() });
    else await openSample(p);
    await p.evaluate(() => {
      const rd = (window as any).__typeset.reader;
      rd.jump(Math.floor(rd.strip.N / 2));
    });
    await settled(p);
    await p.keyboard.press('v');
    const uneven: string[] = [],
      loose: string[] = [];
    let hung = 0,
      lines = 0;
    for (let i = 0; i < 12; i++) {
      const r = await p.evaluate(() => {
        const lines = [...document.querySelectorAll<HTMLElement>('.ln.pick:not(.brk)')].map(ln => {
          const { left, right } = ln.getBoundingClientRect(),
            [from, to] = [...getComputedStyle(ln).boxShadow.matchAll(/(-?[\d.]+)px 0px 0px 0px/g)].map(m => +m[1]);
          const col = ln.closest('.col')!.getBoundingClientRect();
          // How far the line's last character goes past the edge of the column, or with `back` 1
          // the character before it.
          const past = (back: number) => {
            const r = document.createRange(),
              walk = document.createTreeWalker(ln, NodeFilter.SHOW_TEXT);
            let t: Text | null = null;
            while (walk.nextNode()) t = walk.currentNode as Text;
            const at = t!.data.trimEnd().length - back;
            if (at < 1) return null;
            r.setStart(t!, at - 1);
            r.setEnd(t!, at);
            const b = r.getBoundingClientRect();
            return ln.classList.contains('rtl') ? col.left - b.left : b.right - col.right;
          };
          return {
            t: ln.textContent!,
            out: left < col.left - 20 ? left - col.left : 0,
            from: left + from - col.left,
            to: right + to - col.right,
            ends: ln.classList.contains('j') && !ln.classList.contains('hy') ? [past(0), past(1)] : [],
          };
        });
        return lines;
      });
      lines += r.length;
      for (const l of r) {
        if (Math.abs(l.from - l.out + 6) > 0.1 || Math.abs(l.to - 6) > 0.1)
          uneven.push(`${l.from.toFixed(1)} to ${l.to.toFixed(1)}: ${l.t.slice(0, 30)}`);
        const [mark, letter] = l.ends;
        if (mark == null || mark < 0.5) continue;
        hung++;
        if (letter != null && letter > 0.5) loose.push(`${mark.toFixed(1)}, ${letter.toFixed(1)}: ${l.t.slice(-20)}`);
      }
      await p.keyboard.press('j');
    }
    expect(uneven).toEqual([]);
    expect(loose).toEqual([]);
    expect(lines).toBeGreaterThan(10);
    if (book !== outdented) expect(hung).toBeGreaterThan(2);
  });

/** Lays the book out again with the current settings, shows every column and measures its lines. */
async function fitAll(p: Page) {
  return p.evaluate(async () => {
    const v = (window as any).__typeset,
      rd = v.reader;
    await rd.settingsChanged();
    while (rd.strip.layouts.size !== rd.book.sections.length) await new Promise(r => setTimeout(r, 30));
    await new Promise(r => setTimeout(r, 60));
    let over = 0,
      lines = 0,
      worst = 0,
      corrected = 0,
      squeezed = 0,
      most = 0;
    for (let k = 0; k < rd.strip.N; k++) {
      rd.jump(k);
      for (const ln of document.querySelectorAll<HTMLElement>(`.col[data-col="${k}"] .ln:not(.brk)`)) {
        lines++;
        // An overflow of less than a quarter of a pixel cannot be seen.
        const past = +(ln.dataset.past ?? 0);
        if (past >= 0.25) corrected++;
        if (ln.style.transform) squeezed++;
        most = Math.max(most, past);
        const d = v.residual(ln);
        if (d > 0.5) {
          over++;
          worst = Math.max(worst, d);
        }
      }
    }
    // `over` counts the lines that go past the margin as drawn, and must be 0. `corrected` counts
    // the lines whose width the engine got wrong and the page corrected (verify.ts).
    return {
      lines,
      over,
      worst,
      corrected,
      squeezed,
      most,
      font: getComputedStyle(document.querySelector('.ln')!).fontFamily,
    };
  });
}

// No bundled font has these letters. The browser draws them in a font of the device, and the engine
// takes the widths of that font from the browser.
for (const [script, book] of Object.entries({ Hebrew: hebrew, Arabic: arabic, Korean: korean }))
  for (const id of ['book', 'clear'])
    test(`lines in a script without a bundled font fit their box: ${script}, ${id} theme`, async ({ page: p }) => {
      await p.setViewportSize({ width: 420, height: 700 });
      await openFile(p, { name: 'b.epub', buffer: book() });
      await p.evaluate(t => {
        (window as any).__typeset.settings.theme = t;
      }, id);
      const r = await fitAll(p);
      expect(r.lines).toBeGreaterThan(300);
      expect(r.over, JSON.stringify(r)).toBe(0);
      expect(r.squeezed, JSON.stringify(r)).toBe(0);
      // Firefox draws a word up to a tenth of a pixel wider or narrower than its canvas measures
      // it. Over a line this adds up to a pixel.
      expect(r.most, JSON.stringify(r)).toBeLessThanOrEqual(2);
    });

// Newsreader has no small capitals. They are drawn as smaller capitals, 30 heavier than the text.
test('small capitals in bold text are drawn at the weight they are measured at', async ({ page: p }) => {
  const css = '<style>.sc { font-variant: small-caps }</style>';
  const said = '<p><b><span class="sc">The suburb</span></b> of <span class="sc">Saffron Park</span> lay there.</p>';
  await openFile(p, { name: 'b.epub', buffer: epubOf('T', '', [`${css}<h1>One</h1>${said}`]) });
  const weights = await p.evaluate(async () => {
    const { settings, reader } = (window as any).__typeset;
    settings.theme = 'slate';
    await reader.settingsChanged();
    reader.jump(1);
    const of = (sel: string) => {
      const { fontWeight, fontVariationSettings: axes } = getComputedStyle(document.querySelector(`.ln ${sel}`)!);
      return [+fontWeight, +/"wght" (\d+)[^"]*$/.exec(axes)![1]];
    };
    return { bold: of('b .sc'), plain: of('.sc:not(b .sc)'), b: of('b') };
  });
  expect(weights).toEqual({ bold: [630, 630], plain: [430, 430], b: [600, 600] });
});

// Literata has its own forms for these languages: a Turkish i that does not join an f, and a
// Catalan l·l with less space.
for (const [lang, words] of Object.entries({
  tr: 'fikir filiz afiyet sefil fincan kafi zarafin fiyat hafif film',
  ca: 'col·legi pel·lícula il·lusió intel·ligent excel·lent paral·lel cel·la',
}))
  test(`a book's text has its language, and its lines fit: ${lang}`, async ({ page: p }) => {
    const text = `<p>${(words + ' ').repeat(40)}</p>`.repeat(8);
    const buffer = epubOf(
      'T',
      `<dc:language>${lang}</dc:language>`,
      [1, 2].map(i => `<h1>${i}</h1>${text}`),
    );
    await openFile(p, { name: 'b.epub', buffer });
    await expect(p.locator('.track')).toHaveAttribute('lang', lang);
    await expect(p.locator('.spoken')).toHaveAttribute('lang', lang);
    const r = await fitAll(p);
    expect(r.lines).toBeGreaterThan(200);
    expect(r.over, JSON.stringify(r)).toBe(0);
    expect(r.corrected, JSON.stringify(r)).toBe(0);
  });

for (const id of ['book', 'slate', 'linen', 'clear', 'warm', 'open']) {
  test(`every line fits in the ${id} theme`, async ({ page: p }) => {
    await openSample(p);
    await p.evaluate(t => {
      (window as any).__typeset.settings.theme = t;
    }, id);
    const r = await fitAll(p);
    expect(r.lines).toBeGreaterThan(id === 'book' ? 5000 : 4000);
    expect(r.over, JSON.stringify(r)).toBe(0);
    // With the bundled fonts, at most one line in a thousand needs a correction.
    expect(r.corrected, JSON.stringify(r)).toBeLessThanOrEqual(r.lines / 1000);
  });
}

// A font's weights below regular are in a file of their own. Small capitals that the font does not
// have are drawn 30 heavier. With Inter at 385 they therefore come from the regular file.
for (const [family, weight] of [
  ['Literata', 300],
  ['Newsreader', 350],
  ['Inter', 385],
] as const)
  test(`every line fits in a theme lighter than regular: ${family} at ${weight}`, async ({ page: p }) => {
    const asked = new Set<string>();
    p.on('request', r => r.url().endsWith('.ttf') && asked.add(r.url().split('/').pop()!));
    await openSample(p);
    await p.evaluate(
      async font => {
        const { useTheme } = await import('/src/reader/hosted.ts' as string);
        useTheme({ format: 'typeset-theme/1', font });
      },
      { family, fallback: 'serif', weight, boldWeight: 700 },
    );
    const r = await fitAll(p);
    expect(r.font).toContain(family);
    expect([...asked]).toContain(`${family}-Light.ttf`);
    expect(r.over, JSON.stringify(r)).toBe(0);
    expect(r.corrected, JSON.stringify(r)).toBeLessThanOrEqual(r.lines / 1000);
  });

test('a line far wider than its box is made to fit inside it', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  // Lines that are too wide by more than their eight word spaces can give (0.12 em each): by 1 to 6
  // px more, in a plain, a hyphenated and a right-to-left line.
  const { unseen, over } = await p.evaluate(async () => {
    const { fitColumn, residual } = await import('/src/reader/verify.ts' as string);
    const rd = (window as any).__typeset.reader;
    const col = document.createElement('div');
    col.className = 'col';
    rd.surface.track.append(col);
    const lines = ['', ' hy', ' rtl'].flatMap(hy =>
      [1, 2, 3, 4, 5, 6].map(more => {
        const ln = document.createElement('div');
        ln.className = `ln j${hy}`;
        ln.textContent = 'flat fluffy flags, the first office, a fifth affliction';
        col.append(ln);
        const natural = ln.getBoundingClientRect().width;
        ln.style.width = `${natural - 8 * 0.12 * rd.M.fs - more}px`;
        return ln;
      }),
    );
    const wrong = 8 * 0.12 * rd.M.fs;
    const unseen = lines.map((ln, i) => Math.abs(residual(ln) - wrong - 1 - (i % 6))).filter(d => d > 0.5);
    fitColumn(col, rd.M.fs);
    const over = lines.map(residual);
    col.remove();
    return { unseen, over };
  });
  expect(unseen).toEqual([]);
  expect(over).toEqual(over.map(() => 0));
});

test('each theme has its own text size, and a size step applies to all themes', async ({ page: p }) => {
  await openSample(p);
  const sizeIn = async (theme: string) => {
    await p.evaluate(async t => {
      const v = (window as any).__typeset;
      v.settings.theme = t;
      await v.reader.settingsChanged();
    }, theme);
    await expect
      .poll(() =>
        p.evaluate(() => {
          const r = (window as any).__typeset.reader;
          return r.M.fs === r.measure(undefined, r.appearance.wanted()).fs;
        }),
      )
      .toBe(true);
    return p.evaluate(() => (window as any).__typeset.reader.M.fs);
  };
  // On a desktop, each theme's size is three steps above its size on a phone.
  const all = async () => {
    const o: Record<string, number> = {};
    for (const t of ['book', 'slate', 'linen', 'clear', 'warm', 'open']) o[t] = await sizeIn(t);
    return o;
  };
  expect(await all()).toEqual({ book: 16, slate: 20, linen: 20, clear: 20, warm: 19, open: 18 });
  // The panel's key makes the text one step larger in Book, and with it in every theme.
  await sizeIn('book');
  await p.keyboard.press('s');
  await p.keyboard.press('=');
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.M.fs)).toBe(17);
  await p.keyboard.press('Escape');
  expect(await all()).toEqual({ book: 17, slate: 21, linen: 21, clear: 21, warm: 20, open: 19 });
  // Book in the font of the Linen theme keeps Book's size.
  await sizeIn('book');
  await p.evaluate(async () => {
    const v = (window as any).__typeset;
    v.setOption(v.themeById('book'), 'face', 'Charis');
    await v.reader.settingsChanged();
  });
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.appearance.look.chain[0])).toBe('Charis');
  expect(await p.evaluate(() => (window as any).__typeset.reader.M.fs)).toBe(17);
});

test("a chapter's head is set as in the book, and the text begins on the row below", async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const head = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      k = r.cur,
      col = document.querySelector<HTMLElement>(`.col[data-col="${k}"]`)!;
    const h = col.querySelector<HTMLElement>('.chead')!,
      lines = [...h.querySelectorAll<HTMLElement>('.hline')];
    const text = (col.querySelector('.ln[data-b]') as HTMLElement).getBoundingClientRect();
    const sl = r.strip.layouts.get(r.strip.itemAt(k).sec);
    const ui = getComputedStyle(document.documentElement).getPropertyValue('--f-ui');
    return {
      lines: lines.map(l => l.innerText.trim()),
      faces: [...new Set(lines.map(l => getComputedStyle(l).fontFamily))].map(f => f === ui.trim()),
      weights: [...new Set(lines.map(l => getComputedStyle(l).fontWeight))],
      inColumn: lines.every(l => {
        const b = l.getBoundingClientRect(),
          c = col.getBoundingClientRect();
        return b.left >= c.left - 1 && b.right <= c.right + 1;
      }),
      under: Math.max(...lines.map(l => l.getBoundingClientRect().bottom)) <= text.top + 1,
      textRow: Math.round((text.top - col.getBoundingClientRect().top) / r.M.lh),
      headRows: sl.headRows,
      label: h.querySelectorAll('.label').length,
    };
  });
  expect(head.lines).toEqual(['CHAPTER I.\nTHE TWO POETS OF SAFFRON PARK']);
  expect(head.faces).toEqual([false]);
  expect(head.weights).toEqual(['400']);
  expect(head).toMatchObject({ inColumn: true, under: true, label: 0 });
  expect(head.textRow).toBe(head.headRows);
  // The first paragraph is also set as in the book: indented by 1 em, with no small capitals.
  const first = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      ln = document.querySelector<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`)!;
    return { indent: Math.round(parseFloat(ln.style.left) * 10) / 10, em: r.M.fs, caps: !!ln.querySelector('.sc') };
  });
  expect(first).toEqual({ indent: first.em, em: first.em, caps: false });
});

test('each step of the margins setting narrows the line, at any window width', async ({ page: p }) => {
  await openSample(p);
  await fillWindow(p);
  const at = async (m: number) => {
    await p.evaluate(async m => {
      const v = (window as any).__typeset;
      v.setOption(v.themeById(v.settings.theme), 'margins', m);
      await v.reader.settingsChanged();
    }, m);
    // Waits until the page has the geometry of these settings, because a layout for the window's
    // new size may finish later.
    await expect
      .poll(() =>
        p.evaluate(() => {
          const r = (window as any).__typeset.reader;
          return r.M.colW === r.measure(undefined, r.appearance.wanted()).colW;
        }),
      )
      .toBe(true);
    return p.evaluate(() => {
      const M = (window as any).__typeset.reader.M;
      return { colW: M.colW, x0: M.x0 };
    });
  };
  for (const [w, h] of [
    [390, 844],
    [900, 800],
    [1600, 900],
  ]) {
    await p.setViewportSize({ width: w, height: h });
    const lines = [];
    for (const m of [-10, -5, -1, 0, 1, 5, 10]) lines.push((await at(m)).colW);
    // Each step narrows the line, whether or not the window is wide enough to cap its length.
    for (let i = 1; i < lines.length; i++) expect(lines[i], `${w} wide: ${lines}`).toBeLessThan(lines[i - 1]);
  }
  // On a phone the margins follow Apple Books, whose margins measure 13, 26, 40, 57 and 75 pt a
  // side on a screen 402 wide. The default is a tenth of the width. A step is 8% of the default,
  // and the smallest margin is 30% of it.
  await p.setViewportSize({ width: 402, height: 874 });
  const margins = [];
  for (const m of [-10, -5, 0, 5, 10]) margins.push((await at(m)).x0);
  expect(margins).toEqual([12, 24, 40, 56, 72]);
});

test("the Book theme uses a book's own line spacing unless the user has set one", async ({ page: p }) => {
  test.setTimeout(120000);
  await openFile(p, '../bench/fixtures/original.epub');
  await laidOut(p);
  // Waits until the line height is `ls` times the text size.
  const at = (ls: number) =>
    p.waitForFunction(ls => {
      const M = (window as any).__typeset.reader.M;
      return M && M.lh === Math.round(M.fs * ls);
    }, ls);
  // Changes a setting as the panel does, and starts a new layout.
  const use = (fn: string) =>
    p.evaluate(fn => {
      const v = (window as any).__typeset,
        b = v.themeById('book');
      new Function('v', 'b', fn)(v, b);
      v.reader.settingsChanged();
    }, fn);
  await at(1.5);
  await use("v.settings.theme = 'linen'");
  await at(1.55);
  await use("v.settings.theme = 'book'");
  await at(1.5);
  // The user's own line spacing replaces the book's. After a reset, the book's is used again.
  await use("v.setOption(b, 'lineSpacing', 1.3)");
  await at(1.3);
  await use('v.resetOptions(b)');
  await at(1.5);
  // A book without a line spacing of its own gets Book's.
  await openSample(p);
  await laidOut(p);
  await at(1.3);
});

test("on a phone a book's own head stays in its column and in its rows", async ({ page: p }) => {
  await p.setViewportSize({ width: 390, height: 760 });
  const heads = [
    'A <b>bold</b> title',
    'Uncharacteristically-Constantinopolitanisationally',
    'Donaudampfschifffahrtsgesellschaftskapitänswitwe',
    '第一章 她是一个聪明的女子，从小就跟着父亲读书写字，后来又学会了',
    'The suburb of Saffron Park—red and ragged as a cloud of sunset—at evening',
  ];
  const css = '<style>h1 { font-size: 2.2em; font-weight: normal; margin: 0; text-align: center }</style>';
  const text = '<p>The suburb of Saffron Park lay on the sunset side of London.</p>'.repeat(5);
  const pages = heads.map(h => `${css}<h1>${h}</h1>${text}`);
  await openFile(p, { name: 'heads.epub', buffer: epubOf('Heads', '', pages) });
  await laidOut(p);
  for (const theme of ['book', 'open', 'clear']) {
    await p.evaluate(async t => {
      const v = (window as any).__typeset;
      v.settings.theme = t;
      await v.reader.settingsChanged();
    }, theme);
    for (let sec = 0; sec < heads.length; sec++) {
      const head = await p.evaluate(sec => {
        const r = (window as any).__typeset.reader,
          col = r.strip.secStart[sec];
        r.jump(col);
        const el = document.querySelector(`.col[data-col="${col}"] .chead`)!,
          line = el.querySelector('.hline')!,
          band = el.getBoundingClientRect(),
          text = document.createRange();
        text.selectNodeContents(line);
        const t = text.getBoundingClientRect(),
          bold = el.querySelector('b');
        return {
          past: Math.max(band.left - t.left, t.right - band.right),
          over: band.top - line.getBoundingClientRect().top,
          bold: bold && /"wght" (\d+)$/.exec(getComputedStyle(bold).fontVariationSettings)![1],
          wB: getComputedStyle(document.documentElement).getPropertyValue('--wB'),
        };
      }, sec);
      expect(head.past, `${theme}: ${heads[sec]}, past the column`).toBeLessThan(1);
      expect(head.over, `${theme}: ${heads[sec]}, over its rows`).toBeLessThan(1);
      if (head.bold) expect(head.bold).toBe(head.wB);
    }
  }
});

test("the name of a part is within the rows of its first chapter's head", async ({ page: p }) => {
  // On a page of fewer than 16 rows the reader's own head has 4 rows, unless its lines need more.
  await p.setViewportSize({ width: 390, height: 400 });
  const text = 'The suburb of Saffron Park lay on the sunset side of London. '.repeat(20);
  const part = 'Book the First: The Two Poets, and the Secret of a Garden in the Suburbs';
  // A heading with no text under it is the name of a part.
  const md = `# ${part}\n\n# Chapter I: The Suburb\n\n${text}\n\n# Chapter II: The Garden\n\n${text}`;
  await openFile(p, { name: 'part.md', buffer: Buffer.from(md) });
  for (const theme of ['book', 'open']) {
    const head = await p.evaluate(async t => {
      const v = (window as any).__typeset;
      v.settings.theme = t;
      await v.reader.settingsChanged();
      const col = v.reader.strip.secStart[v.reader.book.sections.findIndex((s: any) => s.part)];
      v.reader.jump(col);
      const el = document.querySelector(`.col[data-col="${col}"] .chead`)!;
      const top = (e: Element) => e.getBoundingClientRect().top;
      return { lines: el.children.length, over: top(el) - Math.min(...[...el.children].map(top)) };
    }, theme);
    expect(head.lines).toBe(3);
    expect(head.over, theme).toBeLessThan(1);
  }
});

test("a book's own head is aligned as the book sets it, at the start or centred", async ({ page: p }) => {
  test.setTimeout(120000);
  await openFile(p, '../bench/fixtures/original.epub');
  await laidOut(p);
  // Moves to the first column with a head of the book's own, and returns the space before and after
  // the head's line.
  const at = async () => {
    for (let k = 0; k < 6; k++) {
      await p.evaluate(k => (window as any).__typeset.reader.jump(k), k);
      await settled(p);
      const x = await p.evaluate(k => {
        const c = document.querySelector(`.col[data-col="${k}"]`),
          l = c?.querySelector('.chead .hline');
        if (!c || !l) return null;
        const cr = c.querySelector('.chead')!.getBoundingClientRect(),
          r = l.getBoundingClientRect();
        return [r.left - cr.left, cr.right - r.right].map(Math.round);
      }, k);
      if (x) return x;
    }
    return null;
  };
  const [before, after] = (await at())!;
  expect(before).toBeLessThanOrEqual(1);
  expect(after).toBeGreaterThan(40);
  // As in the book, the credit under the head is not justified although the text is, and the rule
  // after it is a third of the column wide, at the column's start.
  const k0 = await cur(p);
  expect(
    await p.evaluate(k => {
      const c = document.querySelector(`.col[data-col="${k}"]`)!,
        r = c.querySelector('.trule');
      if (!r) return null;
      const cw = c.querySelector('.chead')!.getBoundingClientRect(),
        rr = r.getBoundingClientRect();
      return [Math.round(rr.left - cw.left), Math.round((rr.width / cw.width) * 10) / 10];
    }, k0),
  ).toEqual([0, 0.3]);
  expect(
    await p.evaluate(k => {
      const ls = [...document.querySelectorAll(`.col[data-col="${k}"] .ln`)];
      const credit = ls.find(l => l.textContent!.startsWith('Set for'));
      return [credit?.classList.contains('j'), ls.some(l => l.classList.contains('j'))];
    }, k0),
  ).toEqual([false, true]);
  await openSample(p);
  await laidOut(p);
  await toChapterOne(p);
  const k = await cur(p);
  const [l, r] = await p.evaluate(k => {
    const c = document.querySelector(`.col[data-col="${k}"] .chead`)!,
      h = c.querySelector('.hline')!;
    const cr = c.getBoundingClientRect(),
      hr = h.getBoundingClientRect();
    return [hr.left - cr.left, cr.right - hr.right];
  }, k);
  expect(Math.abs(l - r)).toBeLessThan(2);
});

test('lines fit with customised spacing, bold text and margins, and reset undoes them', async ({ page: p }) => {
  await openSample(p);
  for (const id of ['warm', 'open']) {
    await p.evaluate(t => {
      const v = (window as any).__typeset,
        th = v.themeById(t);
      v.settings.theme = t;
      v.setOption(th, 'charSpacing', 3);
      v.setOption(th, 'wordSpacing', 8);
      v.setOption(th, 'boldText', !th.options.boldText);
      v.setOption(th, 'lineSpacing', 1.8);
      v.setOption(th, 'margins', 2);
      v.setOption(th, 'justify', true);
    }, id);
    const r = await fitAll(p);
    expect(r.over, `${id} ${JSON.stringify(r)}`).toBe(0);
    const ls = await p.evaluate(() => getComputedStyle(document.querySelector('.ln')!).letterSpacing);
    expect(parseFloat(ls)).toBeGreaterThan(0.3);
  }
  await p.keyboard.press('s');
  await p.keyboard.press('c');
  await p.keyboard.press('0');
  await expect
    .poll(() => p.evaluate(() => Object.keys((window as any).__typeset.themes.opts.open || {}).length))
    .toBe(0);
});

// A server that is down, and one that answers any path with a page of its own.
for (const answer of [
  { status: 503, body: 'down' },
  { status: 200, contentType: 'text/html', body: '<!doctype html><title>Not here</title>' },
])
  test(`hyphenation patterns that failed to load are requested again (${answer.status})`, async ({ page: p }) => {
    let failed = 0;
    await p.route('**/hyph/*.bin', r => (failed++ ? r.continue() : r.fulfill(answer)));
    await openSample(p);
    await toChapterOne(p);
    expect(failed).toBeGreaterThan(0);
    // A layout at another size requests the patterns again. This time they load, and words are
    // hyphenated.
    await p.evaluate(() => {
      const w = window as any;
      w.__typeset.settings.step = 6;
      return w.__typeset.reader.settingsChanged();
    });
    await expect
      .poll(() => p.evaluate(() => document.querySelectorAll('.col .ln.hy').length), { timeout: 15000 })
      .toBeGreaterThan(0);
  });
