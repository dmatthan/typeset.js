/** The reader inside another site's page: `<folder>/embed.html#src=<address of a book>&…`
 *  (in the package's folder on that site), in a frame that typeset.js makes. One book,
 *  read in place: nothing added to the host page's history. The
 *  book comes from its own site, which must let other sites read it (CORS:
 *  `Access-Control-Allow-Origin`), and is imported again only when it changes. What the
 *  reader keeps (place, highlights) is in this frame's storage, which browsers keep apart
 *  for each site that embeds it, and only when the page asks (`remember`).
 *
 *  The page and the frame talk in messages `{ typeset: 1, type, … }` (PROTOCOL), each
 *  side to the other's origin only:
 *    frame → page   ready { title, chapters, contents }   progress { at: 0…1, page, pages,
 *                   section, chapter, title, cfi }   end   error { message }
 *                   select { text, section, chapter, title, cfi } (what the reader selects)
 *                   highlights { highlights } (as they change)   press { highlight, … } (one of them)
 *                   answer { id, value } or { id, error } (to an ask)
 *                   back (the reader's Back, where the page asked for one with no address)
 *                   expand (the page fills its window with the book)   close (its box again)
 *                   paper { paper } (the reader's, for the page's edges)
 *                   file (a book the page hands over: it is asked for)
 *    page → frame   goto { chapter } | goto { section } | goto { at } | goto { result }
 *                   goto { highlight } | goto { cfi }   turn { by: 1 or -1 }   ask { id, what, … } (reader/asked.ts)   theme { theme: id or typeset-theme/1 }
 *                   place { place } (where the book is now: box or window)
 *                   set { as } (how the book is set, changed: as in the address, `embedOptions`)
 *                   file { file } (the book, a Blob, where the address says one is given)
 *  The page names its origin in the address (`host`); without it the frame says nothing
 *  and takes no commands. */
import { stale, type BookData, type Core } from './types';
import { kv } from './kv';
import { visited } from './db';

/** The messages' version: raised when their meaning changes, so the two sides can tell. */
export const PROTOCOL = 1;

/** How much of the reader's own interface shows around the text: all of it, the running
 *  head alone, or nothing (the page around it does the rest). */
export type Chrome = 'full' | 'minimal' | 'none';
/** What the reader offers. An embedding page may turn any of the first six off (`off`);
 *  with less than the full interface (`ui`) all but links are off, Help and full screen
 *  too: what the page does not show, its reader does not open, by a key or any other way. */
export interface Features {
  /** the book's contents and the reader's highlights (M) */
  contents: boolean;
  /** themes and type (S, Aa) */
  settings: boolean;
  /** find in the book (/) */
  find: boolean;
  /** highlights and notes */
  highlights: boolean;
  /** following the book's links out of it */
  links: boolean;
  /** arrows at the foot, in its box on the page */
  arrows: boolean;
  /** the keys and gestures (?) */
  help: boolean;
  /** full screen (F) */
  fullscreen: boolean;
}
/** What `off` may name. */
const OFF: readonly (keyof Features)[] = ['contents', 'settings', 'find', 'highlights', 'links', 'arrows'];
const ALL: Features = {
  contents: true,
  settings: true,
  find: true,
  highlights: true,
  links: true,
  arrows: true,
  help: true,
  fullscreen: true,
};

/** What the page asked for (typeset.js writes these into the address's fragment):
 *  the book (an absolute http(s) address), only some chapters, where it opens, how it is
 *  set, a theme, the paper (a colour,
 *  the page's own as typeset.js measured it), a way back (an address, or `history`: the page
 *  goes back its own way), a way on at the end, whether to remember the reader's place in
 *  this browser, how much interface, what is turned off, and the page's own origin. */
