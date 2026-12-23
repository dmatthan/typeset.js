/* Notes as Markdown: what a reader reads (the book's title, its chapters, every quote and
 * note), with where each is on the book kept in HTML comments, which Markdown does not show:
 *
 *   <!-- typeset-notes/1 {"book":{…},"from":{…},"sent":…} -->
 *   # The Man Who Was Thursday
 *
 *   G. K. Chesterton
 *
 *   ## Chapter II: The Secret of Gabriel Syme
 *
 *   > pulled up before a particularly dreary and greasy beershop
 *   <!-- at {"id":"…","kind":"highlight","key":"…","s":10,"e":120,"prefix":"…","suffix":"…","color":2,…} -->
 *
 *   A note here
 *
 * The quote is the blockquote above its comment (a marked paragraph's quote is its
 * opening words, kept in the comment: the blockquote shows the whole paragraph); the note
 * is what follows, up to the next quote or heading. Lines that Markdown would take for
 * something else (a heading, a quote, a list) are escaped with a backslash. */
import type { BookData } from '../core/types';
import type { NoteEntry } from './notebook';
import { notesFile, passageOf } from './notesfile';

/** JSON that may sit in an HTML comment (no "--", no "<"). */
const comment = (head: string, v: unknown) =>
  `<!-- ${head} ${JSON.stringify(v).replace(/--/g, '-\\u002d').replace(/</g, '\\u003c')} -->`;

/** A line Markdown would read as structure, escaped. */
const esc = (line: string) => (/^\s*(#|>|<!--|[-+*](\s|$)|\d+[.)](\s|$)|\\)/.test(line) ? '\\' + line : line);

/** A chapter's name as a heading: "Chapter II: The Secret of Gabriel Syme". */
const heading = (where: string) => where.replace(/\s+·\s+/g, ': ');

/** Entries of a book's notebook as Markdown, by chapter. */
export function notesMarkdown(of: BookData, entries: NoteEntry[]): string {
  const { format, book, from, sent } = notesFile(of, []);
  const out = [comment(format, { book, from, sent }), `# ${book.title}`, ''];
  if (book.author) out.push(esc(book.author), '');
  let where: string | null = null;
  for (const e of entries) {
    if (e.where !== where) {
      where = e.where;
      out.push(`## ${heading(where)}`, '');
    }
    const { note, quote, ...at } = e.file;
    // (a highlight: all its words, each paragraph's a blank line apart)
    const shown = e.kind === 'ann' ? passageOf(e.file) : e.quote.replace(/ \/ /g, '\n');
    out.push(...shown.split('\n').map(l => (l ? '> ' + esc(l) : '>')));
    out.push(comment('at', quote === shown ? at : { ...at, quote }), '');
    if (note) out.push(...note.split('\n').map(esc), '');
  }
  return (
    out
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd() + '\n'
  );
}
