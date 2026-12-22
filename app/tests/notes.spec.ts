/** One's own notes on the page: beside their lines, in the rail, found again when the text
 *  has moved. */
import { type Page } from '@playwright/test';
import { cur, expect, laidOut, openSample, settled, test, toChapterOne } from './fixtures';

test('notes beside their lines: a dot in the gutter, ; shows them all, hover shows one, a move puts them away', async ({
  page: p,
}) => {
  // a window with no room for the notes' rail: the cards lie over the text
  await p.setViewportSize({ width: 960, height: 820 });
  await openSample(p);
  await toChapterOne(p);
  await p.keyboard.press('ArrowRight');
  await settled(p);
  // two noted highlights in the column in view
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    const lines = [...document.querySelectorAll<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`)];
    const sec = r.strip.itemAt(r.cur).sec,
      blocks = r.book.sections[sec].blocks;
    for (const [i, note] of [
      [2, 'First thought.'],
      [10, 'A second, longer thought about the passage.'],
    ] as const) {
      const ln = lines[i],
        b = blocks[+ln.dataset.b!],
        s0 = +ln.dataset.s!;
      r.ownNotes.add([{ key: b.key, s: s0, e: Math.min(b.t.length, s0 + 30) }], 1, note);
    }
    r.marking.refreshSection(sec);
  });
  const k = await cur(p);
  const dots = p.locator(`.col[data-col="${k}"] .nd`);
  await expect(dots).toHaveCount(2);
  // in the gutter: past the column's edge, never over its text
  const geo = await p.evaluate(k => {
    const col = document.querySelector(`.col[data-col="${k}"]`)!.getBoundingClientRect();
    return {
      right: col.right,
      dots: [...document.querySelectorAll(`.col[data-col="${k}"] .nd`)].map(d => d.getBoundingClientRect().left),
    };
  }, k);
  expect(geo.dots.every(x => x > geo.right)).toBe(true);
  // ; pins both, each over its column below its highlight, inside the window; a move puts
  // them away
  await p.keyboard.press(';');
  const cards = p.locator('.sn');
  await expect(cards).toHaveCount(2);
  const W = await p.evaluate(() => innerWidth);
  for (const b of await cards.evaluateAll(els =>
    els.map(e => e.getBoundingClientRect()).map(r => ({ left: r.left, right: r.right })),
  ))
    expect(b.left >= 0 && b.right <= W).toBe(true);
  const [a, z] = await cards.evaluateAll(els =>
    els.map(e => e.getBoundingClientRect()).map(r => ({ top: r.top, bottom: r.bottom })),
  );
  expect(z.top).toBeGreaterThanOrEqual(a.bottom);
  await p.keyboard.press('ArrowRight');
  await expect(cards).toHaveCount(0);
  await p.keyboard.press('ArrowLeft');
  await settled(p);
  // hovering a dot shows its note alone; a press on the card edits it
  await dots.first().hover();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('First thought.');
  const before = await cur(p);
  await cards.first().click();
  await expect(p.locator('.dialog')).toBeVisible();
  expect(await cur(p)).toBe(before);
});

/** Two noted highlights near the head of the column in view. */
async function twoNotes(p: Page) {
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    const lines = [...document.querySelectorAll<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`)];
    const sec = r.strip.itemAt(r.cur).sec,
      blocks = r.book.sections[sec].blocks;
    for (const [i, note] of [
      [2, 'First thought.'],
      [6, 'A second, longer thought about the passage.'],
    ] as const) {
      const ln = lines[i],
        b = blocks[+ln.dataset.b!],
        s0 = +ln.dataset.s!;
      r.ownNotes.add([{ key: b.key, s: s0, e: Math.min(b.t.length, s0 + 30) }], 1, note);
    }
    r.marking.refreshSection(sec);
  });
}

