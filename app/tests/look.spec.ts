/** Tests the appearance: the themes, the panel "Type and appearance" and its Style page, dark
 *  paper, high contrast, and the contrast of the colours on each paper. */
import { access } from './audit';
import { expect, laidOut, openSample, test, toChapterOne, savedName } from './fixtures';

test("the default theme's colours and highlights in palette.ts match tokens.css", async ({ page: p }) => {
  await openSample(p);
  const diff = await p.evaluate(async () => {
    // The dev server's module, the one that the reader has loaded.
    const at = '/src/reader/palette.ts';
    const { STOCK, HIGHLIGHTS } = await import(/* @vite-ignore */ at);
    // Colours are compared as painted, because a browser may give back oklch() as it was written.
    const cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgb = (c: string) => {
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
      return `rgb(${[...cx.getImageData(0, 0, 1, 1).data].slice(0, 3).join(', ')})`;
    };
    const out: string[] = [];
    for (const mode of ['light', 'dark'] as const) {
      document.documentElement.setAttribute('data-theme', mode);
      const root = getComputedStyle(document.documentElement);
      for (const k of ['paper', 'ink', 'accent'] as const) {
        const tok = root
          .getPropertyValue('--' + k)
          .trim()
          .replace(/var\(--(\w+)\)/g, (_, v) => root.getPropertyValue('--' + v).trim());
        const [a, b] = [rgb(tok), rgb((STOCK as any)[mode][k])];
        const [x, y] = [a, b].map(v =>
          v
            .match(/[\d.]+/g)!
            .slice(0, 3)
            .map(Number),
        );
        if (x.some((v, i) => Math.abs(v - y[i]) > 1.5)) out.push(`${mode} ${k}: ${a} (tokens) against ${b} (STOCK)`);
      }
      // The colour and the opacity of each highlight. A theme's own highlights are computed from
      // these.
      const rgba = (c: string) => {
        cx.clearRect(0, 0, 1, 1);
        cx.fillStyle = c;
        cx.fillRect(0, 0, 1, 1);
        return [...cx.getImageData(0, 0, 1, 1).data];
      };
      (HIGHLIGHTS as any)[mode].forEach(([L, C, H, al]: number[], i: number) => {
        const [x, y] = [rgba(root.getPropertyValue(`--hl${i + 1}`).trim()), rgba(`oklch(${L} ${C} ${H} / ${al})`)];
        if (x.some((v, j) => Math.abs(v - y[j]) > 2))
          out.push(`${mode} --hl${i + 1}: ${x} (tokens) against ${y} (HIGHLIGHTS)`);
      });
    }
    return out;
  });
  expect(diff).toEqual([]);
});

