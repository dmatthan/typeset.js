/** A column as HTML: its lines as the press set them, with their marks, links, pictures and
 *  notes' dots. */
import { embedOpts } from '../core/embed';
import { BlockKind, Style, type BlockData, type BookData, type SectionData } from '../core/types';
import type { Metrics } from './geometry';
import type { Piece } from './annotations';
import { F, FIELDS, Flag, type Item, type Strip } from './strip';
import { RICH } from './rich';

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Stretches of a block other readers marked, with their colours (feedback.ts). */
export type FbSeg = { s: number; e: number; colours: number[]; ids: string[] };

/** Underlines for a stretch other readers marked: one stripe per reader, stacked from
 *  the baseline down, drawn as backgrounds so the text's width is untouched. */
function fbOpen(f: FbSeg) {
  const bg = f.colours
    .slice(0, 3)
    .map((c, i) => `linear-gradient(var(--r${c}),var(--r${c})) 0 calc(100% - ${i * 3}px)/100% 2px no-repeat`)
    .join(',');
  return `<span class="fb" data-f="${esc(f.ids.join(' '))}" style="background:${bg}">`;
}

/** Inline HTML for text[s, e) of a block: its styled runs, links and marks
 *  (highlights, find hits). Nesting is mark ⟩ link ⟩ style; each mark is one element over
 *  its whole run on the line, so it draws as one shape. Nothing here changes the text's
 *  width: links are colour and underline only. */
function inline(b: BlockData, s: number, e: number, hls?: Piece[], fbs?: FbSeg[]): string {
  const t = b.t,
    ls = b.l;
  const hs = hls?.filter(a => a.s < e && a.e > s);
  const fs = fbs?.filter(f => f.s < e && f.e > s);
  if (!hs?.length && !fs?.length && !ls?.length && !b.r.length) return esc(t.slice(s, e));
  const pts = cutsIn(b, s, e, hs, fs);
  const open: Open = {};
  let out = '';
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i],
      z = pts[i + 1];
    out += reopen(
      open,
      hs?.find(x => x.s <= a && x.e > a),
      fs?.find(x => x.s <= a && x.e > a),
      ls?.find(x => x[0] <= a && x[1] > a),
      s,
      e,
    );
    out += styled(styleAt(b, a), esc(t.slice(a, z)));
  }
  if (open.L) out += '</a>';
  if (open.f) out += '</span>';
  if (open.h) out += '</mark>';
  return out;
}

/** Where anything starts or ends within [s, e), in order: the runs between are each one thing. */
function cutsIn(b: BlockData, s: number, e: number, hs?: Piece[], fs?: FbSeg[]): number[] {
  const cuts = new Set([s, e]);
  const cut = (x: number, y: number) => {
    for (const c of [x, y]) if (c > s && c < e) cuts.add(c);
  };
  for (let j = 0; j < b.r.length; j += 3) cut(b.r[j], b.r[j + 1]);
  b.l?.forEach(l => cut(l[0], l[1]));
  hs?.forEach(a => cut(a.s, a.e));
  fs?.forEach(f => cut(f.s, f.e));
  return [...cuts].sort((x, y) => x - y);
}

/** What is open around a run, outermost first: a mark ⟩ other readers' underline ⟩ a link. */
type Open = { h?: Piece; f?: FbSeg; L?: [number, number, string] };

/** The tags between one run and the next, for a run under mark `h`, underline `f` and link
 *  `L`: what changes is closed, and everything inside it with it, then opened again, so
 *  the nesting holds. `open` is brought up to date. */
function reopen(
  open: Open,
  h: Piece | undefined,
  f: FbSeg | undefined,
  L: [number, number, string] | undefined,
  s: number,
  e: number,
): string {
  let out = '';
  const inner = h !== open.h || f !== open.f;
  if ((inner || L !== open.L) && open.L) {
    out += '</a>';
    open.L = undefined;
  }
  if (inner && open.f) {
    out += '</span>';
    open.f = undefined;
  }
  if (h !== open.h) {
    if (open.h) out += '</mark>';
    if (h) out += markOpen(h, s, e);
    open.h = h;
  }
  if (f && f !== open.f) {
    out += fbOpen(f);
    open.f = f;
  }
  if (L !== open.L) {
    if (L) out += linkOpen(L[2]);
    open.L = L;
  }
  return out;
}