export interface EmbedOptions {
  src: string | null;
  /** In its place, the name of a file the page has, and gives when asked (`file`). */
  file?: string;
  chapters?: [number, number];
  /** Where a book not read before opens: where its text begins, a chapter (from 1), or an
   *  EPUB CFI; otherwise at its title page. */
  start?: string | number;
  /** What the page sets the book in, in place of the reader's defaults and over any theme's
   *  design: what a reader changes is a change from these, and theirs stays. */
  size?: number;
  columns?: 1 | 2 | 3;
  appearance?: 'light' | 'dark';
  options: { margins?: number; lineSpacing?: number; justify?: boolean };
  theme?: string;
  paper?: string;
  back?: string | 'history';
  endHref?: string;
  endLabel?: string;
  remember: boolean;
  ui: Chrome;
  features: Features;
  host: string | null;
  /** Where the book is as it opens (typeset.js says so again whenever that changes). */
  place: 'box' | 'window';
}

/** What the page's author has been told: once each, however often the page says it. */
const said = new Set<string>();

export function embedOptions(hash: string): EmbedOptions {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  // a value as the page wrote it, read; one that means nothing is left out, and its author told
  // (`key`: the address's name for it, where that is shorter)
  const read = <T>(name: string, expected: string, as: (v: string) => T | undefined, key = name): T | undefined => {
    const v = q.get(key)?.trim();
    if (!v) return undefined;
    const got = as(v);
    const why = `typeset.js: ${name}="${v}" is left out: it takes ${expected}.`;
    if (got === undefined && !said.has(why)) console.warn(why);
    if (got === undefined) said.add(why);
    return got;
  };
  const number = (name: string, min: number, max: number, whole = true) =>
    read(name, `a ${whole ? 'whole ' : ''}number from ${min} to ${max}`, v =>
      v !== '' && +v >= min && +v <= max && (!whole || Number.isInteger(+v)) ? +v : undefined,
    );
  const oneOf = <T extends string>(name: string, ...all: T[]) =>
    read(name, all.map(x => `"${x}"`).join(' or '), v => all.find(x => x === v));
  const align = oneOf('align', 'justify', 'start');
  const options = {
    margins: number('margins', -10, 10),
    lineSpacing: number('line-spacing', 1, 2, false),
    justify: align && align === 'justify',
  };
  const url = (v: string | null) => {
    try {
      const u = new URL(v ?? '', location.href);
      return v && (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : null;
    } catch {
      return null;
    }
  };
  const chapters = (v: string): [number, number] | undefined => {
    const [, from, to = from] = /^([1-9]\d*)(?:-(\d+))?$/.exec(v) ?? [];
    return +to >= +from ? [+from, +to] : undefined;
  };
  const ui = oneOf<Chrome>('ui', 'full', 'minimal', 'none') ?? 'full';
  const off = (q.get('off') ?? '').split(/[\s,]+/).filter(Boolean);
  const isOff = (f: string) => OFF.some(x => x === f);
  if (!off.every(isOff)) read('off', `any of ${OFF.map(x => `"${x}"`).join(', ')}`, () => undefined);
  const shown = (f: keyof Features) => (ui === 'full' || f === 'links') && !(isOff(f) && off.includes(f));
  const host = url(q.get('host'));
  return {
    src: url(q.get('src')),
    file: q.get('file') ?? undefined,
    chapters: read('chapters', 'a chapter\'s number, from 1, or two, as "1-3"', chapters, 'ch'),
    start: read('start', '"text", a chapter\'s number, from 1, or an EPUB CFI', v =>
      v === 'text' || v.startsWith('epubcfi(') ? v : /^[1-9]\d*$/.test(v) ? +v : undefined,
    ),
    size: number('size', -6, 6),
    columns: number('columns', 1, 3) as 1 | 2 | 3 | undefined,
    appearance: oneOf('appearance', 'light', 'dark'),
    // (only what the page named: the rest is the theme's)
    options: Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)),
    theme: q.get('theme') ?? undefined,
    paper: read('paper', 'a colour that nothing shows through, or "page"', v =>
      /^#[0-9a-f]{6}$/i.test(v) ? v : undefined,
    ),
    back: q.get('back') === 'history' ? 'history' : (url(q.get('back')) ?? undefined),
    endHref: url(q.get('end')) ?? undefined,
    endLabel: q.get('endl')?.slice(0, 60) || undefined,
    remember: q.get('rem') === '1',
    ui,
    features: Object.fromEntries(Object.keys(ALL).map(f => [f, shown(f as keyof Features)])) as unknown as Features,
    host: host && new URL(host).origin,
    place: q.get('place') === 'window' ? 'window' : 'box',
  };
}

