/** Notes as files: Markdown and W3C Web Annotations, out and back; damaged or hostile ones
 *  refused. */
import { expect, settled, test, toChapterOne } from './fixtures';
import { openSample } from './app';

test('notes exported as Markdown read cleanly and go back on the book exactly; a reader’s become feedback', async ({
  page: p,
}) => {
  await openSample(p);
  const made = await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    const bl = r.book.sections[3].blocks.filter((b: any) => b.t.length > 200);
    r.ownNotes.add([{ key: bl[0].key, s: 10, e: 120 }], 2, 'A note here');
    r.ownNotes.add([{ key: bl[2].key, s: 0, e: 200 }], 1, '');
    r.ownNotes.add([{ key: bl[4].key, s: 30, e: 90 }], 4, '# not a heading\n\n> nor a quote');
    r.marking.toggleMark(r.book.sections[4].blocks[3].key);
    const m = (window as any).__typeset.contents;
    const md = m.markdown(r.marking.notebook().map((e: any) => ({ ...e, k: r.strip.resolve(e.at) })));
    const ann = r.ownNotes.list
      .map((a: any) => ({ ...a.ranges[0], color: a.color, note: a.note }))
      .map(({ key, s, e, color, note }: any) => ({ key, s, e, color, note }))
      .sort((a: any, b: any) => a.key.localeCompare(b.key) || a.s - b.s);
    return {
      md,
      ann,
      marks: [...r.markedKeys],
      id: r.book.id,
      me: (window as any).__typeset.kv.get('me', null).id as string,
    };
  });
  // read as Markdown: chapter headings without separators, the notes as written
  expect(made.md).toContain('\n## Chapter II: The Secret of Gabriel Syme\n');
  expect(made.md).not.toMatch(/^##.*·/m);
  expect(made.md).toContain('\nA note here\n');
  expect(made.md).toContain('\n\\# not a heading\n\n\\> nor a quote\n');
  expect(made.md.match(/<!-- at \{/g)).toHaveLength(4);
  // the book with no notes: the file puts them back where they were
  await p.keyboard.press('q');
  await p.evaluate(id => {
    for (const k of ['ann.', 'marks.', 'nb.']) (window as any).__typeset.kv.del(k + id);
  }, made.id);
  await p.reload();
  await p.setInputFiles('input[type=file]', {
    name: 'Thursday — notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(made.md),
  });
  await expect(p.locator('.toast')).toHaveText('4 of your notes put back on “The Man Who Was Thursday”.');
  // (the library's copy of the book's notebook has them, before the book is opened)
  expect(await p.evaluate(id => (window as any).__typeset.kv.get('nb.' + id, null)?.items?.length, made.id)).toBe(4);
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => (window as any).__typeset.reader.reading);
  const back = await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    return {
      ann: r.ownNotes.list
        .map((a: any) => ({ ...a.ranges[0], color: a.color, note: a.note }))
        .map(({ key, s, e, color, note }: any) => ({ key, s, e, color, note }))
        .sort((a: any, b: any) => a.key.localeCompare(b.key) || a.s - b.s),
      marks: [...r.markedKeys],
    };
  });
  expect(back).toEqual({ ann: made.ann, marks: made.marks });
  // the same file from someone else: their feedback, not one's own notes
  await p.keyboard.press('q');
  await p.setInputFiles('input[type=file]', {
    name: 'Anna — notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(made.md.replace(made.me, 'someone-else').replace(/"name":"[^"]*"/, '"name":"Anna"')),
  });
  await expect(p.locator('.toast')).toContainText('Notes from Anna on “The Man Who Was Thursday”: 4 notes.');
  // a dozen readers at once (a writer's folder of their files): one import, said once
  const theirs = (i: number, sent: number) => ({
    name: `Reader ${i}.md`,
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      made.md
        .replace(made.me, `reader-${i}`)
        .replace(/"name":"[^"]*"/, `"name":"Reader ${i}"`)
        .replace(/"sent":\d+/, `"sent":${sent}`),
    ),
  });
  await p.setInputFiles('input[type=file]', [
    ...Array.from({ length: 12 }, (_, i) => theirs(i, 2e12)),
    { name: 'shopping.json', mimeType: 'application/json', buffer: Buffer.from('{"eggs":12}') },
  ]);
  await expect(p.locator('.toast')).toHaveText(
    /^Notes from 12 readers on “The Man Who Was Thursday”: 48 notes\. Open the book to see them beside the text\. 1 file was not notes \(shopping\.json\)\.$/,
  );
  // a reader's older file, after their newer: nothing changes
  await p.setInputFiles('input[type=file]', [theirs(3, 1e12)]);
  await expect(p.locator('.toast')).toHaveText('These notes are here already.');
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => (window as any).__typeset.reader.readersNotes?.size === 13);
});