/** A highlight's mark, opened on a line that holds [s, e) of its block: whether its note
 *  ends here (`nt`, the dot), and whether it starts (`hs`) or ends (`he`) on this line. */
const markOpen = (h: Piece, s: number, e: number) =>
  `<mark class="hl h${hue(h.color)}${h.last && h.note && h.e <= e ? ' nt' : ''}${h.s >= s ? ' hs' : ''}${h.e <= e ? ' he' : ''}" data-a="${esc(h.id)}">`;
/** A mark's colour as its class has it: the four, and find's two (5, 6); anything else
 *  (a notes file's say, not to be trusted into the page's HTML) the first. */
const hue = (c: unknown) => (Number.isInteger(c) && (c as number) >= 1 && (c as number) <= 6 ? c : 1);

/** The styles a run can have, outermost first, and their elements. */
const STYLES: [number, string, string][] = [
  [Style.Italic, '<i>', '</i>'],
  [Style.Bold, '<b>', '</b>'],
  [Style.SmallCaps, '<span class="sc">', '</span>'],
  [Style.Sup, '<sup>', '</sup>'],
  [Style.Sub, '<sub>', '</sub>'],
];
function styled(st: number, html: string) {
  let o = '',
    c = '';
  for (const [bit, open, close] of STYLES)
    if (st & bit) {
      o += open;
      c = close + c;
    }
  return o + html + c;
}

function linkOpen(to: string): string {
  const k = to[0],
    v = esc(to.slice(2));
  if (k === 'n') return `<a class="nr" data-n="${v}">`;
  if (k === 'b') return `<a class="xr" data-b="${v}">`;
  return `<a class="ur" data-u="${v}">`;
}

function styleAt(b: BlockData, i: number) {
  for (let j = 0; j < b.r.length; j += 3) if (i >= b.r[j] && i < b.r[j + 1]) return b.r[j + 2];
  return 0;
}

/** HTML for a note's text (its own runs; lines become paragraphs). */
export function noteHTML(t: string, r: number[]): string {
  const b: BlockData = { k: BlockKind.P, key: '', t, r };
  let out = '',
    at = 0;
  for (const line of t.split('\n')) {
    out += `<p>${inline(b, at, at + line.length)}</p>`;
    at += line.length + 1;
  }
  return out;
}

/** Dots in the gutter beside the line where each noted highlight starts: the note itself
 *  shows beside them on demand (SideNotes). */
function noteDots(
  anns: Piece[] | undefined,
  s: number,
  e: number,
  top: number,
  M: Metrics,
  others?: { id: string; s: number; colour: number }[],
): string {
  const dots: { id: string; colour?: number }[] = [];
  for (const a of anns ?? []) if (a.first && a.note && a.s >= s && a.s < e) dots.push({ id: a.id });
  // other readers' notes: a dot in their colour
  for (const o of others ?? []) if (o.s >= s && o.s < e) dots.push({ id: o.id, colour: o.colour });
  // in the column's half of the gutter, whole (a dot is 7 across, and 1 to spare before the
  // middle, where the paper beside the spread begins: a phone's gutter is 24), so a press on
  // it is the reader's; several on a line one above another, about its middle, 10 apart
  const x = M.colW + Math.min(M.G / 2 - 4.5, 14);
  return dots
    .map((d, i) => {
      const y = top + M.lh / 2 + (i - (dots.length - 1) / 2) * 10;
      return `<span class="nd${d.colour === undefined ? '' : ' fd'}" data-a="${esc(d.id)}" style="top:${y}px;left:${x}px${d.colour === undefined ? '' : `;--dc:var(--r${d.colour})`}" aria-hidden="true"></span>`;
    })
    .join('');
}

