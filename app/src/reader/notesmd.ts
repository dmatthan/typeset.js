/** Exports highlights as Markdown: the book's title and author, then the highlights by chapter,
 *  each as a blockquote followed by its note. */
import type { BookData } from '../core/types';
import { passageOf, type NoteEntry } from './notebook';

/** Escapes a line that Markdown would read as a heading, a quote or a list. */
const esc = (line: string) => (/^\s*(#|>|<!--|[-+*](\s|$)|\d+[.)](\s|$)|\\)/.test(line) ? '\\' + line : line);

/** The name of a chapter as a heading: "Chapter II: The Secret of Gabriel Syme". */
const heading = (where: string) => where.replace(/\s+·\s+/g, ': ');

export function notesMarkdown({ title, author }: BookData, entries: NoteEntry[]): string {
  const out = [`# ${title}`, ''];
  if (author) out.push(esc(author), '');
  let where: string | null = null;
  for (const e of entries) {
    if (e.where !== where) {
      where = e.where;
      out.push(`## ${heading(where)}`, '');
    }
    const quoted = passageOf(e).split('\n');
    out.push(...quoted.map(l => (l ? '> ' + esc(l) : '>')), '');
    if (e.note) out.push(...e.note.split('\n').map(esc), '');
  }
  return (
    out
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd() + '\n'
  );
}
