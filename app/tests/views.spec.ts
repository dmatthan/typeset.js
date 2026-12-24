import { devices, type Page } from '@playwright/test';
import { expect, firstCol, openFile, openSample, test } from './fixtures';
import { layout, access, still } from './audit';

// Every view at sizes from a wide screen to a small phone, light and dark: the layout rules in
// audit.ts and, at three of the sizes, an accessibility audit. With SHOTS=dir it saves a screenshot
// of each view, and also runs in Firefox and WebKit.
const SHOTS = process.env.SHOTS;
const device = (n: string) => {
  const { defaultBrowserType: _, ...d } = devices[n];
  return d;
};
// (`books`: the views of a book's notes and pictures too, at sizes that span the shapes)
const SIZES = [
  { size: 'wide', use: { viewport: { width: 1440, height: 900 } }, axe: true, books: false },
  { size: 'desktop', use: { viewport: { width: 1280, height: 800 } }, axe: false, books: true },
  { size: 'laptop', use: { viewport: { width: 1024, height: 640 } }, axe: false, books: false },
  { size: 'window', use: { viewport: { width: 700, height: 520 } }, axe: false, books: true },
  {
    size: 'dark',
    use: { viewport: { width: 1280, height: 800 }, colorScheme: 'dark' as const },
    axe: true,
    books: false,
  },
  { size: 'tablet', use: device('iPad Mini'), axe: false, books: false },
  { size: 'phone', use: device('iPhone 13'), axe: true, books: true },
  { size: 'phone-sideways', use: device('iPhone 13 landscape'), axe: false, books: true },
  { size: 'small-phone', use: device('iPhone SE'), axe: false, books: true },
];

/** A word in the column in view selected as the hand would: a double click, or (a touch
 *  screen's selection being the system's own) the selection the system would make. */
async function selectWord(p: Page, touch: boolean, line = 4) {
  const k = await p.evaluate(() => (window as any).__typeset.reader.cur);
  const lns = p.locator(`.col[data-col="${k}"] .ln[data-b]`);
  const n = Math.min(line, (await lns.count()) - 1);
  if (!touch) {
    // (the middle of a word: a point across the line may fall in a space)
    const b = await lns.nth(n).evaluate(ln => {
      const t = [...ln.childNodes].find(c => c.nodeType === 3 && /\S{4,}/.test(c.textContent!)) as Text;
      const w = /\S{4,}/.exec(t.data)!,
        r = document.createRange();
      r.setStart(t, w.index);
      r.setEnd(t, w.index + w[0].length);
      const x = r.getBoundingClientRect();
      return { x: x.left + x.width / 2, y: x.top + x.height / 2 };
    });
    await p.mouse.dblclick(b.x, b.y);
  } else
    await lns.nth(n).evaluate(ln => {
      const t = [...ln.childNodes].find(c => c.nodeType === 3 && /\S+\s+\S+/.test(c.textContent!)) as Text;
      const w = [...t.data.matchAll(/\S+/g)];
      getSelection()!.setBaseAndExtent(t, w[0].index!, t, w[1].index! + w[1][0].length);
    });
  await expect(p.locator('.chip-pop')).toBeVisible();
}

