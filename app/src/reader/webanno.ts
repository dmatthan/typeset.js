/** Exports highlights as W3C Web Annotations (https://www.w3.org/TR/annotation-model/) for other
 *  software. The result is an AnnotationCollection. Each item gives its place by its text with some
 *  context, and in an EPUB also by its CFI. A highlight over several paragraphs has a target for
 *  each, because all selectors of one target must select the same text. */
import type { BookData } from '../core/types';
import type { NoteEntry } from './notebook';

const CFI = 'http://www.idpf.org/epub/linking/cfi/epub-cfi.html';

/** `cfis` are the CFIs of each entry's ranges, null for those that have none. */
export function toWebAnno(book: BookData, entries: NoteEntry[], cfis: (string | null)[][]): object {
  const iso = (t: number) => new Date(t).toISOString();
  return {
    '@context': 'http://www.w3.org/ns/anno.jsonld',
    type: 'AnnotationCollection',
    label: book.title,
    generated: iso(Date.now()),
    total: entries.length,
    first: {
      type: 'AnnotationPage',
      items: entries.map((e, i) => {
        const targets = e.ranges.map(({ quote, prefix, suffix }, j) => ({
          source: `urn:typeset:book:${book.id}`,
          selector: [
            { type: 'TextQuoteSelector', exact: quote, prefix: prefix || undefined, suffix: suffix || undefined },
            ...(cfis[i][j] ? [{ type: 'FragmentSelector', conformsTo: CFI, value: cfis[i][j] }] : []),
          ],
        }));
        return {
          type: 'Annotation',
          id: `urn:typeset:note:${e.id}`,
          created: iso(e.created),
          modified: iso(e.updated),
          motivation: e.note ? 'commenting' : 'highlighting',
          body: e.note
            ? { type: 'TextualBody', value: e.note, format: 'text/plain', purpose: 'commenting' }
            : undefined,
          target: targets.length > 1 ? targets : targets[0],
        };
      }),
    },
  };
}
