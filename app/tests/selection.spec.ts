/** Selecting and highlighting, and the menu above a selection. */
import { cur, expect, laidOut, openSample, settled, test, toChapterOne } from './fixtures';

test('a highlight over lines set close (the tightest spacing) is a band to each line, none over the next: never a darker stripe where two overlap', async ({
  page: p,
}) => {
  await openSample(p);
  await p.evaluate(() => {
    const v = (window as any).__typeset;
    v.setOption(v.themeById('book'), 'lineSpacing', 1);
    v.reader.settingsChanged('layout');
  });
  await p.waitForFunction(() => {
    const M = (window as any).__typeset.reader.M;
    return M.lh === Math.round(M.fs);
  });
  await laidOut(p);
  await toChapterOne(p);
  await p.keyboard.press('v');
  await p.keyboard.press('h');
  await p.keyboard.press('Escape');
  const k = await cur(p);
  await expect(p.locator(`.col[data-col="${k}"] mark.hl`).nth(2)).toBeVisible();
  // each line's band (drawn behind it) shorter than the lines are apart, by a visible gap
  const bands = await p.evaluate(
    k =>
      [...document.querySelectorAll(`.col[data-col="${k}"] mark.hl`)].map(m =>
        parseFloat(getComputedStyle(m, '::before').height),
      ),
    k,
  );
  const lh = await p.evaluate(() => (window as any).__typeset.reader.M.lh as number);
  expect(bands.length).toBeGreaterThan(2);
  for (const h of bands) expect(h).toBeLessThanOrEqual(lh - 1.5);
});

test('a double click selects the word under it; V then H highlights a paragraph', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const k = await cur(p);
  const box = await p.locator(`.col[data-col="${k}"] .ln[data-b]`).nth(8).boundingBox();
  await p.mouse.dblclick(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await expect(p.locator('.chip-pop')).toBeVisible();
  const word = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      c = (window as any).__typeset.ui.chip;
    return r.marking.selText(c.sel);
  });
  expect(word).toMatch(/^[\p{L}’'-]+[.,;:!?”’)]*$/u); // one whole word (with its closing punctuation)
  await p.keyboard.press('Escape');
  await p.keyboard.press('v');
  await p.keyboard.press('h');
  await p.keyboard.press('Escape');
  await expect.poll(() => p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.length)).toBe(1);
  await expect(p.locator(`.col[data-col="${k}"] mark.hl`).first()).toBeVisible();
});

test('in a book sent by link, the chip offers reactions for its writer; 5 to 8 give one, again takes it off', async ({
  page: p,
}) => {
  await openSample(p);
  // without a link: no reactions
  await toChapterOne(p);
  const k = await cur(p);
  const hold = async (n: number) => {
    const box = (await p.locator(`.col[data-col="${k}"] .ln[data-b]`).nth(n).boundingBox())!;
    const y = box.y + box.height / 2;
    await p.mouse.move(box.x + 20, y);
    await p.mouse.down();
    await p.mouse.move(box.x + 200, y, { steps: 6 });
    await p.mouse.up();
    await expect(p.locator('.chip-pop')).toBeVisible();
  };
  await hold(3);
  await expect(p.locator('.chip-pop .reacts')).toHaveCount(0);
  await p.keyboard.press('Escape');
  // as if it came by link
  await p.evaluate(() => {
    const v = (window as any).__typeset;
    v.kv.set('joined.' + v.reader.book.id, { id: 'x', key: 'y' });
  });
  await hold(5);
  await expect(p.locator('.chip-pop .reacts').getByRole('button')).toHaveCount(4);
  // (said who they are for: the writer who sent the book)
  await expect(p.locator('.chip-pop .reacts')).toContainText('For the writer');
  await p.keyboard.press('6');
  await expect(p.locator('.toast')).toContainText('Confused here');
  expect(await p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.map((a: any) => a.react))).toEqual([
    'confused',
  ]);
  // its highlight's chip shows it chosen; the same key again takes it off
  await p.locator(`.col[data-col="${k}"] mark.hl`).first().click();
  await expect(p.locator('.chip-pop .reacts [aria-pressed="true"]')).toHaveText(/Confused/);
  await p.keyboard.press('6');
  expect(
    await p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.map((a: any) => a.react ?? null)),
  ).toEqual([null]);
});