test('in every theme the inks are readable on the paper, the menus and the dialogs', async ({ page: p }) => {
  await openSample(p);
  const out = await p.evaluate(async () => {
    const at = '/src/reader/themes.svelte.ts';
    const { BUILTIN } = await import(/* @vite-ignore */ at);
    const v = (window as any).__typeset,
      look = document.querySelector('.look')!;
    const cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const probe = document.createElement('div');
    look.append(probe);
    const rgb = (prop: 'color' | 'backgroundColor', val: string) => {
      probe.style[prop] = val;
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = getComputedStyle(probe)[prop];
      cx.fillRect(0, 0, 1, 1);
      return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (c: number[]) => {
      const [r, g, b] = c.map(x => {
        x /= 255;
        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: number[], b: number[]) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
      return (x + 0.05) / (y + 0.05);
    };
    const found: string[] = [],
      seen: string[] = [];
    for (const t of BUILTIN)
      for (const mode of ['light', 'dark']) {
        v.settings.theme = t.id;
        v.settings.appearance = mode;
        v.reader.appearance.themeChanged();
        const paper = rgb('backgroundColor', 'var(--paper)');
        // The contrast of the text on each highlight, which lies over the paper as it does on the
        // page.
        for (const h of ['--hl1', '--hl2', '--hl3', '--hl4']) {
          probe.style.backgroundColor = `var(${h})`;
          cx.fillStyle = `rgb(${paper.join(',')})`;
          cx.fillRect(0, 0, 1, 1);
          cx.fillStyle = getComputedStyle(probe).backgroundColor;
          cx.fillRect(0, 0, 1, 1);
          const over = [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3),
            k = ratio(rgb('color', 'var(--ink)'), over);
          if (k < 4.5) found.push(`${t.id} ${mode}: --ink on ${h} ${k.toFixed(2)}:1`);
        }
        for (const bg of ['--paper', '--surface', '--dialog', '--ground']) {
          const ground = rgb('backgroundColor', `var(${bg})`);
          // How far the background is from the theme's paper. A background of the default theme is
          // far.
          seen.push(
            `${t.id} ${mode} ${bg} ${ground.map((x, i) => Math.abs(x - paper[i])).reduce((m, x) => Math.max(m, x), 0)}`,
          );
          for (const ink of ['--ink', '--ink-2', '--ink-3']) {
            const k = ratio(rgb('color', `var(${ink})`), ground);
            if (k < 4.5) found.push(`${t.id} ${mode}: ${ink} on ${bg} ${k.toFixed(2)}:1`);
          }
        }
      }
    probe.remove();
    return { found, far: seen.filter(s => +s.split(' ').pop()! > 24) };
  });
  expect(out.found).toEqual([]);
  // Every background is close to its theme's paper.
  expect(out.far).toEqual([]);
});

test('P changes the paper to dark and back, and ? lists the keys', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('s');
  await p.keyboard.press('p');
  await p.keyboard.press('p');
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'dark');
  await p.keyboard.press('p');
  await expect(p.locator('html')).not.toHaveAttribute('data-theme', 'dark');
  await p.keyboard.press('Escape');
  await p.keyboard.press('?');
  await expect(p.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeVisible();
  // Each row has its keys, drawn as keys, and at most five words.
  const rows = await p.locator('.dialog .row').evaluateAll(rs =>
    rs.map(r => ({
      keys: [...r.querySelectorAll('.keys > *')].every(k => k.matches('kbd, .or, .to')),
      caps: r.querySelectorAll('.keys kbd').length,
      words: (r.querySelector('.what')?.textContent ?? '').trim().split(/\s+/).length,
    })),
  );
  expect(rows.length).toBeGreaterThan(20);
  expect(rows.filter(r => !r.keys || !r.caps || r.words > 5)).toEqual([]);
  // The list has the key that opens a note, a link or a picture in the text.
  await expect(p.locator('.dialog .row', { hasText: 'Open note, link or picture' })).toHaveCount(1);
  await expect(p.locator('.dialog p')).toHaveCount(0);
});

test('in high contrast the chosen theme has an outline', async ({ page: p, browserName }) => {
  test.skip(browserName !== 'chromium', 'forced colours are emulated in Chromium');
  await p.emulateMedia({ forcedColors: 'active' });
  await openSample(p);
  await p.keyboard.press('s');
  const ring = await p
    .locator('.th[aria-pressed=true]')
    .first()
    .evaluate(e => getComputedStyle(e).outlineStyle);
  expect(ring).toBe('solid');
});

test('a contents row keeps its contrast under the pointer and once its chapter is read', async ({ page: p }) => {
  await openSample(p);
  // The title of a chapter that has been read is in a paler ink.
  await toChapterOne(p);
  await p.evaluate(() => (window as any).__typeset.reader.go(20));
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  const rows = p.locator('.contents .row', { has: p.locator('.p') });
  for (const i of [1, 3]) {
    await rows.nth(i).hover();
    await expect
      .poll(() => rows.nth(i).evaluate(r => getComputedStyle(r).backgroundColor))
      .not.toBe('rgba(0, 0, 0, 0)');
    expect(await access(p), `row ${i} under the pointer`).toEqual([]);
  }
});

test("Style's sliders show their values as changes from the theme's design", async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('s');
  await p.getByRole('button', { name: /^Style/ }).click();
  const sliders = await p.locator('.panel .row.sl').evaluateAll(rows =>
    rows.map(r => {
      const i = r.querySelector('input')!,
        v = r.querySelector('.val');
      return {
        label: r.querySelector('.lbl')!.textContent!.trim(),
        shown: v?.textContent?.trim() ?? null,
        mid: (+i.min + +i.max) / 2 === +i.value,
      };
    }),
  );
  // Line spacing shows its value. The spacings and the margins show 0%, at the middle of the
  // slider.
  expect(sliders).toEqual([
    { label: 'Line spacing', shown: '1.30', mid: false },
    { label: 'Letter spacing', shown: '0%', mid: true },
    { label: 'Word spacing', shown: '0%', mid: true },
    { label: 'Margins', shown: '0%', mid: true },
  ]);
});

