/* Notes as W3C Web Annotations (https://www.w3.org/TR/annotation-model/), for other tools:
 * an AnnotationCollection whose items each target the book by a TextQuoteSelector (the
 * words, and the words either side), which any tool can place, and a selector of our own
 * with the block and offsets, which this app places exactly. A note over several
 * paragraphs has a target for each (the model's selectors on one target all select the
 * same words, of which a tool takes one). Read back, a collection from here or from
 * another tool becomes a notes file: what it does not say (the block) is found by the
 * words (engine/src/anchor.rs). */
import { isReaction } from './annotations';
import { FORMAT, type FileNote, type NotesFile } from './feedback';
import type { NoteAnchor } from '../core/types';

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
        ...bodyOf(n),
        target: n.anchors ? n.anchors.map(a => target(a, n)) : target(n, n),
      })),
    },
  };

  /** The note, and the reaction as a tag. */
  function bodyOf(n: FileNote) {
    const body = [
      ...(n.note ? [{ type: 'TextualBody', value: n.note, format: 'text/plain', purpose: 'commenting' }] : []),
      ...(n.react ? [{ type: 'TextualBody', value: n.react, purpose: 'tagging' }] : []),
    ];
    return body.length ? { body: body.length > 1 ? body : body[0] } : {};
  }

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

/** The names files of annotations go by: JSON's, and the Readium annotation set's
 *  (https://github.com/readium/annotations), as Thorium saves it. */
export const ANNOTATIONS = /\.(json|jsonld|annotation)$/i;

/** Whether a text is a Web Annotation collection (or a single annotation, or a list). */
export function isWebAnno(text: string) {
  return /"@context"\s*:\s*"http:\/\/www\.w3\.org\/ns\/anno\.jsonld"/.test(text.slice(0, 2000));
}

/* (what another tool's JSON holds is not to be trusted: a field is taken only as what it
   should be, else left out) */
const str = (x: unknown, d = '') => (typeof x === 'string' ? x : d);
const num = (x: unknown) => (Number.isFinite(x) ? (x as number) : undefined);
const list = (x: unknown): any[] => (Array.isArray(x) ? x : x == null ? [] : [x]);
const time = (x: unknown) => Date.parse(str(x)) || 0;

/** One annotation as a note, with the book it says it is on; or null, if it has no
 *  passage (a quote) to place. Ours carry their block and offsets too; another tool's, the
 *  words alone, which find it. */
function noteOf(a: any, n: number): { note: FileNote; source: string } | null {
  // (each target with words to place, on the book the first names: a paragraph of the note)
  const targets = list(a?.target)
    .map(placeOf)
    .filter(x => !!x);
  if (!targets.length) return null;
  const source = targets[0].source,
    on = targets.filter(t => t.source === source),
    { ours } = on[0],
    anchors = on.map(t => t.at);
  // (another tool's tag is no reaction, and its note only where nothing else is)
  const bodies = list(a.body).filter(b => str(b?.value) && (!Array.isArray(a.body) || b.type === 'TextualBody'));
  const react = bodies.find(b => b.purpose === 'tagging' && isReaction(b.value));
  const body = bodies.find(b => b.purpose !== 'tagging') ?? bodies.find(b => b !== react);
  return {
    source,
    note: {
      id: String(a.id ?? '').replace(/^urn:typeset:note:/, '') || `w:${n}:${anchors[0].quote.slice(0, 24)}`,
      kind: ours.kind === 'mark' ? 'mark' : 'highlight',
      ...anchors[0],
      anchors: anchors.length > 1 && ours.kind !== 'mark' ? anchors : undefined,
      color: num(ours.colour),
      note: str(body?.value) || undefined,
      react: react?.value,
      created: time(a.created),
      updated: time(a.modified) || time(a.created),
    },
  };
}

/** One target: the book it names, its words and where they are (ours say), or null if it
 *  has no words to place. */
function placeOf(target: any): { source: string; ours: any; at: NoteAnchor } | null {
  const sels = list(target?.selector);
  const quote = sels.find(x => x?.type === 'TextQuoteSelector'),
    exact = str(quote?.exact);
  if (!exact) return null;
  const ours = sels.find(x => x?.type === OURS) ?? {};
  return {
    source: str(target?.source),
    ours,
    at: {
      key: str(ours.block),
      s: num(ours.start) ?? 0,
      e: num(ours.end) ?? exact.length,
      quote: exact,
      prefix: str(quote.prefix),
      suffix: str(quote.suffix),
      pos: num(ours.position),
    },
  };
}

/** Annotations read as a notes file; `book` names the book they go on when they do not
 *  say (another tool's). Or why they cannot be. */
export function fromWebAnno(text: string, book?: { id: string; title: string; author: string }): NotesFile | string {
  let v: any;
  try {
    v = JSON.parse(text);
  } catch {
    return 'These annotations are damaged.';
  }
  const items = itemsOf(v);
  const read = items.map(noteOf).filter(x => !!x);
  if (!read.length) return 'These annotations have no passages this app can place.';
  const source = read.find(x => x.source)?.source ?? '';
  // (a Readium set names its book by title: the library's book of that title is it)
  const about = str(v?.about?.['dc:title']);
  const id = source.startsWith(BOOK) ? source.slice(BOOK.length) : (book?.id ?? (about && 'title:' + about));
  if (!id) return 'These annotations do not say which book they are for: open the book and drop them on it.';
  return {
    format: FORMAT,
    book: { id, title: String(v?.label ?? (about || book?.title) ?? ''), author: book?.author ?? '' },
    from: creatorOf(list(v?.creator)[0] ?? items[0]?.creator),
    sent: time(v?.generated) || Date.now(),
    notes: read.map(x => x.note),
  };
}

/** The annotations, however they come: a list, one alone, or a collection (its first page) or a set. */
const itemsOf = (v: any): any[] =>
  Array.isArray(v) ? v : v?.type === 'Annotation' ? [v] : (v?.first?.items ?? v?.items ?? []);

/** Who made them, as a notes file names its sender. */
const creatorOf = (creator: any) => ({
  id: String(creator?.id ?? 'web-annotations').replace(/^urn:typeset:reader:/, ''),
  name: String(creator?.name ?? creator?.nickname ?? 'Annotations').slice(0, 60),
});
