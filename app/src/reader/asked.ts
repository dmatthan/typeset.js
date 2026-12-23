/** What the page around the book asks of its reader and is answered (`ask` and `answer`,
 *  core/embed.ts), for an interface of its own: the reader's own finding, shown the page's
 *  way. */
import type { Reader } from './reader.svelte';
import { partOf } from './told';

/** How many matches the page is given: a common word has thousands, and no list shows them. */
const MOST = 1000;

export class Asked {
  private last: Promise<unknown> = Promise.resolve();
  constructor(private r: Reader) {}

  /** One after another, each answered with its own (the finder keeps only the last search). */
  answer(what: string, q: Record<string, unknown>): Promise<unknown> {
    const next = this.last.then(() => {
      if (what === 'find') return this.find(String(q.query ?? ''));
      throw new Error(`The reader cannot be asked for “${what}”: is typeset.js as new as it is?`);
    });
    this.last = next.catch(() => {});
    return next;
  }

  /** What is found, marked in the book: how many matches there are, and the first of them, each
   *  by its number (from 1), its words and where it is. Nothing asked for puts the marks away. */
  private async find(query: string) {
    const { finder } = this.r,
      book = this.r.book!;
    finder.query = query;
    await finder.run();
    return {
      total: finder.total,
      results: finder.hits
        .slice(0, MOST)
        .map((h, i) => ({ result: i + 1, ...partOf(book, h.sec), ...finder.around(h) })),
    };
  }
}