test('theme cards show font previews; the fonts load only when a theme is chosen', async ({ page: p }) => {
  const fetched = new Set<string>();
  p.on('request', r => {
    const font = /\/fonts\/([^?]+)/.exec(r.url());
    if (font) fetched.add(font[1]);
  });
  let release!: () => void;
  const held = new Promise<void>(r => (release = r));
  await p.route('**/previews*.css*', async r => {
    await held;
    await r.continue();
  });
  await openSample(p);
  const before = [...fetched].sort();
  await p.keyboard.press('s');
  const cards = p.locator('.themes .th .aa');
  await expect(cards).toHaveCount(6);
  // The opacity of each card's "Aa".
  const shown = () =>
    cards.evaluateAll(els =>
      els.map(e => {
        const c = getComputedStyle(e).color;
        const a = c.match(/[\d.]+(?=\))/);
        return c.startsWith('rgba') || c.includes('/') ? parseFloat(a![0]) : 1;
      }),
    );
  // The previews are still loading, and no card shows its letters.
  expect((await shown()).every(a => a === 0)).toBe(true);
  release();
  await expect.poll(async () => (await shown()).every(a => a === 1)).toBe(true);
  // Each card is drawn in a preview of its own font, which is as wide as the font itself. The
  // difference may be 1 px, because Chromium on Linux rounds both letters to whole pixels.
  const drawn = () =>
    cards.evaluateAll(els =>
      els.map(e => {
        const r = document.createRange();
        r.selectNodeContents(e);
        return r.getBoundingClientRect().width;
      }),
    );
  const previews = await drawn();
  // On the Style page the fonts' names are drawn in previews as well. No other font has been
  // fetched.
  await p.keyboard.press('c');
  await expect(p.getByRole('group', { name: 'Font' })).toBeVisible();
  await p.evaluate(() => document.fonts.ready);
  expect([...fetched].sort()).toEqual(before);
  await p.keyboard.press('Backspace');
  await cards.evaluateAll(els =>
    Promise.all(
      els.map(e => {
        e.style.fontFamily = getComputedStyle(e).fontFamily.replace(/"[^"]* preview", /g, '');
        const { fontWeight, fontSize, fontFamily } = getComputedStyle(e);
        return document.fonts.load(`${fontWeight} ${fontSize} ${fontFamily}`, 'Aa');
      }),
    ),
  );
  const real = await drawn();
  previews.forEach((w, i) => expect(Math.abs(w - real[i]), `card ${i}: ${w}, ${real[i]}`).toBeLessThanOrEqual(1));
});

test('a new theme asks for a name, a font and a paper colour, and derives the rest', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('s');
  await p.keyboard.press('n');
  const dialog = p.getByRole('dialog', { name: 'New theme' });
  await expect(dialog).toBeVisible();
  // The dialog has no weights and no spacing. Those are in Style, for every theme.
  for (const gone of ['Weight', 'Bold weight', 'Line spacing', 'Margins', 'Serif', 'Ink', 'Accent'])
    await expect(dialog.getByText(gone, { exact: true })).toHaveCount(0);
  await dialog.getByRole('textbox', { name: 'Theme name' }).fill('Harvest');
  await dialog.getByRole('button', { name: 'Fraunces' }).click();
  await dialog.getByLabel('Paper').fill('#f3e6cf');
  await p.getByRole('button', { name: 'Save theme' }).click();
  await expect(p.locator('.th[aria-pressed="true"] .nm')).toHaveText('Harvest');
  const t = await p.evaluate(() => {
    const v = (window as any).__typeset,
      t = v.themes.user.find((x: any) => x.name === 'Harvest'),
      fr = v.themeById('warm');
    const lum = (h: string) => {
      const c = [1, 3, 5]
        .map(i => parseInt(h.slice(i, i + 2), 16) / 255)
        .map(x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
      return (x + 0.05) / (y + 0.05);
    };
    return {
      family: t.type.family,
      weights: [t.type.weight, t.type.bold],
      faces: [fr.type.weight, fr.type.bold],
      paper: t.light.paper,
      ink: ratio(t.light.paper, t.light.ink),
      accent: ratio(t.light.paper, t.light.accent),
      night: lum(t.dark.paper),
      nightInk: ratio(t.dark.paper, t.dark.ink),
    };
  });
  expect(t.family).toBe('Fraunces');
  expect(t.weights).toEqual(t.faces);
  expect(t.paper).toBe('#f3e6cf');
  expect(t.ink).toBeGreaterThanOrEqual(7);
  expect(t.accent).toBeGreaterThanOrEqual(3.2);
  expect(t.night).toBeLessThan(0.05);
  expect(t.nightInk).toBeGreaterThanOrEqual(7);
});