/** What the page asked for, from the address (none where there is no page: the unit tests). */
export const embedOpts = embedOptions(globalThis.location?.hash ?? '');
/** What the reader offers here: what the page allows. */
export const features = embedOpts.features;

/** Tells the page around the frame (only it: its origin, as it named it). */
export function tellPage(
  type:
    | 'ready'
    | 'progress'
    | 'answer'
    | 'select'
    | 'highlights'
    | 'press'
    | 'end'
    | 'error'
    | 'back'
    | 'expand'
    | 'close'
    | 'paper'
    | 'file',
  detail: Record<string, unknown> = {},
) {
  if (window.parent === window || !embedOpts.host) return;
  window.parent.postMessage({ typeset: PROTOCOL, type, ...detail }, embedOpts.host);
}

/** The reader's way back. In a frame: what the page asked for (an address, opened in the
 *  page's own window; or its history, which the page goes back in its own way: `back`).
 *  Opened as a page of its own: where the reader came from. Otherwise none: inline, the
 *  page around the book is the way back. */
export function wayBack(): { href: string } | { go: () => void } | null {
  if (embedOpts.back && embedOpts.back !== 'history') return { href: embedOpts.back };
  // (with no page around it to ask, its own history)
  if (embedOpts.back === 'history') return { go: () => (window.parent === window ? history.back() : tellPage('back')) };
  if (window.parent === window && history.length > 1) return { go: () => history.back() };
  return null;
}

/** What the page may ask of the reader. */
export type Command =
  | {
      type: 'goto';
      chapter?: number;
      section?: number;
      result?: number;
      highlight?: string;
      cfi?: string;
      at?: number;
    }
  | { type: 'ask'; id: number; what: string; detail: Record<string, unknown> }
  | { type: 'turn'; by: 1 | -1 }
  | { type: 'theme'; theme: unknown }
  | { type: 'set'; as: string }
  | { type: 'place'; place: 'box' | 'window' };

/** Whether a message is the page's: from the frame's own parent and its named origin only, in
 *  this version of the messages. */
const fromPage = (e: MessageEvent) =>
  e.source === window.parent &&
  e.origin === embedOpts.host &&
  !!e.data &&
  typeof e.data === 'object' &&
  e.data.typeset === PROTOCOL;

/** Listens for the page's commands. */
export function onCommand(run: (c: Command) => void) {
  if (!embedOpts.host) return;
  addEventListener('message', e => {
    if (!fromPage(e)) return;
    const d = e.data;
    const counted = (n: unknown) => Number.isInteger(n);
    if (
      d.type === 'goto' &&
      (counted(d.chapter) ||
        counted(d.section) ||
        counted(d.result) ||
        typeof d.highlight === 'string' ||
        typeof d.cfi === 'string' ||
        (typeof d.at === 'number' && d.at >= 0 && d.at <= 1))
    )
      // (an entry of the contents, a match or a highlight, whole, is a place too: its chapter is
      // null where it is in none)
      run({
        type: 'goto',
        chapter: d.chapter ?? undefined,
        section: d.section ?? undefined,
        result: d.result,
        highlight: d.highlight,
        cfi: d.cfi ?? undefined,
        at: d.at,
      });
    else if (d.type === 'ask' && counted(d.id) && typeof d.what === 'string')
      run({ type: 'ask', id: d.id, what: d.what, detail: d });
    else if (d.type === 'turn' && (d.by === 1 || d.by === -1)) run({ type: 'turn', by: d.by });
    else if (d.type === 'theme') run({ type: 'theme', theme: d.theme });
    else if (d.type === 'set' && typeof d.as === 'string') run({ type: 'set', as: d.as });
    else if (d.type === 'place' && (d.place === 'box' || d.place === 'window')) run({ type: 'place', place: d.place });
  });
}

/** Where the reader is (its CFI is the engine's to say), and the end, told to the page a moment
 *  after they change. */
let told = '',
  ended = false,
  tellT = 0;
