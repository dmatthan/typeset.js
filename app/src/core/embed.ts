/** The options and the messages that connect the reader to the page it is embedded in. typeset.js
 *  opens the reader in an iframe, at `<folder>/embed.html#src=<URL of a book>&…`, where `<folder>`
 *  is the package's folder on the site. The reader displays one book, and adds nothing to the host
 *  page's history.
 *
 *  A book on another site can be read only if that site allows it (CORS,
 *  `Access-Control-Allow-Origin`). A book is imported again only when it has changed. The reading
 *  position and the highlights are stored only if the page sets `remember`. They are in the
 *  iframe's storage, which browsers keep separate for each site that embeds the reader.
 *
 *  The page and the frame exchange messages `{ typeset: 1, type, … }` (`PROTOCOL`), each addressed
 *  to the other's origin only.
 *
 *  Frame to page:
 *    ready { title, chapters, contents }
 *    progress { at: 0…1, page, pages, section, chapter, title, cfi }
 *    end                      the last page was reached for the first time
 *    error { message }
 *    select { text, section, chapter, title, cfi }     the user's selection
 *    highlights { highlights }     sent when they change
 *    press { highlight, … }   a highlight was clicked
 *    answer { id, value } or { id, error }     the answer to an `ask`
 *    back                     the Back button was clicked, and the page gave no URL for it
 *    expand                   the book should fill the page's window
 *    close                    the book should return to its box
 *    paper { paper }          the paper's colour, for the edges of the page
 *    file                     a request for the file that the page named
 *
 *  Page to frame:
 *    goto { chapter }, { section }, { at }, { result }, { highlight } or { cfi }
 *    turn { by: 1 or -1 }
 *    ask { id, what, … }      a request that is answered (reader/asked.ts)
 *    theme { theme }          the id of a theme, or a theme object (customtheme.ts)
 *    place { place }          where the book is now: `box` or `window`
 *    set { as }               the changed options, written as in the URL (`embedOptions`)
 *    file { file }            the file, as a Blob
 *
 *  The page gives its origin in the URL (`host`). Without it, the frame sends no messages and
 *  accepts no commands. */

/** The version of the messages. It is raised when their meaning changes. Each side ignores messages
 *  of another version. */
export const PROTOCOL = 1;

/** How much of the reader's interface is shown: all of it, the title and the page number, or
 *  nothing. */
export type Chrome = 'full' | 'minimal' | 'none';
/** What the reader offers. The page can turn off each of the first six (`off`). If `ui` is not
 *  `full`, everything except links is off. What is off has no button, and its keyboard shortcut
 *  does nothing. */
export interface Features {
  /** the book's contents and the user's highlights (M) */
  contents: boolean;
  /** themes and type (S, Aa) */
  settings: boolean;
  /** find in the book (/) */
  find: boolean;
  /** highlights and notes */
  highlights: boolean;
  /** links that lead out of the book */
  links: boolean;
  /** page arrows under the text, when the book is in its box */
  arrows: boolean;
  /** the list of keys and gestures (?) */
  help: boolean;
  /** full screen (F) */
  fullscreen: boolean;
}
/** What `off` can turn off. */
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

/** The options that the page sets. typeset.js writes them into the fragment of the iframe's URL. */
export interface EmbedOptions {
  /** An http(s) URL. */
  src: string | null;
  /** The name of a file that the page sends when asked (`file`), in place of `src`. */
  file?: string;
  /** The first and the last chapter to import, if not the whole book. */
  chapters?: [number, number];
  /** Where a book opens that was not read before: a chapter's number from 1, an EPUB CFI, or `text`
   *  for the first chapter. Without it, the book opens at its title page. */
  start?: string | number;
  /** `size` to `options` replace the reader's defaults, and `options` also those of the theme. What
   *  the user changes takes precedence. */
  size?: number;
  columns?: 1 | 2 | 3;
  appearance?: 'light' | 'dark';
  options: { margins?: number; lineSpacing?: number; justify?: boolean };
  theme?: string;
  /** #rrggbb. typeset.js converts other colours, and `page`, to this. */
  paper?: string;
  /** The URL that the Back button opens, or `history` to send the message `back` to the page. */
  back?: string | 'history';
  endHref?: string;
  endLabel?: string;
  remember: boolean;
  ui: Chrome;
  features: Features;
  host: string | null;
  /** Where the book is when it opens. The page sends `place` when that changes. */
  place: 'box' | 'window';
}