test('a pasted theme is imported, saved, chosen and exported', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('s');
  await p.keyboard.press('n');
  await p.getByRole('button', { name: /From a file or an AI/ }).click();
  const theme = {
    format: 'typeset-theme/1',
    name: 'Harbour',
    font: { family: 'Charis', fallback: 'serif', weight: 400, boldWeight: 700 },
    layout: { lineSpacing: 1.6, justify: true },
    light: { paper: '#eef2f4', ink: '#8a8f93', accent: '#2f6f8f' },
    dark: { paper: '#1b2328', ink: '#d3dde3', accent: '#7fb6d1' },
  };
  await p.getByLabel('Theme to import').fill('```json\n' + JSON.stringify(theme) + '\n```');
  await p.getByRole('button', { name: 'Use this theme' }).click();
  // The light ink was too faint. The import corrects it and says so.
  await expect(p.locator('.notes')).toContainText('too faint');
  await p.getByRole('button', { name: 'Save theme' }).click();
  await expect(p.locator('.th[aria-pressed="true"] .nm')).toHaveText('Harbour');
  await expect
    .poll(() => p.evaluate(() => getComputedStyle(document.querySelector('.ln')!).fontFamily))
    .toContain('Charis');
  // The exported file has the theme with the corrected ink.
  await p.keyboard.press('c');
  const [file] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Export…' }).click()]);
  const text = Buffer.concat(await (await file.createReadStream()).toArray()).toString();
  const { light, ...rest } = theme;
  expect(savedName(file)).toBe('Harbour.theme.json');
  expect(JSON.parse(text)).toMatchObject({ ...rest, light: { paper: light.paper, accent: light.accent } });
});

test("deleting a theme keeps the user's changes to the other themes", async ({ page: p }) => {
  await openSample(p);
  const kept = () =>
    p.evaluate(() => {
      const { themes, settings } = (window as any).__typeset;
      return { theirs: themes.user.map((t: any) => t.name), book: { ...themes.opts.book }, now: settings.theme };
    });
  // Turns justification off in Book, then makes a theme from it.
  await p.keyboard.press('s');
  await p.keyboard.press('j');
  await p.keyboard.press('n');
  await p.getByLabel('Theme name').fill('Harvest');
  await p.getByRole('button', { name: 'Save theme' }).click();
  await expect.poll(kept).toMatchObject({ theirs: ['Harvest'], book: { justify: false } });
  await p.keyboard.press('c');
  await p.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(kept).toEqual({ theirs: [], book: { justify: false }, now: 'book' });
});

