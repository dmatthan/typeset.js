/* Notes as W3C Web Annotations (https://www.w3.org/TR/annotation-model/), for other tools:
 * an AnnotationCollection whose items each target the book by a TextQuoteSelector (the
 * words, and the words either side), which any tool can place, and a selector of our own
 * with the block and offsets. A note over several paragraphs has a target for each (the
 * model's selectors on one target all select the same words, of which a tool takes one). */
import type { NoteAnchor } from '../core/types';
import type { FileNote, NotesFile } from './notesfile';

const BOOK = 'urn:typeset:book:';
const OURS = 'urn:typeset:block';

export function toWebAnno(f: NotesFile): object {
  const iso = (t: number) => new Date(t || f.sent).toISOString();
  return {
    '@context': 'http://www.w3.org/ns/anno.jsonld',
    type: 'AnnotationCollection',
    label: f.book.title,
    creator: { type: 'Person', name: f.from.name || undefined, id: `urn:typeset:reader:${f.from.id}` },
    generated: new Date(f.sent).toISOString(),
    total: f.notes.length,
    first: {
      type: 'AnnotationPage',
      items: f.notes.map(n => ({
        type: 'Annotation',
        id: `urn:typeset:note:${n.id}`,
        created: iso(n.created),
        modified: iso(n.updated),
        motivation: n.note ? 'commenting' : n.kind === 'mark' ? 'bookmarking' : 'highlighting',
        body: n.note ? { type: 'TextualBody', value: n.note, format: 'text/plain', purpose: 'commenting' } : undefined,
        target: n.anchors ? n.anchors.map(a => target(a, n)) : target(n, n),
      })),
    },
  };

  function target(a: NoteAnchor, n: FileNote) {
    return {
      source: BOOK + f.book.id,
      selector: [
        { type: 'TextQuoteSelector', exact: a.quote, prefix: a.prefix || undefined, suffix: a.suffix || undefined },
        { type: OURS, block: a.key, start: a.s, end: a.e, kind: n.kind, colour: n.color, position: a.pos },
      ],
    };
  }
}