test('a mouse selects as in any document: the menu above, 2 highlights it, across columns too', async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const k = await cur(p);
  // a drag along a line, at once (no hold): the browser's own selection, and the track stays
  const ln = p.locator(`.col[data-col="${k}"] .ln[data-b]`).nth(4);
  const box = (await ln.boundingBox())!;
  const y = box.y + box.height / 2;
  await p.mouse.move(box.x + 4, y);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * 0.6, y, { steps: 8 });
  await p.mouse.up();
  expect(await cur(p)).toBe(k);
  const chosen = await p.evaluate(() => getSelection()!.toString());
  expect(chosen.length).toBeGreaterThan(10);
  await expect(p.locator('.chip-pop')).toBeVisible();
  // (copying a selection is the system's; the menu does not offer it)
  expect(await p.locator('.chip-pop').getByRole('button', { name: 'Copy' }).count()).toBe(0);
  await p.keyboard.press('2');
  await expect(p.locator('.chip-pop')).toHaveCount(0);
  const ann = await p.evaluate(() =>
    (window as any).__typeset.reader.ownNotes.list.map((a: any) => ({ quote: a.ranges[0].quote, color: a.color })),
  );
  // (a highlight takes whole words: a word cut short at either end is taken whole)
  expect(ann).toHaveLength(1);
  expect(ann[0].color).toBe(2);
  expect(ann[0].quote).toContain(chosen.trim());
  expect(await p.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
  // a highlight's own menu copies it with the book's reference
  await p.locator(`.col[data-col="${k}"] mark.hl`).first().click();
  await expect(p.locator('.chip-pop').getByRole('button', { name: 'Copy' })).toBeVisible();
  await p.keyboard.press('Escape');
  // the page moving takes the menu and the selection with it
  await p.mouse.move(box.x + 4, y);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * 0.5, y, { steps: 6 });
  await p.mouse.up();
  await expect(p.locator('.chip-pop')).toBeVisible();
  await p.mouse.wheel(0, 100);
  await expect(p.locator('.chip-pop')).toHaveCount(0);
  expect(await p.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
  await settled(p);
  await p.keyboard.press('ArrowLeft');
  await settled(p);
  expect(await cur(p)).toBe(k);
  // from the foot of one column to the head of the next: the text between, in order, even
  // when the earlier column was built after the later one (arriving there backwards)
  await p.evaluate(k => (window as any).__typeset.reader.jump(k + 8), k);
  await settled(p);
  for (let i = 0; i < 8; i++) {
    await p.keyboard.press('ArrowLeft');
    await settled(p);
  }
  expect(await cur(p)).toBe(k);
  const [last, first] = [
    p.locator(`.col[data-col="${k}"] .ln[data-b]`).last(),
    p.locator(`.col[data-col="${k + 1}"] .ln[data-b]`).first(),
  ];
  const [a, z] = [(await last.boundingBox())!, (await first.boundingBox())!];
  await p.mouse.move(a.x + a.width * 0.5, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(z.x + z.width * 0.4, z.y + z.height / 2, { steps: 10 });
  await p.mouse.up();
  const across = await p.evaluate(() => getSelection()!.toString());
  const [tail, head] = await Promise.all([last.textContent(), first.textContent()]);
  const i = across.indexOf(tail!.trim().slice(-6)),
    j = across.indexOf(head!.trim().slice(0, 6));
  expect(i, across).toBeGreaterThanOrEqual(0);
  expect(j, across).toBeGreaterThan(i);
  await expect(p.locator('.chip-pop')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.locator('.chip-pop')).toHaveCount(0);
});

test('a drag selects; 2 highlights it, whole words; N adds a note; the notebook lists and filters it', async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  // a drag along a line in the focus column, from inside a word to inside another
  const k = await cur(p);
  const box = await p.locator(`.col[data-col="${k}"] .ln[data-b]`).nth(3).boundingBox();
  const y = box!.y + box!.height / 2;
  await p.mouse.move(box!.x + 20, y);
  await p.mouse.down();
  await p.mouse.move(box!.x + 260, y, { steps: 8 });
  await p.mouse.up();
  await expect(p.locator('.chip-pop')).toBeVisible();
  await p.keyboard.press('2');
  // the highlight takes the words the drag began and ended in, whole
  const quote = await p.evaluate(() => (window as any).__typeset.reader.ownNotes.list[0].ranges[0].quote as string);
  expect(quote).toMatch(/^[\p{L}“‘]/u);
  expect(quote).toMatch(/[\p{L}’”.,;:!?]$/u);
  expect(quote.length).toBeGreaterThan(8);
  await expect(p.locator(`.col[data-col="${k}"] mark.hl.h2`).first()).toBeVisible();
  // tap the highlight: its chip; N: a note
  await p.locator(`.col[data-col="${k}"] mark.hl`).first().click();
  await expect(p.locator('.chip-pop')).toBeVisible();
  await p.keyboard.press('n');
  await p.keyboard.type('Gregory is all paradox.');
  await p.keyboard.press('Control+Enter');
  await expect(p.locator(`.col[data-col="${k}"] mark.hl.nt`)).toHaveCount(1);
  // the paragraph picker highlights from the keyboard; a whole-paragraph highlight absorbs
  // the one inside it and keeps its note
  await p.keyboard.press('v');
  await p.keyboard.press('h');
  await p.keyboard.press('Escape');
  const all = await p.evaluate(() =>
    (window as any).__typeset.reader.ownNotes.list.map((a: any) => ({
      len: a.ranges[0].e - a.ranges[0].s,
      note: a.note,
    })),
  );
  expect(all.length).toBe(1);
  expect(all[0].len).toBeGreaterThan(500);
  expect(all[0].note).toBe('Gregory is all paradox.');
  // the highlights, beside the contents
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  await p.getByRole('tab', { name: 'Highlights' }).click();
  await expect(p.locator('.contents .item.ann')).toHaveCount(1);
  const filter = p.getByLabel('Filter the highlights');
  await filter.fill('no such words');
  await expect(p.locator('.contents .item.ann')).toHaveCount(0);
  await filter.fill('paradox');
  await expect(p.locator('.contents .item.ann')).toHaveCount(1);
  await expect(p.locator('.contents .item .note')).toHaveText('Gregory is all paradox.');
});