test('a theme with a font that only the device has is drawn in its fallback font', async ({ page: p }) => {
  await openSample(p);
  // The page can find this font by its name, but the engine does not have it, as with a font
  // installed on the device. It is monospaced, so its widths are far from those of any font that
  // the text is measured in.
  await p.evaluate(async () => {
    const face = new FontFace('Only Here', 'url(/fonts/JetBrainsMono.ttf)');
    document.fonts.add(await face.load());
  });
  await p.keyboard.press('s');
  await p.keyboard.press('n');
  await p.getByRole('button', { name: /From a file or an AI/ }).click();
  const theme = {
    format: 'typeset-theme/1',
    name: 'Elsewhere',
    font: { family: 'Only Here', fallback: 'serif', weight: 400, boldWeight: 700 },
    light: { paper: '#ffffff', ink: '#111111', accent: '#2f6f8f' },
  };
  await p.getByLabel('Theme to import').fill(JSON.stringify(theme));
  await p.getByRole('button', { name: 'Use this theme' }).click();
  // The theme's editor says so. Its preview is drawn in the same font as the book will be.
  await expect(p.locator('.hint')).toBeVisible();
  await p.getByRole('button', { name: 'Save theme' }).click();
  await expect(p.locator('.th[aria-pressed="true"] .nm')).toHaveText('Elsewhere');
  await p.keyboard.press('Escape');
  await laidOut(p);
  await toChapterOne(p);
  // The page uses only the font that the lines were measured in, and the lines fit.
  const { family, over } = await p.evaluate(() => {
    const lines = [...document.querySelectorAll<HTMLElement>('.col .ln')];
    return {
      family: getComputedStyle(lines[0]).fontFamily,
      over: lines.filter(ln => (window as any).__typeset.residual(ln) > 0.5).length,
    };
  });
  expect(family).toMatch(/^"?Literata/);
  expect(over).toBe(0);
});

test('the appearance panel changes the theme, Match device and the Style, also by key', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('s');
  const panel = p.getByRole('dialog', { name: 'Type and appearance' });
  await expect(panel).toBeVisible();
  // The panel fits in the window without scrolling.
  expect(await panel.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
  await expect(panel.locator('.th')).toHaveCount(6);
  await p.keyboard.press('t');
  await expect(panel.locator('.th[aria-pressed="true"] .nm')).toHaveText('Slate');
  // Match device follows the device's appearance. Without it, the user chooses one.
  await expect(panel.getByRole('switch', { name: 'Match device' })).toHaveAttribute('aria-checked', 'true');
  await panel.getByRole('switch', { name: 'Match device' }).click();
  await expect(panel.getByRole('group', { name: 'Appearance' })).toBeVisible();
  await panel.getByRole('switch', { name: 'Match device' }).click();
  // Style sets another font for the theme, and Reset restores the theme's own.
  await p.keyboard.press('c');
  await expect(panel.getByRole('heading', { name: 'Style' })).toBeVisible();
  await panel.getByRole('button', { name: /^Charis/ }).click();
  await expect
    .poll(() => p.evaluate(() => getComputedStyle(document.querySelector('.ln')!).fontFamily))
    .toContain('Charis');
  await p.keyboard.press('y');
  await expect(panel.getByRole('switch', { name: /Hyphenate/ })).toHaveAttribute('aria-checked', 'false');
  await panel.getByRole('button', { name: 'Reset' }).click();
  await expect
    .poll(() => p.evaluate(() => getComputedStyle(document.querySelector('.ln')!).fontFamily))
    .toContain('Newsreader');
  await expect(panel.getByRole('switch', { name: /Hyphenate/ })).toHaveAttribute('aria-checked', 'true');
  await p.keyboard.press('Escape');
  await expect(panel.locator('.th')).toHaveCount(6);
  await p.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  // A click on the page closes the panel too.
  await p.keyboard.press('s');
  await p.mouse.click(400, 500);
  await expect(panel).toHaveCount(0);
});

test('switching to dark changes the paper and the text in the same frame', async ({ page: p }) => {
  await openSample(p);
  const r = await p.evaluate(async () => {
    const colours = () => [
      getComputedStyle(document.querySelector('.reader')!).backgroundColor,
      getComputedStyle(document.querySelector('.col .ln:not(.brk)')!).color,
    ];
    const was = colours();
    (window as any).__typeset.settings.appearance = 'dark';
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    const soon = colours();
    await Promise.all(document.getAnimations().map(a => a.finished));
    return { was, soon, later: colours() };
  });
  expect(r.soon).toEqual(r.later);
  expect(r.soon[0]).not.toBe(r.was[0]);
  expect(r.soon[1]).not.toBe(r.was[1]);
});