test('a notes file that is damaged or hostile is refused with a reason, or shown as text, never run', async ({
  page: p,
}) => {
  await openSample(p);
  const said = (text: string) => p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), text);
  // damaged: cut short, not a notes file, from a newer version, incomplete
  expect(await said('{"format":"typeset-notes/1","book":{"id":')).toBe('This is not a notes file.');
  expect(await said('{"hello":"world"}')).toBe('This is not a notes file.');
  expect(await said('{"format":"typeset-notes/9","book":{"id":"x"}}')).toBe(
    'These notes come from a newer version of the app.',
  );
  expect(await said('{"format":"typeset-notes/1","book":{"id":"x"}}')).toBe('This notes file is incomplete.');
  // hostile: markup in a reader's name and note, notes with impossible values among good ones
  const f = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      b = r.book.sections[3].blocks.find((x: any) => x.t.length > 120);
    return {
      format: 'typeset-notes/1',
      book: { id: r.book.id, title: r.book.title, author: '' },
      from: { id: 'other', name: '<img src=x onerror="window.__pwned=1">Eve' },
      sent: 1,
      notes: [
        {
          id: 'a',
          kind: 'highlight',
          key: b.key,
          s: 0,
          e: 30,
          quote: b.t.slice(0, 30),
          prefix: '',
          suffix: b.t.slice(30, 62),
          note: '<script>window.__pwned=2</script><b onmouseover="window.__pwned=3">bold?</b>',
          created: 1,
          updated: 1,
        },
        { id: 'b', kind: 'highlight', key: b.key, s: 'zero', e: 30, quote: 'x', created: 1, updated: 1 },
        { id: 'c', kind: 'nonsense', key: b.key, s: 0, e: 3, quote: 'abc', created: 1, updated: 1 },
        null,
      ],
    };
  });
  expect(await said(JSON.stringify(f))).toMatch(/^Notes from <img src=x onerror="window.__pwned=1">Eve: 1 placed/);
  // shown: her note beside its line, as text
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    r.jump(r.strip.resolve({ key: r.book.sections[3].blocks.find((x: any) => x.t.length > 120).key, off: 0 }));
  });
  await settled(p);
  await p.locator('.col .nd.fd').first().click();
  await expect(p.locator('.dialog')).toContainText('<script>window.__pwned=2</script>');
  expect(await p.evaluate(() => (window as any).__pwned)).toBeUndefined();
  expect(await p.locator('.dialog img, .dialog script, .dialog b').count()).toBe(0);
});

test('one’s own notes edited on another device: the newer edit is kept', async ({ page: p }) => {
  await openSample(p);
  const md = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      b = r.book.sections[3].blocks.find((x: any) => x.t.length > 120);
    r.ownNotes.update(r.ownNotes.add([{ key: b.key, s: 0, e: 40 }], 1, 'First thought.').id, { react: 'slow' });
    return (window as any).__typeset.contents.markdown(
      r.marking.notebook().map((e: any) => ({ ...e, k: r.strip.resolve(e.at) })),
    );
  });
  // elsewhere, later: the note rewritten, its colour and reaction changed
  const later = md
    .replace('First thought.', 'Second thought, better.')
    .replace(/"color":1/, '"color":3')
    .replace('"react":"slow"', '"react":"typo"')
    .replace(/"updated":\d+/, `"updated":${Date.now() + 60000}`);
  expect(await p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), later)).toMatch(
    /^1 of your notes put back/,
  );
  expect(
    await p.evaluate(() => (window as any).__typeset.reader.ownNotes.list.map((a: any) => [a.note, a.color, a.react])),
  ).toEqual([['Second thought, better.', 3, 'typo']]);
  // and an older copy changes nothing
  expect(await p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), md)).toMatch(/are all here already/);
  expect(await p.evaluate(() => (window as any).__typeset.reader.ownNotes.list[0].note)).toBe(
    'Second thought, better.',
  );
});