/** Scripts written right to left. */
const RTL =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}\p{Script=Samaritan}\p{Script=Mandaic}]/u;
const rtlOf = new WeakMap<object, boolean>();
/** A paragraph written right to left (Hebrew, Arabic): told by its first letter, as
 *  HTML's dir="auto" tells it. Its lines are set from the column's right edge, the
 *  indent there too; the press's lines are the same either way. */
function rtl(b: { t: string }): boolean {
  let v = rtlOf.get(b);
  if (v === undefined) {
    const first = /\p{L}/u.exec(b.t);
    v = !!first && RTL.test(first[0]);
    rtlOf.set(b, v);
  }
  return v;
}

/** The optical size the press measures a size at (shape.rs `opsz`). */
const opsz = (px: number) => Math.min(144, Math.max(6, px));

/** Other readers' notes, for drawing (feedback.ts `Feedback`). */
export interface FbView {
  segments(key: string): FbSeg[];
  written(key: string): { r: string; n: { id: string; s: number; e: number } }[];
  marked(key: string): { r: string }[];
  colourOf(r: string): number;
}

/** The text lines of one column. */
/** What a column's lines are drawn with: the strip, the geometry, the marked paragraphs,
 *  a block's highlights and hits, the pictures' addresses, other readers' notes. */
interface Draw {
  strip: Strip;
  M: Metrics;
  markedKeys: Set<string>;
  highlightsOf?: (key: string) => Piece[] | undefined;
  imgSrc?: (i: number) => string;
  readersNotes?: FbView;
}
/** A line as the press set it (its encoded fields read out): its block, where it sits, and
 *  the stretch [s, e) of the block's text it holds. */
interface Line {
  flags: number;
  spaces: number;
  top: number;
  bi: number;
  b: BlockData;
  x: number;
  avail: number;
  nat: number;
  s: number;
  e: number;
}

export function columnHTML(
  strip: Strip,
  col: number,
  M: Metrics,
  markedKeys: Set<string>,
  highlightsOf?: (key: string) => Piece[] | undefined,
  imgSrc?: (i: number) => string,
  readersNotes?: FbView,
): string {
  const L = strip.linesAt(col);
  let html = '';
  const it = strip.itemAt(col)!;
  const sec = strip.book.sections[it.sec];
  if (it.type === 'sect' && col === it.start && sec.k === 1)
    html += headHTML(strip.book, it.sec, M, strip.layouts.get(it.sec)?.headRows ?? M.headRows);
  if (!L) return html;
  const { u, f } = L.sl,
    d: Draw = { strip, M, markedKeys, highlightsOf, imgSrc, readersNotes };
  for (let j = L.from; j < L.to; j++) {
    const o = j * FIELDS,
      bi = u[o + F.block];
    html += lineHTML(
      {
        flags: u[o + F.flags] & 0xffff,
        spaces: u[o + F.flags] >>> 16,
        top: u[o + F.row] * M.lh,
        bi,
        b: sec.blocks[bi],
        x: f[o + F.x],
        avail: f[o + F.avail],
        nat: f[o + F.natural],
        s: u[o + F.s],
        e: u[o + F.e],
      },
      d,
    );
  }
  return html;
}

/** One line, by its kind: a break between sections (its mark on the first line only), a
 *  picture's rows (drawn once, by its first: `Image`), a table's rule, an empty cell, a
 *  picture, preformatted text, or a line of text. */
function lineHTML(ln: Line, d: Draw): string {
  const { flags, top, x, avail } = ln;
  if (flags & Flag.Break) return flags & Flag.First ? `<div class="ln brk" style="top:${top}px">⁂</div>` : '';
  if (flags & Flag.ImageRow) return '';
  if (flags & Flag.Rule)
    return `<div class="trule" style="top:${top}px;left:${Math.round(x)}px;width:${Math.round(avail)}px"></div>`;
  if (flags & Flag.Cell && ln.s === ln.e) return '';
  if (flags & Flag.Image) return imageHTML(ln, d);
  if (ln.b.k === BlockKind.Pre) return preHTML(ln, d);
  return textHTML(ln, d);
}

