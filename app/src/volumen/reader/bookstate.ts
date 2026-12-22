/** What is kept about each book, and forgetting it when the book goes. */
import { kv } from '../../core/kv';

/** What is kept about each book, as `<prefix><book id>`: the place and how far one got,
 *  what one has seen, marked, highlighted and bookmarked, the library's copy of the notebook, where
 *  one stands (shelves), when it was opened, whether to send progress; readers' feedback
 *  and what the writer decided about it; a book that came by link, and its welcome; a
 *  book shared (its link is withdrawn before: volumen/ui/library.ts). The prefixes are kept on
 *  the device and in backups, so they keep their names, whatever the code that reads
 *  them is called (`ann.` this reader's highlights and notes, `fb.` other readers' notes,
 *  `fbst.` what the writer decided about them, `marks.` marked paragraphs). */
const KEPT = [
  'pos.',
  'far.',
  'seen.',
  'marks.',
  'bm.',
  'ann.',
  'nb.',
  'state.',
  'opened.',
  'progress.',
  'fb.',
  'fbst.',
  'joined.',
  'welcomed.',
  'share.',
];

/** Forgets what is kept about a book gone from the library (the remove dialog says so:
 *  "your place, highlights and notes for this book are removed too"). */
export function forgetBookState(id: string) {
  for (const k of KEPT) kv.del(k + id);
}