export function embedMoved(where: { at: number }, end: boolean, cfi: () => Promise<string | null>) {
  clearTimeout(tellT);
  const tell = async () => {
    const here = { ...where, cfi: await cfi() };
    // (moved on while it was asked for: that is told in its turn)
    if (mine !== tellT) return;
    // (fine enough to tell one page of the longest book from the next)
    here.at = Math.round(here.at * 1e5) / 1e5;
    const now = JSON.stringify(here);
    if (now !== told) tellPage('progress', here);
    told = now;
    if (end && !ended) {
      ended = true;
      tellPage('end');
    }
  };
  const mine = (tellT = window.setTimeout(() => void tell(), 250));
}

/** A book on its way: what it is called and where, as its reader is told of it, the state it is
 *  in there, if that can be told without the whole of it, and its bytes. */
interface Source {
  name: string;
  where: string;
  tag: string;
  bytes: () => Promise<ArrayBuffer>;
  /** It will not be needed after all. */
  leave?: () => void;
}

/** The book at an address, or why it cannot be had. */
async function fetched(src: string): Promise<Source | { error: string }> {
  const host = new URL(src).host;
  let r: Response;
  try {
    r = await fetch(src, { mode: 'cors' });
  } catch {
    return {
      error: `The book at ${host} cannot be read from here: its site has to allow other sites to read it (Access-Control-Allow-Origin).`,
    };
  }
  if (!r.ok) return { error: `The book is not at the address given (${host} answered ${r.status}).` };
  let name = new URL(src).pathname.split('/').pop() || 'book.epub';
  try {
    name = decodeURIComponent(name);
  } catch {
    // (a % that escapes nothing: "100%.epub", as an address may have it, is the name itself)
  }
  return {
    name,
    where: `The file at ${host}`,
    tag:
      r.headers.get('etag') ??
      (r.headers.get('last-modified') ? `${r.headers.get('last-modified')}/${r.headers.get('content-length')}` : ''),
    bytes: () => r.arrayBuffer(),
    leave: () => void r.body?.cancel().catch(() => {}),
  };
}

/** A file the page has, asked of it. */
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

/** Gets the book (or finds it, unchanged since last time and read by this importer) and
 *  gives its id, and the book as its reader last had it (`old`) if it is another now, or
 *  was read again; or why it cannot. */
export async function embeddedBook(core: Core): Promise<{ id: string; old?: BookData } | { error: string }> {
  const { src, file, chapters } = embedOpts;
  if (!src && !file)
    return {
      error: 'No book is named: the address should end with #src= and the address of an EPUB, Word or Markdown file.',
    };
  const memo = 'embed.' + (file ? `file:${file}` : src) + (chapters ? `#${chapters.join('-')}` : '');
  const known = kv.get<{ id: string; tag: string } | null>(memo, null);
  // (what the browser has of it is brought out while its address is asked whether it is the same;
  // if it is not, the old one is still wanted, for what its reader left in it)
  if (known) core.expect(known.id);
  const kept = core.kept();
  const from = file ? await given(file) : await fetched(src!);
  if ('error' in from) return from;
  const before = await kept;
  const had = before.find(e => e.id === known?.id);
  // the same file as last time: no need to have it again
  if (from.tag && known?.tag === from.tag && had && !stale(had)) {
    from.leave?.();
    return { id: had.id };
  }
  core.expectFile();
  try {
    const bytes = new Uint8Array(await from.bytes());
    // (as it is kept now: read again, it takes its own place)
    const old = had && (await core.open(had.id).catch(() => undefined));
    const here = before.filter(e => !stale(e)).map(e => e.id);
    const { id, stored } = await core.importFile(bytes, from.name, chapters, here);
    kv.set(memo, { id, tag: from.tag });
    // (read already: where the browser stores nothing it is only read again the next time, which
    // matters to a page that asked for its reader to be remembered)
    stored
      .then(() => visited(id, embedOpts.remember, before))
      .catch(
        e =>
          embedOpts.remember &&
          console.warn(`typeset.js: this browser remembers nothing here (${(e as Error).message}).`),
      );
    // (an address has its book in every version; two files of one name may be two books)
    return file && old?.id !== id ? { id } : { id, old };
  } catch (e) {
    return { error: `${from.where} could not be read as a book (${(e as Error).message}).` };
  }
}