test('the notes rail: ; sets the text in one column with every note in view beside its line, kept until put away', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  expect(await p.evaluate(() => (window as any).__typeset.ui.cols)).toBe(2);
  await p.keyboard.press(';');
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.ui.cols)).toBe(1);
  await laidOut(p);
  await expect(p.locator('.rail')).toBeVisible();
  const cards = p.locator('.sn');
  await expect(cards).toHaveCount(0);
  await twoNotes(p);
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('First thought.');
  await expect(cards.nth(1)).toContainText('A second, longer thought');
  // each in the rail, past the text, level with its line (or below the card above it)
  const level = () =>
    p.evaluate(() => {
      const r = (window as any).__typeset.reader;
      const el = document.querySelector(`.col[data-col="${r.cur}"]`)!,
        col = el.getBoundingClientRect();
      const inView = el.querySelectorAll('.nd').length;
      let below = -Infinity;
      return {
        inView,
        cards: [...document.querySelectorAll<HTMLElement>('.sn')].map(c => {
          const card = c.getBoundingClientRect(),
            dot = document
              .querySelector(`.col[data-col="${r.cur}"] .nd[data-a="${CSS.escape(c.dataset.a!)}"]`)
              ?.getBoundingClientRect();
          const ok =
            !!dot &&
            card.left > col.right + r.M.lh &&
            (Math.abs(card.top - (dot.top + dot.height / 2 - r.M.lh / 2)) < 2 || card.top >= below);
          below = card.bottom;
          return ok;
        }),
      };
    });
  expect(await level()).toEqual({ inView: 2, cards: [true, true] });
  // set again at another size, on the same page (the chapter's first): every note then in
  // view has its card, level with its line
  const k = await cur(p);
  await p.evaluate(() => {
    const w = window as any;
    w.__typeset.settings.step = 2;
    return w.__typeset.reader.settingsChanged('layout');
  });
  await laidOut(p);
  expect(await cur(p)).toBe(k);
  await expect
    .poll(async () => {
      const l = await level();
      return l.cards.length === l.inView && l.cards.every(Boolean);
    })
    .toBe(true);
  // one's own note is edited in its card
  await cards.nth(0).locator('.txt').click();
  const field = cards.nth(0).locator('textarea');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('First thought.');
  await field.press('End');
  await field.pressSequentially(' Then a second.');
  await field.press('Control+Enter');
  await expect(field).toHaveCount(0);
  expect(await p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.map((a: any) => a.note))).toContain(
    'First thought. Then a second.',
  );
  // kept: another visit opens with it, and ; puts it away again, the spread back
  expect(await p.evaluate(() => (window as any).__typeset.kv.get('rail'))).toBe(true);
  await p.keyboard.press(';');
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.ui.cols)).toBe(2);
  await laidOut(p);
  await expect(p.locator('.rail')).toHaveCount(0);
  await expect(cards).toHaveCount(0);
  expect(await p.evaluate(() => (window as any).__typeset.kv.get('rail'))).toBe(false);
});

