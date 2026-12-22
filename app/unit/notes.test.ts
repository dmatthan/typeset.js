/** Notes files as Markdown and as Web Annotations (reader/notesmd.ts, reader/webanno.ts):
 *  written and read back, whatever they hold, and damaged ones. */
import { expect, test } from 'vitest';
import type { FileNote, NotesFile } from '../src/reader/feedback';
import { notesMarkdown, parseNotesMarkdown } from '../src/reader/notesmd';
import { fromWebAnno, isWebAnno, toWebAnno } from '../src/reader/webanno';

const hard = [
  'Plain.',
  'Two lines.\nThe second.\n\nA paragraph after a blank line.',
  '# not a heading\n> not a quote\n- not a list\n1. nor this\n\\ nor an escape',
  '<!-- at {"id":"x"} --> and -- dashes -->',
  '“Quotes”, 時習, 🙂 and <b>tags</b>',
];
const notes: FileNote[] = hard.map((t, i) => ({
  id: 'n' + i,
  kind: 'highlight',
  key: 'k' + i,
  s: i,
  e: i + 9,
  quote: hard[(i + 1) % hard.length],
  prefix: 'before -- ',
  suffix: ' <after>',
  pos: i / 10,
  color: 1 + (i % 4),
  note: t,
  react: i === 2 ? 'loved' : undefined,
  created: 1_700_000_000_000,
  updated: 1_700_000_100_000,
}));
const file: NotesFile = {
  format: 'typeset-notes/1',
  book: { id: 'b1', title: 'A Book -- <of> Notes', author: '# Ann' },
  from: { id: 'r1', name: 'Reader' },
  sent: 1_700_000_200_000,
  notes,
};
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

test('notes written as Markdown read back as they were, whatever is in them', () => {
  const { notes: _, ...head } = file;
  const md = notesMarkdown([{ file: head, entries: notes.map(n => ({ where: 'One', shown: n.quote, file: n })) }]);
  expect(plain(parseNotesMarkdown(md))).toEqual([plain(file)]);
  // (as Windows' editors save it)
  expect(plain(parseNotesMarkdown(md.replace(/\n/g, '\r\n')))).toEqual([plain(file)]);
});

test('notes written as Web Annotations read back as they were', () => {
  const text = JSON.stringify(toWebAnno(file));
  expect(isWebAnno(text)).toBe(true);
  const back = fromWebAnno(text) as NotesFile;
  expect(plain(back.notes)).toEqual(plain(notes));
  expect([back.book.id, back.book.title, back.from]).toEqual(['b1', file.book.title, file.from]);
});

test("another tool's annotations are read whatever their fields hold, or refused with a reason", () => {
  const odd = [null, 3, 'x', [], {}, { type: 'Annotation' }, { target: 7 }, { target: { selector: 'x' } }];
  expect(fromWebAnno(JSON.stringify(odd), file.book)).toMatch(/no passages/);
  expect(fromWebAnno('{', file.book)).toMatch(/damaged/);
  const one = {
    target: { selector: { type: 'TextQuoteSelector', exact: 'words', prefix: 5 } },
    body: 'a text',
    created: {},
  };
  expect(fromWebAnno(JSON.stringify([...odd, one]))).toMatch(/which book/);
  const read = fromWebAnno(JSON.stringify([...odd, one]), file.book) as NotesFile;
  expect(read.notes).toHaveLength(1);
  expect(read.notes[0]).toMatchObject({ quote: 'words', prefix: '', created: 0 });
});