/** A picture, centred in the rows it spans, on whole pixels so its edges stay crisp. */
function imageHTML({ spaces, top, bi, b, x, avail, nat }: Line, { strip, M, imgSrc }: Draw): string {
  const h = spaces * M.lh,
    i = b.img ?? -1,
    src = imgSrc?.(i) ?? '';
  const rich = strip.book.images[i]?.[3] === RICH;
  return (
    `<figure class="img${rich ? ' rich' : ''}" data-i="${i}" data-b="${bi}" style="top:${Math.round(top + (h - nat) / 2)}px;left:${Math.round(x)}px;width:${Math.round(avail)}px;height:${Math.round(nat)}px">` +
    `<img data-i="${i}" alt="${esc(b.t)}" decoding="async"${src ? ` src="${esc(src)}"` : ''}></figure>`
  );
}

/** Preformatted text: its spaces are its own (white-space: pre), sized by the press. */
function preHTML(
  { spaces, top, bi, b, x, avail, s, e }: Line,
  { M, markedKeys, highlightsOf, readersNotes }: Draw,
): string {
  const anns = highlightsOf?.(b.key);
  return (
    `<div class="ln pre${markedKeys.has(b.key) ? ' mk' : ''}" style="top:${top}px;left:${x.toFixed(2)}px;width:${avail.toFixed(2)}px;font-size:${spaces / 16}px" data-b="${bi}" data-s="${s}">${inline(b, s, e, anns, readersNotes?.segments(b.key))}</div>` +
    noteDots(anns, s, e, top, M)
  );
}

/** The classes a text line's flags give it. */
const LINE_CLASSES: [number, string][] = [
  [Flag.Justify, ' j'],
  [Flag.Hyph, ' hy'],
  [Flag.Right, ' r'],
  [Flag.Center, ' c'],
  [Flag.Head, ' hd'],
  [Flag.Cell, ' cell'],
];

/** A line of text: its classes (its flags'; a signature in small caps, fill.rs; a marked
 *  paragraph's), where it sits, the size a smaller table is set at, the spacing a line the
 *  press shrank needs, and around it a reader's mark beside the paragraph and the dots of
 *  its notes. */
function textHTML(
  { flags, spaces, top, bi, b, x, avail, nat, s, e }: Line,
  { M, markedKeys, highlightsOf, readersNotes }: Draw,
): string {
  let cls = 'ln';
  for (const [bit, c] of LINE_CLASSES) if (flags & bit) cls += c;
  if (b.k === BlockKind.Sign) cls += ' sc2';
  if (markedKeys.has(b.key)) cls += ' mk';
  const left = rtl(b) ? ((cls += ' rtl'), M.colW - x - avail) : x;
  // an indented line knows its indent, so a mark's bar and wash start at the column's edge
  let style = `top:${top}px;left:${left.toFixed(2)}px;width:${avail.toFixed(2)}px${x > 0 ? `;--x:${x.toFixed(2)}px` : ''}`;
  // a table set smaller: its size, and optical sizes to match (as the press measures)
  const sized = flags & Flag.Sized ? spaces / 16 : 0;
  if (sized)
    style += `;font-size:${sized}px;--opsz:${opsz(sized)};--opsz-s:${opsz(sized * 0.7)};--opsz-sc:${opsz(sized * 0.78)}`;
  // a line the press shrank: tighten the spaces so the browser's natural width fits; the
  // browser applies word spacing to every word separator on the line, the non-breaking
  // ones inside words included: spread the tightening over all of them
  if (nat > avail && (spaces > 0 || sized)) {
    const seps = (b.t.slice(s, e).match(/[ \u00a0]/g) || []).length || (sized ? 0 : spaces);
    if (seps) style += `;--fit:${((avail - nat) / seps - 0.02).toFixed(3)}px`;
  }
  const bullet = flags & Flag.Bullet ? '<span class="bul" aria-hidden="true">•</span>' : '';
  const anns = highlightsOf?.(b.key);
  // a paragraph another reader marked: a bar in their colour beside it (its own element:
  // a line's ::after is its hyphen, its ::before one's own mark's bar)
  const fm = readersNotes?.marked(b.key)[0];
  return (
    (fm
      ? `<div class="fmb" style="top:${top}px;left:-18px;--fmc:var(--r${readersNotes!.colourOf(fm.r)})" aria-hidden="true"></div>`
      : '') +
    `<div class="${cls}" style="${style}" data-b="${bi}" data-s="${s}">${bullet}${inline(b, s, e, anns, readersNotes?.segments(b.key))}</div>` +
    noteDots(
      anns,
      s,
      e,
      top,
      M,
      readersNotes
        ? readersNotes
            .written(b.key)
            .map(w => ({ id: w.r + '|' + w.n.id, s: w.n.s, colour: readersNotes.colourOf(w.r) }))
        : undefined,
    )
  );
}