/** The accepted values, for a message: "a, b or c". */
export const either = (all: readonly string[]) => `${all.slice(0, -1).join(', ')} or ${all.at(-1)}`;

const warned = new Set<string>();
/** Warns in the console, once, that a value given by the page has no effect. */
export function ignored(name: string, value: string, expected: string) {
  const why = `typeset.js: ignoring ${name}="${value}"; expected ${expected}.`;
  if (!warned.has(why)) console.warn(why);
  warned.add(why);
}

export function embedOptions(hash: string): EmbedOptions {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  // Reads one value; an invalid one is ignored with a warning. `key` is its name in the URL, where
  // that differs from the attribute's.
  const read = <T>(name: string, expected: string, as: (v: string) => T | undefined, key = name): T | undefined => {
    const v = q.get(key)?.trim();
    if (!v) return undefined;
    const got = as(v);
    if (got === undefined) ignored(name, v, expected);
    return got;
  };
  const number = (name: string, min: number, max: number, whole = true) =>
    read(name, `a ${whole ? 'whole ' : ''}number from ${min} to ${max}`, v =>
      v !== '' && +v >= min && +v <= max && (!whole || Number.isInteger(+v)) ? +v : undefined,
    );
  const oneOf = <T extends string>(name: string, ...all: T[]) =>
    read(name, either(all.map(x => `\"${x}\"`)), v => all.find(x => x === v));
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
  for (const f of off) if (!isOff(f)) ignored('off', f, either(OFF.map(x => `\"${x}\"`)));
  const shown = (f: keyof Features) => (ui === 'full' || f === 'links') && !(isOff(f) && off.includes(f));
  const host = url(q.get('host'));
  return {
    src: url(q.get('src')),
    file: q.get('file') ?? undefined,
    chapters: read('chapters', 'a chapter number, or a range such as "1-3"', chapters, 'ch'),
    start: read('start', '"text", a chapter number, or an EPUB CFI', v =>
      v === 'text' || v.startsWith('epubcfi(') ? v : /^[1-9]\d*$/.test(v) ? +v : undefined,
    ),
    size: number('size', -6, 6),
    columns: number('columns', 1, 3) as 1 | 2 | 3 | undefined,
    appearance: oneOf('appearance', 'light', 'dark'),
    // Options that the page did not set are left to the theme.
    options: Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)),
    theme: q.get('theme') ?? undefined,
    paper: read('paper', 'an opaque colour, or "page"', v => (/^#[0-9a-f]{6}$/i.test(v) ? v : undefined)),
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

/** The options in this page's URL. In the unit tests there is no `location`. */
export const embedOpts = embedOptions(globalThis.location?.hash ?? '');
/** What the reader offers on this page. */
export const features = embedOpts.features;

/** Sends a message to the host page, at the origin that it gave (`host`). */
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

/** What the Back button does, or null if there is none. In an iframe, it opens the URL that the
 *  page gave as `back`, or with `history` sends a `back` message. If the reader is not in an
 *  iframe, it goes back in the browser's history. */
export function wayBack(): { href: string } | { go: () => void } | null {
  if (embedOpts.back && embedOpts.back !== 'history') return { href: embedOpts.back };
  // Outside an iframe there is no page to send the message to.
  if (embedOpts.back === 'history') return { go: () => (window.parent === window ? history.back() : tellPage('back')) };
  if (window.parent === window && history.length > 1) return { go: () => history.back() };
  return null;
}

/** The commands that the page can send. */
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

/** Whether a message comes from the host page: from the frame's parent, from the origin given as
 *  `host`, and in this version of the messages. */
export const fromPage = (e: MessageEvent) =>
  e.source === window.parent &&
  e.origin === embedOpts.host &&
  !!e.data &&
  typeof e.data === 'object' &&
  e.data.typeset === PROTOCOL;

/** Calls `run` with each valid command from the page. */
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
      // An object that the page got from the reader, such as an entry of the contents or a
      // highlight, is a place too. Its chapter is null if it is in none.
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