for (const { size, use, axe, books } of SIZES)
  test.describe(size, () => {
    test.use(use);
    const touch = !!(use as { hasTouch?: boolean }).hasTouch;

    test(`every view holds its shape (${size})`, async ({ page: p, browserName }) => {
      test.skip(
        browserName !== 'chromium' && !SHOTS,
        'the layout is checked in one engine; the others run the interactions',
      );
      test.setTimeout(240_000);
      const found: string[] = [];
      const check = async (where: string, roots: string[], clear = '') => {
        await still(p);
        for (const f of await layout(p, roots, touch, clear)) found.push(`${where}: ${f}`);
        if (axe) for (const f of await access(p)) found.push(`${where}: axe ${f}`);
        if (SHOTS) await p.screenshot({ path: `${SHOTS}/${size}-${where}.png` });
      };
      const esc = async (gone: string) => {
        await p.keyboard.press('Escape');
        await expect(p.locator(gone)).toHaveCount(0);
      };

      // the book: at rest, then the bar
      await openSample(p);
      // a full page of text (past the title and the chapter's opening), whatever the size
      await p.evaluate(() => {
        const r = (window as any).__typeset.reader;
        for (let k = 12; k < r.strip.N; k++) {
          r.jump(k);
          if (document.querySelectorAll(`.col[data-col="${k}"] .ln[data-b]`).length >= 8) return;
        }
      });
      // reading, once the bar has gone (the head and the page's number have no paper of their
      // own: they keep off the book's lines)
      const lines = '.col .ln';
      if (!touch) await p.mouse.move((640 * ((use as any).viewport?.width ?? 1280)) / 1280, 300);
      await expect(p.locator('.bar')).toHaveClass(/away/, { timeout: 10_000 });
      await check('reader', ['.bar', '.progress', '.stage'], lines);
      const st = (await p.locator('.stage').boundingBox())!;
      // (a finger's tap in the middle shows the bar once it has gone after the opening)
      const middle = [st.x + st.width / 2, st.y + st.height / 2] as const;
      if (touch) await p.touchscreen.tap(...middle);
      else await p.mouse.move(middle[0], 20);
      await expect(p.locator('.bar')).not.toHaveClass(/away/);
      await check('bar', ['.bar', '.progress', '.more'], lines);
      // the menu at the end of the foot (the bar may have gone during the check: shown again)
      const more = p.getByRole('button', { name: 'More' });
      if (!touch) await p.mouse.move(middle[0], 24);
      else if (await p.locator('.bar.away').count()) await p.touchscreen.tap(...middle);
      if (touch) await more.tap();
      else await more.click();
      await expect(p.getByRole('menu')).toBeVisible();
      await check('more', ['.menu']);
      await p.keyboard.press('Escape');
      await expect(p.getByRole('menu')).toHaveCount(0);
      // a bookmark on this page, for the contents' list
      await p.keyboard.press('b');

      // a selection's menu; a note written
      await selectWord(p, touch);
      // (the mouse has left the bar, which goes a moment later: not while the page is read)
      if (!touch) await expect(p.locator('.bar')).toHaveClass(/away/);
      await check('menu', ['.chip-pop']);
      // (the colours, Note and Copy in one row, however narrow the phone)
      const rows = await p
        .locator('.chip-pop > .dot, .chip-pop > .act')
        .evaluateAll(els => new Set(els.map(e => Math.round(e.getBoundingClientRect().top))).size);
      expect(rows, 'the menu in one row').toBe(1);
      await p.keyboard.press('n');
      await expect(p.locator('.dialog')).toBeVisible();
      await check('note-dialog', ['.dialog']);
      await p
        .getByRole('textbox', { name: 'Your note' })
        .fill('A first thought about this, long enough to wrap onto a second line in a card.');
      await p.getByRole('button', { name: 'Done' }).click();
      await expect(p.locator('.dialog')).toHaveCount(0);
      // the highlight's own menu: its colours and its actions in one row, on any phone but the
      // narrowest (a 320 one wraps)
      const mark = p.locator('.col mark.hl[data-a]').first();
      // (the bar came back as the note closed, and the foot's numbers fade as it goes)
      await expect(p.locator('.bar')).toHaveClass(/away/);
      if (touch) await mark.tap();
      else await mark.click();
      await expect(p.getByRole('button', { name: 'Remove highlight' })).toBeVisible();
      await check('highlight-menu', ['.chip-pop']);
      const W = await p.evaluate(() => innerWidth);
      if (W >= 360)
        expect(
          await p
            .locator('.chip-pop > button')
            .evaluateAll(els => new Set(els.map(e => Math.round(e.getBoundingClientRect().top))).size),
          "the highlight's menu in one row",
        ).toBe(1);
      await p.keyboard.press('Escape');
      await expect(p.locator('.chip-pop')).toHaveCount(0);
      await p.evaluate(() => {
        const r = (window as any).__typeset.reader;
        const lns = document.querySelectorAll<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`),
          ln = lns[Math.min(9, lns.length - 1)];
        const sec = r.strip.itemAt(r.cur).sec,
          b = r.book.sections[sec].blocks[+ln.dataset.b!],
          s0 = +ln.dataset.s!;
        r.ownNotes.add([{ key: b.key, s: s0, e: Math.min(b.t.length, s0 + 40) }], 3, 'A second.');
        r.marking.refreshSection(sec);
      });

      // the contents and the highlights
      await p.keyboard.press('m');
      await expect(p.locator('.contents')).toBeVisible();
      await check('contents', ['.contents']);
      await p.getByRole('button', { name: 'Bookmarks' }).click();
      await check('bookmarks', ['.contents']);
      await p.getByRole('button', { name: 'Highlights' }).click();
      await check('highlights', ['.contents']);
      await esc('.contents');

      // type and appearance, its Style page, a theme being made (once the bar, back as the
      // note closed, has gone: the foot's numbers fade with it)
      await expect(p.locator('.bar')).toHaveClass(/away/);
      await p.keyboard.press('s');
      await expect(p.locator('.panel')).toBeVisible();
      await check('settings', ['.panel']);
      await p.locator('.panel .row.nav', { hasText: 'Style' }).click();
      await check('style', ['.panel']);
      await p.getByRole('button', { name: 'New theme from this' }).click();
      await expect(p.locator('.dialog')).toBeVisible();
      await check('theme-editor', ['.dialog']);
      await esc('.dialog');
      await p.evaluate(() => {
        (window as any).__typeset.ui.dialog = null;
      });

      // help, find
      await p.keyboard.press('?');
      await expect(p.locator('.dialog')).toBeVisible();
      await check('help', ['.dialog']);
      await esc('.dialog');
      // a link out of the book, asked about (a long address: it wraps within the dialog)
      await p.evaluate(() =>
        (window as any).__typeset.reader.references.openLink(
          'https://example.org/a/rather/long/address/for/a/phone/to/wrap/within/its/dialog?with=a&query=too',
        ),
      );
      await expect(p.locator('.dialog')).toBeVisible();
      await check('link', ['.dialog']);
      await esc('.dialog');
      await p.keyboard.press('/');
      await p.keyboard.type('Syme');
      await p.keyboard.press('Enter');
      await expect(p.locator('.find')).toBeVisible();
      await check('find', ['.find']);
      await p.keyboard.press('Escape');
      await p.keyboard.press('Escape');
      expect(found).toEqual([]);
    });

    test(`a book's notes and pictures hold their shape (${size})`, async ({ page: p, browserName }) => {
      test.skip(
        (browserName !== 'chromium' && !SHOTS) || !books,
        'the layout is checked in one engine, at a few sizes',
      );
      test.setTimeout(240_000);
      const found: string[] = [];
      const check = async (where: string, roots: string[]) => {
        await still(p);
        for (const f of await layout(p, roots, touch)) found.push(`${where}: ${f}`);
        if (SHOTS) await p.screenshot({ path: `${SHOTS}/${size}-${where}.png` });
      };
      // a note at its marker: the book's longest, so that it scrolls
      await openFile(p, '../bench/fixtures/artofwar.epub');
      const i = await p.evaluate(() => {
        const ns = (window as any).__typeset.reader.book.notes as { t: string }[];
        return ns.reduce((m, n, j) => (n.t.length > ns[m].t.length ? j : m), 0);
      });
      const k = await firstCol(p, `a.nr[data-n="${i}"]`);
      await still(p);
      const nr = p.locator(`.col[data-col="${k}"] a.nr[data-n="${i}"]`).first();
      if (touch) await nr.tap();
      else await nr.click();
      await expect(p.getByRole('dialog', { name: /^Note / })).toBeVisible();
      await check('footnote', ['.bn']);
      await p.keyboard.press('Escape');
      // a picture, large
      await openFile(p, '../bench/fixtures/beagle.epub');
      const f = await firstCol(p, 'figure.img');
      await still(p);
      const img = p.locator(`.col[data-col="${f}"] figure.img img`).first();
      if (touch) await img.tap();
      else await img.click();
      await expect(p.locator('.lb.shown')).toBeVisible();
      await check('image', ['.lb']);
      expect(found).toEqual([]);
    });
  });
