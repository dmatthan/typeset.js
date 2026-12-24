/** Gets the book that the page names: from its URL, or as a file that the page sends. The book is
 *  read again only if it has changed since the last visit. */
import { visited } from './db';
import { embedOpts, fromPage, tellPage } from './embed';
import { kv } from './kv';
import { stale, type BookData, type Core } from './types';

interface Source {
  name: string;
  /** What error messages call it. */
  where: string;
  /** Identifies this version of the file (from its ETag, or its date and size); empty if unknown.
   *  */
  tag: string;
  bytes: () => Promise<ArrayBuffer>;
  /** Cancels the download. */
  cancel?: () => void;
}

/** What is stored about a source: the id of its book, and the tag it had. */
interface Memo {
  id: string;
  tag: string;
}

async function fetched(src: string): Promise<Source | { error: string }> {
  const { host, pathname } = new URL(src);
  let r: Response;
  try {
    r = await fetch(src, { mode: 'cors' });
  } catch {
    return {
      error: `The book at ${host} could not be loaded: the site did not answer, or it does not allow other sites to read its files (Access-Control-Allow-Origin).`,
    };
  }
  if (!r.ok) return { error: `The book could not be loaded (${host} answered ${r.status}).` };
  let name = pathname.split('/').pop() || 'book.epub';
  try {
    name = decodeURIComponent(name);
  } catch {
    // the name has a % that is not an escape, as in "100%.epub"
  }
  const [etag, modified] = [r.headers.get('etag'), r.headers.get('last-modified')];
  return {
    name,
    where: `The file at ${host}`,
    tag: etag ?? (modified ? `${modified}/${r.headers.get('content-length')}` : ''),
    bytes: () => r.arrayBuffer(),
    cancel: () => void r.body?.cancel().catch(() => {}),
  };
}

/** Asks the page for a file it has. */
const given = (name: string): Promise<Source> =>
  new Promise(res => {
    addEventListener('message', function got(e) {
      if (!fromPage(e) || e.data.type !== 'file' || !(e.data.file instanceof Blob)) return;
      removeEventListener('message', got);
      const { file } = e.data;
      res({ name, where: `“${name}”`, tag: '', bytes: () => file.arrayBuffer() });
    });
    tellPage('file');
  });

/** The id of the page's book, read and stored if it was not already. `old` is the book as it was on
 *  the last visit, if it has changed or was read again. */
export async function bookOfPage(core: Core): Promise<{ id: string; old?: BookData } | { error: string }> {
  const { src, file, chapters } = embedOpts;
  if (!src && !file) return { error: 'No book was given. Set src to the URL of an EPUB, Word or Markdown file.' };
  const memo = 'embed.' + (file ? `file:${file}` : src) + (chapters ? `#${chapters.join('-')}` : '');
  const known = kv.get<Memo | null>(memo, null);
  // The stored book is loaded into the engine while the server is asked whether it has changed.
  if (known) core.expect(known.id);
  const kept = core.kept();
  const from = file ? await given(file) : await fetched(src!);
  if ('error' in from) return from;
  const before = await kept;
  const had = before.find(e => e.id === known?.id);
  if (from.tag && known?.tag === from.tag && had && !stale(had)) {
    from.cancel?.();
    return { id: had.id };
  }
  core.expectFile();
  try {
    const bytes = new Uint8Array(await from.bytes());
    // The stored copy is opened before the import, which may replace it.
    const old = had && (await core.open(had.id).catch(() => undefined));
    const here = before.filter(e => !stale(e)).map(e => e.id);
    const { id, stored } = await core.importFile(bytes, from.name, chapters, here);
    kv.set(memo, { id, tag: from.tag } satisfies Memo);
    // A browser that cannot store the book reads it again on the next visit. That matters only
    // to a page that set `remember`.
    stored
      .then(() => visited(id, embedOpts.remember, before))
      .catch(
        e =>
          embedOpts.remember &&
          console.warn(`typeset.js: this browser remembers nothing here (${(e as Error).message}).`),
      );
    // Two files with the same name may be different books, so nothing is carried from one to the
    // other.
    return file && old?.id !== id ? { id } : { id, old };
  } catch (e) {
    return { error: `${from.where} could not be read as a book (${(e as Error).message}).` };
  }
}

/** Whether another URL or file on this site has the book. */
export const usedElsewhere = (id: string) => kv.keys('embed.').some(k => kv.get<Memo | null>(k, null)?.id === id);
