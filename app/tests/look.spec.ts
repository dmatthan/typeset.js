/** The look: the themes, Aa and its Style, dark paper, high contrast, the colours read on
 *  whatever paper they are on. */
import { access } from './audit';
import { expect, laidOut, openSample, test, toChapterOne } from './fixtures';

test("the stock palette (what a theme file, a new theme or a page's paper takes from the default) and the highlights are the reader's own", async ({
  page: p,
}) => {
  await openSample(p);
  const diff = await p.evaluate(async () => {
    // (the module as the dev server serves it to the page)
    const at = '/src/reader/themes.svelte.ts';
    const { STOCK, HIGHLIGHTS } = await import(/* @vite-ignore */ at);
    // (as painted: a browser may keep oklch() as it was written)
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
      // the highlights, colour and how much of it (a theme's own are worked out from these)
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

test("the reader's menus and dialogs take each theme's paper, softened, and its quieter inks read on them", async ({
  page: p,
}) => {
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
        // the text over each highlight, laid on the paper as the page lays it, reads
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
          // (its own: near the paper, not the default's)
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
  // every surface within a step of its paper: the theme's, softened
  expect(out.far).toEqual([]);
});

test('dark paper, help, reset', async ({ page: p }) => {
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
  // each row its keys, drawn as keys, and a few words: nothing to read through
  const rows = await p.locator('.dialog .row').evaluateAll(rs =>
    rs.map(r => ({
      keys: [...r.querySelectorAll('.keys > *')].every(k => k.matches('kbd, .or, .to')),
      caps: r.querySelectorAll('.keys kbd').length,
      words: (r.querySelector('.what')?.textContent ?? '').trim().split(/\s+/).length,
    })),
  );
  expect(rows.length).toBeGreaterThan(20);
  expect(rows.filter(r => !r.keys || !r.caps || r.words > 5)).toEqual([]);
  // the way from the keyboard to a note, a link or a picture in the text
  await expect(p.locator('.dialog .row', { hasText: 'Open note, link or picture' })).toHaveCount(1);
  await expect(p.locator('.dialog p')).toHaveCount(0);
});

test('high contrast: what is chosen is ringed, the filled background gone', async ({ page: p, browserName }) => {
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

test('a contents row under the pointer, or read, keeps its quieter words readable (4.5:1 on its tint)', async ({
  page: p,
}) => {
  await openSample(p);
  // (a chapter read: its title in the quieter ink)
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

test("Style's sliders show their values, each a change from the theme's design, the design in the middle", async ({
  page: p,
}) => {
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
  // what a reader reads at a glance; the spacings and margins at 0, the middle
  expect(sliders).toEqual([
    { label: 'Line spacing', shown: '1.30', mid: false },
    { label: 'Letters', shown: '0%', mid: true },
    { label: 'Words', shown: '0%', mid: true },
    { label: 'Margins', shown: '0%', mid: true },
  ]);
});

test("Aa's theme cards show their faces together, once their previews have come; the faces themselves wait for a theme to be chosen", async ({
  page: p,
}) => {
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
  // (each card's "Aa" as drawn: its colour's opacity)
  const shown = () =>
    cards.evaluateAll(els =>
      els.map(e => {
        const c = getComputedStyle(e).color;
        const a = c.match(/[\d.]+(?=\))/);
        return c.startsWith('rgba') || c.includes('/') ? parseFloat(a![0]) : 1;
      }),
    );
  // still on their way: none of them yet
  expect((await shown()).every(a => a === 0)).toBe(true);
  release();
  await expect.poll(async () => (await shown()).every(a => a === 1)).toBe(true);
  // each in a preview of its own face, as wide as the face itself (Chromium on Linux rounds
  // each of the two letters to whole px)
  const drawn = () =>
    cards.evaluateAll(els =>
      els.map(e => {
        const r = document.createRange();
        r.selectNodeContents(e);
        return r.getBoundingClientRect().width;
      }),
    );
  const previews = await drawn();
  // the faces' names, one step in, are previews too; nothing more has been fetched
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

test("making a theme asks a name, a face and a paper; the rest is ours: the face's weights, ink and accent read on the paper, a night of its own", async ({
  page: p,
}) => {
  await openSample(p);
  await p.keyboard.press('s');
  await p.keyboard.press('n');
  const dialog = p.getByRole('dialog', { name: 'New theme' });
  await expect(dialog).toBeVisible();
  // nothing a reader need decide: no weights, no spacing (those are Style's, for every theme)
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

test('a pasted theme imports, saves and is chosen', async ({ page: p }) => {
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
  // the light ink was too faint: it is repaired and the repair is said
  await expect(p.locator('.notes')).toContainText('too faint');
  await p.getByRole('button', { name: 'Save theme' }).click();
  await expect(p.locator('.th[aria-pressed="true"] .nm')).toHaveText('Harbour');
  await expect
    .poll(() => p.evaluate(() => getComputedStyle(document.querySelector('.ln')!).fontFamily))
    .toContain('Charis');
});

test("a theme deleted is gone, and the reader's changes to the others stay", async ({ page: p }) => {
  await openSample(p);
  const kept = () =>
    p.evaluate(() => {
      const { themes, settings } = (window as any).__typeset;
      return { theirs: themes.user.map((t: any) => t.name), book: { ...themes.opts.book }, now: settings.theme };
    });
  // Book with its text not justified, then a theme made from it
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

test('a theme whose face only the machine has is set, and drawn, in the next one', async ({ page: p }) => {
  await openSample(p);
  // (a face the page finds by its name and the press has not got, as an installed one is:
  // here a monospaced one, far wider than any the text is measured in)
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
  // (said where the theme is made, whose preview is drawn as the book will be)
  await expect(p.locator('.hint.warn')).toBeVisible();
  await p.getByRole('button', { name: 'Save theme' }).click();
  await expect(p.locator('.th[aria-pressed="true"] .nm')).toHaveText('Elsewhere');
  await p.keyboard.press('Escape');
  await laidOut(p);
  await toChapterOne(p);
  // the page names the faces the lines were measured in, no other; and they fit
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

test('type and appearance: the themes, Match device, and Style one step in, all by key too', async ({ page: p }) => {
  await openSample(p);
  await p.keyboard.press('s');
  const panel = p.getByRole('dialog', { name: 'Type and appearance' });
  await expect(panel).toBeVisible();
  // fits in the window without scrolling
  expect(await panel.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
  await expect(panel.locator('.th')).toHaveCount(6);
  await p.keyboard.press('t');
  await expect(panel.locator('.th[aria-pressed="true"] .nm')).toHaveText('Slate');
  // the device's appearance, or one chosen
  await expect(panel.getByRole('switch', { name: 'Match device' })).toHaveAttribute('aria-checked', 'true');
  await panel.getByRole('switch', { name: 'Match device' }).click();
  await expect(panel.getByRole('group', { name: 'Appearance' })).toBeVisible();
  await panel.getByRole('switch', { name: 'Match device' }).click();
  // Style: another face for this theme; Reset gives back its own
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
  // a click on the page closes it too
  await p.keyboard.press('s');
  await p.mouse.click(400, 500);
  await expect(panel).toHaveCount(0);
});

test.describe('with motion', () => {
  test.use({ motion: null });
  test('a page that turns dark does so whole: its paper with its letters, from side to side', async ({ page: p }) => {
    await openSample(p);
    const r = await p.evaluate(async () => {
      const { settings } = (window as any).__typeset;
      const colour = (el: Element, k: 'backgroundColor' | 'color') => getComputedStyle(el)[k];
      const reader = document.querySelector('.reader')!,
        line = document.querySelector('.col .ln:not(.brk)')!;
      const was = [colour(reader, 'backgroundColor'), colour(line, 'color')];
      settings.appearance = 'dark';
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      const soon = [colour(reader, 'backgroundColor'), colour(line, 'color')];
      await new Promise(r => setTimeout(r, 2000));
      return { was, soon, later: [colour(reader, 'backgroundColor'), colour(line, 'color')] };
    });
    expect(r.soon).toEqual(r.later);
    expect(r.soon[0]).not.toBe(r.was[0]);
    expect(r.soon[1]).not.toBe(r.was[1]);
  });
});