test('notes Markdown damaged any which way gives a message, never an error', async ({ page: p }) => {
  await openSample(p);
  const out = await p.evaluate(async () => {
    const r = (window as any).__typeset.reader,
      b = r.book.sections[3].blocks.filter((x: any) => x.t.length > 120);
    r.ownNotes.add([{ key: b[0].key, s: 0, e: 40 }], 1, 'A note\n\n# with a heading-like line');
    r.ownNotes.add([{ key: b[1].key, s: 10, e: 60 }], 2, '');
    r.marking.toggleMark(b[2].key);
    const md: string = (window as any).__typeset.contents.markdown(
      r.marking.notebook().map((e: any) => ({ ...e, k: r.strip.resolve(e.at) })),
    );
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) >>> 0) % n;
    const results: string[] = [];
    for (let i = 0; i < 150; i++) {
      let lines = md.split('\n');
      const how = i % 5;
      if (how === 0) lines = lines.slice(0, rnd(lines.length));
      else if (how === 1) lines.splice(rnd(lines.length), 1 + rnd(3));
      else if (how === 2) {
        const a = rnd(lines.length),
          z = rnd(lines.length);
        [lines[a], lines[z]] = [lines[z], lines[a]];
      } else if (how === 3) {
        const k = rnd(lines.length);
        lines[k] = lines[k].slice(0, rnd(lines[k].length + 1));
      } else {
        const k = rnd(lines.length);
        lines[k] = lines[k].replace(/[{}":,]/g, () => '#@!'[rnd(3)]);
      }
      try {
        const said = await r.receiveNotes(lines.join('\n'));
        results.push(typeof said === 'string' ? 'ok' : 'not a message');
      } catch (e) {
        results.push('threw: ' + (e as Error).message);
      }
    }
    return results;
  });
  expect(out.filter(x => x !== 'ok')).toEqual([]);
});

test('notes as W3C Web Annotations: exported, read back exactly; another tool’s placed by their words', async ({
  page: p,
}) => {
  await openSample(p);
  const made = await p.evaluate(() => {
    const r = (window as any).__typeset.reader,
      b = r.book.sections[3].blocks.filter((x: any) => x.t.length > 120);
    r.ownNotes.add([{ key: b[0].key, s: 0, e: 40 }], 2, 'Worth keeping.');
    const second = r.ownNotes.add([{ key: b[1].key, s: 10, e: 70 }], 4, '');
    r.ownNotes.update(second.id, { react: 'loved' });
    return {
      ann: r.ownNotes.list.map(({ ranges: [x], color, note, react }: any) => [x.key, x.s, x.e, color, note, react]),
      quote: b[2].t.slice(20, 80),
      prefix: b[2].t.slice(0, 20),
      suffix: b[2].t.slice(80, 112),
    };
  });
  await p.keyboard.press('m');
  await expect(p.locator('.contents')).toBeVisible();
  await p.getByRole('tab', { name: 'Highlights' }).click();
  const [dl] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('button', { name: 'As annotations…' }).click(),
  ]);
  const text = await (await dl.createReadStream()).toArray().then(c => Buffer.concat(c).toString());
  const json = JSON.parse(text);
  expect(json).toMatchObject({
    '@context': 'http://www.w3.org/ns/anno.jsonld',
    type: 'AnnotationCollection',
    total: 2,
  });
  expect(json.first.items[0].target.selector[0].type).toBe('TextQuoteSelector');
  await p.keyboard.press('Escape');
  // the notes gone, then taken back from the file: every one where it was
  await p.evaluate(() => {
    const r = (window as any).__typeset.reader;
    for (const a of [...r.ownNotes.list]) r.marking.unhighlight(a.id);
  });
  expect(await p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), text)).toMatch(
    /^2 of your notes put back/,
  );
  expect(
    await p.evaluate(() =>
      (window as any).__typeset.reader.ownNotes.list.map(({ ranges: [x], color, note, react }: any) => [
        x.key,
        x.s,
        x.e,
        color,
        note,
        react,
      ]),
    ),
  ).toEqual(made.ann);
  // another tool's annotation: only the words and what is around them
  const theirs = JSON.stringify([
    {
      '@context': 'http://www.w3.org/ns/anno.jsonld',
      type: 'Annotation',
      creator: { name: 'Hypothesis user' },
      body: [
        { type: 'TextualBody', value: 'to read', purpose: 'tagging' },
        { type: 'TextualBody', value: 'Interesting.' },
      ],
      target: {
        source: 'https://example.org/book',
        selector: [{ type: 'TextQuoteSelector', exact: made.quote, prefix: made.prefix, suffix: made.suffix }],
      },
    },
  ]);
  expect(await p.evaluate(t => (window as any).__typeset.reader.receiveNotes(t), theirs)).toMatch(
    /^Notes from Hypothesis user: 1 placed/,
  );
  // (its note is what was written, not its tag)
  expect(
    await p.evaluate(() => {
      const r = (window as any).__typeset.reader;
      return Object.values<any>(r.readersNotes.readers).flatMap(x => x.notes.map((n: any) => n.note));
    }),
  ).toEqual(['Interesting.']);
});