/** A chapter's head, in the `rows` the press gave it above the text: the book's own (its
 *  lines as written, at their sizes, the space the book leaves under it), or for a book
 *  without one (Word, Markdown) the house's, its label and title; either in the text's
 *  face, at the band's foot (a line more than the press counted grows up, never into the
 *  text). */
function headHTML(book: BookData, si: number, M: Metrics, rows: number): string {
  const s = book.sections[si],
    h = s.h;
  const part = s.part ? `<div class="part">${esc(s.part)}</div>` : '';
  if (h) {
    // (each line where the book sets it: the start, the middle, the end)
    const lines = h.lines
      .map(l => `<div class="hline a${l.a}" style="--z:${l.z}">${inline(l.b, 0, l.b.t.length)}</div>`)
      .join('');
    return `<header class="chead own" style="height:${rows * M.lh}px;padding-bottom:calc(var(--fs) * ${h.below})">${part}${lines}</header>`;
  }
  const label = s.label || (s.title ? '' : `Chapter ${s.num}`);
  return `<header class="chead" style="height:${rows * M.lh}px">
    ${part}
    ${label ? `<div class="label">${esc(label)}</div>` : ''}
    ${s.title ? `<h2 class="title">${esc(s.title)}</h2>` : ''}
  </header>`;
}

export function chapName(book: BookData, si: number) {
  const s = book.sections[si];
  if (!s) return '';
  return s.label || s.title || `Chapter ${s.num}`;
}

export function chapTitle(book: BookData, si: number) {
  const s = book.sections[si];
  return s ? chapterTitle(s) : '';
}

/** A chapter's name in full, from its parts: the one way the app names a chapter (the
 *  library's search returns the parts, for a book not open, to be named here). */
export function chapterTitle(s: Pick<SectionData, 'label' | 'title' | 'num'>) {
  if (s.label && s.title) return `${s.label} · ${s.title}`;
  return s.label || s.title || `Chapter ${s.num}`;
}

/** Whole columns that are not running text. */
export function leafHTML(strip: Strip, it: Item): string {
  const b = strip.book;
  switch (it.type) {
    case 'title':
      return `<section class="leaf title-leaf">
        <div class="tl">
          ${b.author ? `<p class="tl-author">${esc(b.author)}</p>` : ''}
          <h1 class="tl-title">${esc(b.title)}</h1>
          ${b.subtitle ? `<p class="tl-sub">${esc(b.subtitle)}</p>` : ''}
        </div>
      </section>`;
    case 'colophon':
      // an extract on someone else's page, with a way on (typeset.js: end-href)
      if (embedOpts.endHref)
        return `<section class="leaf colophon">
        <p class="eyebrow">The end of this extract</p>
        <p class="co-title">${esc(b.title)}</p>
        <p class="co-way"><a class="btn primary" href="${esc(embedOpts.endHref)}" target="_top" rel="noopener">${esc(embedOpts.endLabel ?? 'Continue reading')}</a></p>
      </section>`;
      // the end of the book, as a scribe ended one: Finis, the work, its length
      return `<section class="leaf colophon">
        <p class="co-finis">Finis</p>
        <p class="co-title">${esc(b.title)}</p>
        <p class="co-words">${b.words.toLocaleString('en-GB')} words</p>
      </section>`;
    default:
      return '';
  }
}
