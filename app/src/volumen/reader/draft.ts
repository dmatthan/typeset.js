/** A new draft of a book already in the library: the same title and author, and
 *  something worth carrying (readers' feedback, one's own notes, a share).
 *  Everything goes to the new draft, found again by its words (crates/engine/src/
 *  anchor.rs): one's own highlights, bookmarks, marks and place; readers' feedback, each reader's
 *  newer set winning; what the writer decided about passages; the share, so notes from
 *  readers still on the earlier draft arrive on this one. */
import type { Core, LibEntry } from '../../core/types';
import { keyIndexOf } from '../../core/book';
import { kv } from '../../core/kv';
import { carryOwn } from '../../reader/carry';
import { Feedback } from '../../reader/feedback';
import { placeOwnNotes } from './reread';
import { joinedOf, fetchSealed } from '../core/service';
import { unseal } from '../core/share';

const norm = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const worth = (id: string) =>
  Object.keys(kv.get<Record<string, unknown>>('fb.' + id, {})).length > 0 ||
  !!kv.get('share.' + id, null) ||
  kv.get<unknown[]>('ann.' + id, []).length > 0 ||
  kv.get<unknown[]>('marks.' + id, []).length > 0;

/** The earlier draft of a book just added, if there is one with something to carry. */
export function earlierDraft(added: LibEntry, library: LibEntry[]): LibEntry | null {
  const t = norm(added.title),
    a = norm(added.author);
  if (!t) return null;
  const same = library.filter(
    e =>
      e.id !== added.id &&
      !e.sample &&
      norm(e.title) === t &&
      (!a || !norm(e.author) || norm(e.author) === a) &&
      worth(e.id),
  );
  // (the most recently added of them: the draft before this one)
  return same.sort((x, y) => y.added - x.added)[0] ?? null;
}

export interface Carried {
  mine: number;
  mineLost: number;
  readers: number;
  theirs: number;
  theirsLost: number;
  shared: boolean;
}

export async function carryOver(core: Core, from: LibEntry, to: LibEntry): Promise<Carried> {
  const old = await core.open(from.id);
  const book = await core.open(to.id);
  const keyIndex = keyIndexOf(book);

  // the place, marked paragraphs, highlights and bookmarks
  await carryOwn(core, old, to.id);
  const ownNotes = await placeOwnNotes(core, book, keyIndex);

  // readers' feedback, and what the writer decided about it
  const readersOld = kv.get<Record<string, { sent: number }>>('fb.' + from.id, {});
  const readersNew = kv.get<Record<string, { sent: number }>>('fb.' + to.id, {});
  for (const [r, v] of Object.entries(readersOld)) if (!readersNew[r] || readersNew[r].sent < v.sent) readersNew[r] = v;
  kv.set('fb.' + to.id, readersNew);
  kv.set('fbst.' + to.id, {
    ...kv.get<Record<string, string>>('fbst.' + from.id, {}),
    ...kv.get<Record<string, string>>('fbst.' + to.id, {}),
  });
  const readersNotes = new Feedback(book, keyIndex);
  await readersNotes.place(core);
  const rs = readersNotes.list();

  // the share: notes still arriving on the earlier draft come to this one
  // (it still carries the earlier draft until the writer sends this one: ShareDialog)
  const share = kv.get<{ book?: string } | null>('share.' + from.id, null);
  if (share && !kv.get('share.' + to.id, null)) {
    kv.set('share.' + to.id, { ...share, book: share.book ?? from.id });
    kv.set('share.' + from.id, null);
  }
  // a reader's book from a link: the link goes with the new draft
  const joined = kv.get('joined.' + from.id, null);
  if (joined && !kv.get('joined.' + to.id, null)) {
    kv.set('joined.' + to.id, joined);
    kv.set('joined.' + from.id, null);
  }
  // and the reader's word on sending how far they read
  const far = kv.get<boolean | null>('progress.' + from.id, null);
  if (far !== null) kv.set('progress.' + to.id, far);

  core.idle?.();
  return {
    mine: ownNotes.list.filter(a => !a.lost).length,
    mineLost: ownNotes.list.filter(a => a.lost).length,
    readers: rs.length,
    theirs: rs.reduce((n, r) => n + r.count, 0),
    theirsLost: rs.reduce((n, r) => n + r.lost, 0),
    shared: !!share,
  };
}

/** A reader's book from a link, whose writer has sent a newer draft: fetched, and its
 *  reader's notes carried over. The new draft's entry; null when it is the very book they
 *  have (a book is its file's contents: the same file sent again, or joined by a link that
 *  already carried it). */
export async function takeNewDraft(
  core: Core,
  old: LibEntry,
  version: number,
): Promise<{ entry: LibEntry; carried: Carried } | null> {
  const j = joinedOf(old.id);
  if (!j) throw new Error('this book did not come by link');
  const f = await unseal(await fetchSealed(j.id), j.key);
  if (typeof f === 'string') throw new Error(f);
  const entry = await core.importFile(f.bytes, f.name);
  const carried = entry.id === old.id ? null : await carryOver(core, old, entry);
  kv.set('joined.' + entry.id, { ...j, version });
  if (!carried) return null;
  // a reader's welcome was for the earlier draft: not again
  kv.set('welcomed.' + entry.id, Date.now());
  return { entry, carried };
}