test("with the rail, the bar keeps over it, its buttons seen and pressed; the rail's foot goes to the book's other notes and puts it away", async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  // (read on from where the contents took it: the bar as it is while reading, no way back)
  await p.keyboard.press('ArrowRight');
  await expect(p.locator('.bar .return')).toHaveCount(0);
  // notes far apart: one here, one some chapters on
  await twoNotes(p);
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      sec = r.strip.itemAt(r.cur).sec + 3,
      b = r.book.sections[sec].blocks.find((x: any) => x.t.length > 80);
    r.ownNotes.add([{ key: b.key, s: 0, e: 40 }], 2, 'Further on.');
    r.marking.refreshSection(sec);
  });
  await p.keyboard.press(';');
  await laidOut(p);
  const bar = p.locator('.bar');
  await p.mouse.move(700, 10);
  await expect(bar).not.toHaveClass(/away/);
  // every button in the bar is what a press there meets, the rail under it
  const hits = await p.locator('.bar button, .bar a').evaluateAll(els =>
    els.map(el => {
      const b = el.getBoundingClientRect();
      return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('button, a') === el;
    }),
  );
  expect(hits.length).toBe(2);
  expect(hits.every(Boolean)).toBe(true);
  // (the rail lets presses through, so a hit alone does not show it is seen: the rail
  // begins under the bar, and no card goes under it)
  const barBottom = (await bar.boundingBox())!.y + 52;
  expect((await p.locator('.rail').boundingBox())!.y).toBeGreaterThanOrEqual(barBottom - 1);
  for (const c of await p.locator('.sn').all()) expect((await c.boundingBox())!.y).toBeGreaterThanOrEqual(barBottom);
  // the rail's foot: how many notes the book has, and the way to the others
  const foot = p.locator('.rail-foot');
  await expect(foot).toContainText('3 notes');
  const prev = foot.getByRole('button', { name: 'Previous note' }),
    next = foot.getByRole('button', { name: 'Next note' });
  await expect(prev).toBeDisabled();
  await next.click();
  await expect(p.locator('.sn', { hasText: 'Further on.' })).toBeVisible();
  await settled(p);
  await expect(next).toBeDisabled();
  await prev.click();
  await expect(p.locator('.sn', { hasText: 'A second, longer thought' })).toBeVisible();
  // a press in the rail is the rail's: on a card (to edit it) or its paper, the page stays
  const k = await p.evaluate(() => (window as any).__typeset.reader.noteCols()[0]);
  await expect.poll(() => cur(p)).toBe(k);
  await settled(p);
  await p.locator('.sn', { hasText: 'A second, longer thought' }).locator('.txt').click();
  await expect(p.locator('.sn.open textarea')).toBeFocused();
  await p.keyboard.press('Escape');
  const rail = (await p.locator('.rail').boundingBox())!;
  await p.mouse.click(rail.x + rail.width / 2, rail.y + rail.height - 120);
  await settled(p);
  expect(await cur(p)).toBe(k);
  // a page with none says so
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    r.jump(r.cur + 2);
  });
  await expect(p.locator('.sn')).toHaveCount(0);
  await expect(p.locator('.rail-empty')).toBeVisible();
  // put away from its own foot, or from the menu, where Notes is ticked while it shows
  await foot.getByRole('button', { name: 'Close the notes' }).click();
  await expect(p.locator('.rail')).toHaveCount(0);
  await p.keyboard.press(';');
  await expect(p.locator('.rail')).toBeVisible();
  await p.mouse.move(640, 790);
  await p.getByRole('button', { name: 'More' }).click();
  const notes = p.getByRole('menuitemcheckbox', { name: 'Notes beside the text' });
  await expect(notes).toHaveAttribute('aria-checked', 'true');
  await notes.click();
  await expect(p.locator('.rail')).toHaveCount(0);
});