test('notes from Thorium (a Readium annotation set) go on the book they name, open or not', async ({ page: p }) => {
  await openSample(p);
  const text = await p.evaluate(() => {
    const b = (window as any).__typeset.reader.book.sections[3].blocks.filter((x: any) => x.t.length > 200);
    return [b[0].t, b[1].t] as string[];
  });
  // (whole words, from the 30th character or so)
  const at = text.map(t => [t.indexOf(' ', 30) + 1, t.indexOf(' ', 90)] as const);
  // (as the specification has it: the words with the file's own line breaks, no title in the
  // items, a highlight's body with a colour and no text)
  const quote = (t: string, s: number, e: number) => ({
    type: 'TextQuoteSelector',
    prefix: t.slice(Math.max(0, s - 20), s).replace(/ /g, '\n    '),
    exact: t.slice(s, e).replace(/ /g, ' \n\t  '),
    suffix: t.slice(e, e + 20).replace(/ /g, '\n    '),
  });
  const set = (title: string, reader: string) => ({
    name: 'My notes.annotation',
    mimeType: 'application/rd-annotations+json',
    buffer: Buffer.from(
      JSON.stringify({
        '@context': 'http://www.w3.org/ns/anno.jsonld',
        id: 'urn:uuid:1',
        type: 'AnnotationSet',
        generator: { id: 'https://github.com/edrlab/thorium-reader', type: 'Software', name: 'Thorium Reader 3.5' },
        generated: '2026-09-01T10:00:00Z',
        about: { 'dc:title': title, 'dc:creator': ['G. K. Chesterton'], 'dc:format': 'application/epub+zip' },
        items: [
          [text[0], 'Worth a look.'],
          [text[1], ''],
        ].map(([t, value], i) => ({
          '@context': 'http://www.w3.org/ns/anno.jsonld',
          id: `urn:uuid:2-${i}`,
          type: 'Annotation',
          created: '2026-08-14T15:13:28Z',
          creator: { id: 'urn:uuid:' + reader, type: 'Person', name: reader },
          body: { type: 'TextualBody', value, format: 'text/plain', color: 'blue', highlight: 'solid' },
          target: {
            source: `OEBPS/ch${i}.xhtml`,
            selector: [quote(t, ...at[i]), { type: 'ProgressionSelector', value: 0.1 }],
            meta: { headings: [{ level: 1, txt: 'I' }] },
          },
        })),
      }),
    ),
  });
  const placed = () =>
    p.evaluate(() =>
      Object.values<any>((window as any).__typeset.reader.readersNotes.readers).map(r => [
        r.name,
        ...r.notes.map((n: any) => (n.lost ? 'lost' : [n.s, n.e, n.note ?? ''])),
      ]),
    );
  const title = await p.evaluate(() => (window as any).__typeset.reader.book.title);
  // dropped on the open book
  const drop = async (f: ReturnType<typeof set>) => {
    const dt = await p.evaluateHandle(
      ([name, body]) => {
        const d = new DataTransfer();
        d.items.add(new File([body], name));
        return d;
      },
      [f.name, f.buffer.toString()],
    );
    await p.locator('.view, .col').first().dispatchEvent('drop', { dataTransfer: dt });
  };
  await drop(set(title, 'Ann'));
  await expect(p.locator('.toast')).toContainText('Notes from Ann: 2 placed.');
  expect(await placed()).toEqual([['Ann', [...at[0], 'Worth a look.'], [...at[1], '']]]);
  // picked in the library: on the book of that title
  await p.keyboard.press('q');
  await p.setInputFiles('input[type=file]', set(title, 'Ben'));
  await expect(p.locator('.toast')).toContainText(`Notes from Ben on “${title}”: 2 notes.`);
  await p.setInputFiles('input[type=file]', set('Another Book', 'Cal'));
  await expect(p.locator('.toast')).toContainText('for “Another Book”, which is not in your library');
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => (window as any).__typeset.reader.reading);
  expect((await placed())[1]).toEqual(['Ben', [...at[0], 'Worth a look.'], [...at[1], '']]);
});

test("bookmarks go with one's notes, and come back with them; another reader's are never shown", async ({
  page: p,
}) => {
  await openSample(p);
  await toChapterOne(p);
  await p.keyboard.press('b');
  const ribbon = p.locator('.ribbon');
  await expect(ribbon).toHaveCount(1);
  const file = await p.evaluate(() => JSON.stringify((window as any).__typeset.reader.myNotes()));
  expect(JSON.parse(file).notes.filter((n: any) => n.kind === 'bookmark')).toHaveLength(1);
  await p.keyboard.press('b');
  await expect(ribbon).toHaveCount(0);
  await p.evaluate(t => (window as any).__typeset.reader.receiveNotes([t]), file);
  await expect(ribbon).toHaveCount(1);
  const theirs = JSON.parse(file);
  theirs.from = { id: 'someone-else', name: 'Ada' };
  await p.evaluate(t => (window as any).__typeset.reader.receiveNotes([t]), JSON.stringify(theirs));
  expect(await p.evaluate(() => (window as any).__typeset.reader.readersNotes.gathered().length)).toBe(0);
});