test("a selection of a space alone (a justified line's wide one) is no text: no menu for it", async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  await p.keyboard.press('ArrowRight');
  await settled(p);
  // a space between two words of a full line, dragged across from edge to edge
  const at = await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    for (const ln of document.querySelectorAll<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`)) {
      const t = [...ln.childNodes].find(n => n.nodeType === 3 && / \S/.test(n.textContent!)) as Text | undefined;
      if (!t) continue;
      const i = t.data.indexOf(' ', 2),
        range = document.createRange();
      range.setStart(t, i);
      range.setEnd(t, i + 1);
      const b = range.getBoundingClientRect();
      if (b.width > 3) return { l: b.left + 0.5, r: b.right - 0.5, y: b.top + b.height / 2 };
    }
    return null;
  });
  expect(at).not.toBeNull();
  await p.mouse.move(at!.l, at!.y);
  await p.mouse.down();
  await p.mouse.move(at!.r, at!.y, { steps: 4 });
  await p.mouse.up();
  expect(await p.evaluate(() => getSelection()!.toString())).toMatch(/^\s+$/);
  await p.waitForTimeout(400);
  await expect(p.locator('.chip-pop')).toHaveCount(0);
});

test("a highlight's menu covers none of the highlight, whichever of its lines is clicked", async ({ page: p }) => {
  await openSample(p);
  await toChapterOne(p);
  const id = await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    const lns = [...document.querySelectorAll<HTMLElement>(`.col[data-col="${r.cur}"] .ln[data-b]`)];
    const ln = lns[Math.floor(lns.length / 2)],
      sec = r.strip.itemAt(r.cur).sec,
      b = r.book.sections[sec].blocks[+ln.dataset.b!],
      s0 = +ln.dataset.s!;
    const a = r.ownNotes.add([{ key: b.key, s: s0, e: Math.min(b.t.length, s0 + 160) }], 2, '');
    r.marking.refreshSection(sec);
    return a.id ?? a;
  });
  const marks = p.locator(`.col mark[data-a="${id}"]`);
  expect(await marks.count()).toBeGreaterThanOrEqual(3);
  for (const i of [0, 1, (await marks.count()) - 1]) {
    await marks.nth(i).click();
    const pop = p.locator('.chip-pop');
    await expect(pop).toBeVisible();
    const m = (await pop.boundingBox())!;
    const over = await marks.evaluateAll(
      (els, m) =>
        els.filter(e => {
          const r = e.getBoundingClientRect();
          return r.left < m.x + m.width && r.right > m.x && r.top < m.y + m.height && r.bottom > m.y;
        }).length,
      m,
    );
    expect(over, `the menu over the highlight, clicked on its line ${i}`).toBe(0);
    await p.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
  }
});

test('copying works where the page has no clipboard access (a phone over plain http)', async ({
  page: p,
  browserName,
}) => {
  await p.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { value: false }));
  await openSample(p);
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    const b = r.book.sections[3].blocks.find((x: any) => x.t.length > 200);
    r.ownNotes.add([{ key: b.key, s: 0, e: 60 }], 1, 'Kept');
  });
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  await p.getByRole('tab', { name: 'Highlights' }).click();
  await p.getByRole('button', { name: 'Copy as Markdown' }).click();
  await expect(p.locator('.toast')).toHaveText('Copied');
  if (browserName === 'chromium') {
    await p.context().grantPermissions(['clipboard-read']);
    expect(await p.evaluate(() => navigator.clipboard.readText())).toContain('\nKept\n');
  }
});