test('a note is written beside its passage where the rail shows: N in the menu, Save or Cancel', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  await p.keyboard.press(';');
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.ui.cols)).toBe(1);
  await laidOut(p);
  const k = await cur(p);
  const pick = async (i: number, from = 0, to = 0.5) => {
    const box = (await p.locator(`.col[data-col="${k}"] .ln[data-b]`).nth(i).boundingBox())!;
    await p.mouse.move(box.x + 4 + box.width * from, box.y + box.height / 2);
    await p.mouse.down();
    await p.mouse.move(box.x + box.width * to, box.y + box.height / 2, { steps: 6 });
    await p.mouse.up();
    await expect(p.locator('.chip-pop')).toBeVisible();
    await p.keyboard.press('n');
  };
  await pick(3);
  // no dialog: a card in the rail, its field ready
  await expect(p.locator('.dialog')).toHaveCount(0);
  const field = p.locator('.sn.open textarea');
  await expect(field).toBeFocused();
  await field.pressSequentially('Written in place.');
  await p.locator('.sn.open').getByRole('button', { name: 'Save' }).click();
  await expect(p.locator('.sn.open')).toHaveCount(0);
  await expect(p.locator('.sn')).toContainText('Written in place.');
  await expect(p.locator(`.col[data-col="${k}"] .nd`)).toHaveCount(1);
  // Escape leaves the highlight without a note, and no card for it
  await pick(9);
  await expect(p.locator('.sn.open textarea')).toBeFocused();
  await p.keyboard.press('Escape');
  await expect(p.locator('.sn.open')).toHaveCount(0);
  await expect(p.locator('.sn')).toHaveCount(1);
  expect(await p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.map((a: any) => a.note).sort())).toEqual(
    ['', 'Written in place.'],
  );
  // another on the same line as a note: the card being written is level with its line,
  // the other makes room above it
  await pick(3, 0.6, 0.95);
  await expect(p.locator('.sn.open textarea')).toBeFocused();
  const [open, other, line] = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      id = (window as any).__typeset.ui.composing as string;
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const m = box(`mark[data-a="${CSS.escape(id)}"]`);
    return [box('.sn.open'), box('.sn:not(.open)'), m.top + m.height / 2 - r.M.lh / 2];
  });
  expect(Math.abs(open.top - line)).toBeLessThan(2);
  expect(other.bottom).toBeLessThanOrEqual(open.top);
  await p.keyboard.press('Escape');
});

test('notes find their words again when the text has moved; notes whose words are gone are kept out of sight', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  await p.keyboard.press('ArrowRight');
  await settled(p);
  await p.keyboard.press('v');
  await p.keyboard.press('h');
  await p.keyboard.press('Escape');
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.length)).toBe(1);
  const before = await p.evaluate(() => {
    const a = (window as any).__typeset.reader.ownNotes.list[0].ranges[0];
    return { key: a.key, s: a.s, e: a.e, id: (window as any).__typeset.reader.book.id };
  });
  // as a later draft would have it: the note's key is another paragraph's, its offsets
  // are off; and a second note whose words are nowhere in this book
  await p.evaluate(b => {
    const r = (window as any).__typeset.reader,
      blocks = r.book.sections.flatMap((s: any) => s.blocks);
    const other = blocks.find((x: any) => x.key !== b.key && x.t.length > 200).key;
    // (kept as a highlight was before one could run over paragraphs, its one range at its
    // top: as a device, a backup or a draft carried on may still have it)
    const list = r.ownNotes.list.map(({ ranges: [x], ...a }: any) => ({
      ...a,
      ...x,
      key: other,
      s: x.s + 7,
      e: x.e + 7,
    }));
    list.push({
      ...list[0],
      id: 'gone',
      quote: 'words that were never in this book at all',
      prefix: 'nothing ',
      suffix: ' nowhere',
      s: 0,
      e: 10,
      note: 'lost',
    });
    r.close();
    (window as any).__typeset.kv.set('ann.' + b.id, list);
  }, before);
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.strip && r.strip.layouts.size === r.book.sections.length;
  });
  const after = await p.evaluate(() =>
    (window as any).__typeset.reader.ownNotes.list.map((a: any) => ({
      id: a.id,
      key: a.ranges[0].key,
      s: a.ranges[0].s,
      e: a.ranges[0].e,
      lost: !!a.lost,
    })),
  );
  expect(after.find((a: any) => a.id !== 'gone')).toMatchObject({
    key: before.key,
    s: before.s,
    e: before.e,
    lost: false,
  });
  expect(after.find((a: any) => a.id === 'gone')).toMatchObject({ lost: true });
  // the lost one is neither in the notebook nor drawn
  const nb = await p.evaluate(() => (window as any).__typeset.reader.marking.notebook().map((e: any) => e.id));
  expect(nb).not.toContain('gone');
  await expect(p.locator('mark.hl[data-a="gone"]')).toHaveCount(0);
});
