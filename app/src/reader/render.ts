/** Builds the HTML of a column: its lines, with highlights, links, pictures, chapter heads and the
 *  dots of notes. */
import { embedOpts } from '../core/embed';
import { BlockKind, Style, type BlockData, type BookData } from '../core/types';
import type { Metrics } from './geometry';
import type { Piece } from './annotations';
import { optical } from './paint';
import { F, FIELDS, Flag, type Item, type Strip } from './strip';
import { RICH } from './rich';

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The HTML of text[s, e) of a block, with its styles, links and marks (highlights and search
 *  results). A mark contains links, and a link contains styles. A mark is one element for its whole
 *  run on the line, so that it is drawn as one shape. Links must not change the width of the text,
 *  because the line is already broken. */
function inline(b: BlockData, s: number, e: number, hls?: Piece[]): string {
  const t = b.t,
    ls = b.l;
  const hs = hls?.filter(a => a.s < e && a.e > s);
  if (!hs?.length && !ls?.length && !b.r.length) return esc(t.slice(s, e));
  const pts = cutsIn(b, s, e, hs);
  const open: Open = {};
  let out = '';
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i],
      z = pts[i + 1];
    out += reopen(
      open,
      hs?.find(x => x.s <= a && x.e > a),
      ls?.find(x => x[0] <= a && x[1] > a),
      s,
      e,
    );
    out += styled(styleAt(b, a), esc(t.slice(a, z)));
  }
  if (open.L) out += '</a>';
  if (open.h) out += '</mark>';
  return out;
}

/** The offsets in [s, e) where a style, link or mark starts or ends, in order. */
function cutsIn(b: BlockData, s: number, e: number, hs?: Piece[]): number[] {
  const cuts = new Set([s, e]);
  const cut = (x: number, y: number) => {
    for (const c of [x, y]) if (c > s && c < e) cuts.add(c);
  };
  for (let j = 0; j < b.r.length; j += 3) cut(b.r[j], b.r[j + 1]);
  b.l?.forEach(l => cut(l[0], l[1]));
  hs?.forEach(a => cut(a.s, a.e));
  return [...cuts].sort((x, y) => x - y);
}

/** The mark and the link that are open, the mark outside the link. */
type Open = { h?: Piece; L?: [number, number, string] };

/** The tags between two runs, where the second has the mark `h` and the link `L`. Closes the
 *  elements that end or change, and any inside them, and opens the new ones. Updates `open`. */
function reopen(
  open: Open,
  h: Piece | undefined,
  L: [number, number, string] | undefined,
  s: number,
  e: number,
): string {
  let out = '';
  if ((h !== open.h || L !== open.L) && open.L) {
    out += '</a>';
    open.L = undefined;
  }
  if (h !== open.h) {
    if (open.h) out += '</mark>';
    if (h) out += markOpen(h, s, e);
    open.h = h;
  }
  if (L !== open.L) {
    if (L) out += linkOpen(L[2]);
    open.L = L;
  }
  return out;
}

/** The opening tag of a highlight's mark, on a line with the text [s, e) of the block. The class
 *  `hs` means that the highlight starts on this line, `he` that it ends here, and `nt` that it ends
 *  here and has a note. */
const markOpen = (h: Piece, s: number, e: number) =>
  `<mark class="hl h${hue(h.color)}${h.last && h.note && h.e <= e ? ' nt' : ''}${h.s >= s ? ' hs' : ''}${h.e <= e ? ' he' : ''}" data-a="${esc(h.id)}">`;
/** The number in a mark's class: 1 to 4 for highlights, 5 and 6 for search results. Any other value
 *  becomes 1, because stored data must not get into the HTML unchecked. */
const hue = (c: unknown) => (Number.isInteger(c) && (c as number) >= 1 && (c as number) <= 6 ? c : 1);

/** The styles of a run, outermost first, and their elements. */
const STYLES: [number, string, string][] = [
  [Style.Struck, '<s>', '</s>'],
  [Style.Italic, '<i>', '</i>'],
  [Style.Bold, '<b>', '</b>'],
  [Style.SmallCaps, '<span class="sc">', '</span>'],
  [Style.Sup, '<sup>', '</sup>'],
  [Style.Sub, '<sub>', '</sub>'],
  [Style.Code, '<code>', '</code>'],
];
function styled(st: number, html: string) {
  // Code is upright and without small capitals. The engine measures it so (shape.rs).
  if (st & Style.Code) st &= ~(Style.Italic | Style.SmallCaps);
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

/** The HTML of a note's text. Each line becomes a paragraph. */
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

/** The dots of notes, in the gutter beside the line where the highlight starts. A click on a dot
 *  opens the note. */
function noteDots(anns: Piece[] | undefined, s: number, e: number, top: number, M: Metrics): string {
  const dots = (anns ?? []).filter(a => a.first && a.note && a.s >= s && a.s < e);
  // The dot's centre. The dot is 7 px wide and stays 1 px clear of the gutter's middle, where the
  // paper that covers the other columns begins. Several dots on a line are 10 px apart, one above
  // another, centred on the line.
  const x = M.colW + Math.min(M.G / 2 - 4.5, 14);
  return dots
    .map((d, i) => {
      const y = top + M.lh / 2 + (i - (dots.length - 1) / 2) * 10;
      return `<span class="nd" data-a="${esc(d.id)}" style="top:${y}px;left:${x}px" aria-hidden="true"></span>`;
    })
    .join('');
}

/** Scripts written from right to left. */
const RTL =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}\p{Script=Samaritan}\p{Script=Mandaic}]/u;
const rtlOf = new WeakMap<object, boolean>();
/** Whether a block is written from right to left. The first letter of a paragraph decides, as with
 *  HTML's dir="auto", and most cells of a table. Its lines and its indent are placed from the
 *  column's right edge. The engine's line table is the same in both directions. */
function rtl(b: { k: number; t: string }): boolean {
  let v = rtlOf.get(b);
  if (v === undefined) {
    const parts = b.k === BlockKind.Table ? b.t.split(/[\t\n]/) : [b.t];
    const firsts = parts.flatMap(t => /\p{L}/u.exec(t) ?? []);
    v = firsts.filter(c => RTL.test(c)).length > firsts.length / 2;
    rtlOf.set(b, v);
  }
  return v;
}

/** The variables for the optical sizes of text of `px`, as CSS declarations. */
const opticalStyle = (px: number) =>
  Object.entries(optical(px))
    .map(([k, v]) => `;${k}:${v}`)
    .join('');

/** What the lines of a column are drawn with. */
interface Draw {
  strip: Strip;
  M: Metrics;
  highlightsOf?: (key: string) => Piece[] | undefined;
  imgSrc?: (i: number) => string;
}
/** A line of the engine's table, with its fields decoded. It shows [s, e) of the block's text. */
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

/** The HTML of one column of text, with the chapter's head if it is the chapter's first. */
export function columnHTML(
  strip: Strip,
  col: number,
  M: Metrics,
  highlightsOf?: (key: string) => Piece[] | undefined,
  imgSrc?: (i: number) => string,
): string {
  const L = strip.linesAt(col);
  let html = '';
  const it = strip.itemAt(col)!;
  const sec = strip.book.sections[it.sec];
  if (it.type === 'sect' && col === it.start && sec.k === 1)
    html += headHTML(strip.book, it.sec, M, strip.layouts.get(it.sec)?.headRows ?? M.headRows);
  if (!L) return html;
  const { u, f } = L.sl,
    d: Draw = { strip, M, highlightsOf, imgSrc };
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

/** The HTML of a line. A break between sections is drawn on its first row only. A picture is drawn
 *  by its first line, and its other rows are empty. */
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

/** A picture, centred in its rows. Whole pixels for its position and size keep its edges sharp. */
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

/** Preformatted text, at the size that the engine chose. CSS keeps its spaces (`white-space`). */
function preHTML({ spaces, top, bi, b, x, avail, s, e }: Line, { M, highlightsOf }: Draw): string {
  const anns = highlightsOf?.(b.key);
  return (
    `<div class="ln pre" style="top:${top}px;left:${x.toFixed(2)}px;width:${avail.toFixed(2)}px;font-size:${spaces / 16}px" data-b="${bi}" data-s="${s}">${inline(b, s, e, anns)}</div>` +
    noteDots(anns, s, e, top, M)
  );
}

/** The class for each flag of a line of text. */
const LINE_CLASSES: [number, string][] = [
  [Flag.Justify, ' j'],
  [Flag.Hyph, ' hy'],
  [Flag.Right, ' r'],
  [Flag.Center, ' c'],
  [Flag.Head, ' hd'],
];

/** A line of text and the dots of its notes. A signature is set in small capitals. */
function textHTML({ flags, spaces, top, bi, b, x, avail, s, e }: Line, { M, highlightsOf }: Draw): string {
  let cls = 'ln';
  for (const [bit, c] of LINE_CLASSES) if (flags & bit) cls += c;
  if (b.k === BlockKind.Sign) cls += ' sc2';
  const left = rtl(b) ? ((cls += ' rtl'), M.colW - x - avail) : x;
  // `--x` and `--xr` are the line's distances from the column's edges, negative where punctuation
  // hangs. With them the background of a paragraph chosen with the keyboard fills the column's
  // width. A table cell has only `--x`. A first line with a negative indent of more than 1 em has
  // none.
  const edge = (name: string, px: number) => (Math.abs(px) < 0.01 || px < -M.fs ? '' : `;${name}:${px.toFixed(2)}px`);
  const edges = edge('--x', left) + (flags & Flag.Cell ? '' : edge('--xr', M.colW - left - avail));
  let style = `top:${top}px;left:${left.toFixed(2)}px;width:${avail.toFixed(2)}px${edges}`;
  // A table set smaller has its own size, and the optical sizes that the engine measured it with.
  const sized = flags & Flag.Sized ? spaces / 16 : 0;
  if (sized) style += `;font-size:${sized}px${opticalStyle(sized)}`;
  const mark = flags & Flag.Bullet && b.m ? `<span class="bul" aria-hidden="true">${esc(b.m)}</span>` : '';
  const anns = highlightsOf?.(b.key);
  return (
    `<div class="${cls}" style="${style}" data-b="${bi}" data-s="${s}">${mark}${inline(b, s, e, anns)}</div>` +
    noteDots(anns, s, e, top, M)
  );
}

/** The head of a chapter, in the `rows` that the engine left above the text. First is the name of
 *  the part that the chapter opens. An EPUB's own head has its lines as the book sets them, with
 *  its space below. Otherwise (Word, Markdown) the head is the chapter's label and title. The head
 *  is aligned to the bottom of its rows, so that a line more than the engine counted extends
 *  upwards, not into the text. */
function headHTML(book: BookData, si: number, M: Metrics, rows: number): string {
  const s = book.sections[si],
    h = s.h;
  // `z` is the line's size in em of the text.
  const line = (tag: string, cls: string, z: number, html: string) =>
    `<${tag} class="hline ${cls}" style="--z:${z}${opticalStyle(M.fs * z)}">${html}</${tag}>`;
  const name = (cls: string, text: string) =>
    text && line('div', `name ${cls}`, 1, `<span class="sc">${esc(text)}</span>`);
  // `a` is the line's alignment: 0 start, 1 centre, 2 end.
  const lines = h
    ? h.lines.map(l => line('div', `a${l.a}`, l.z, inline(l.b, 0, l.b.t.length))).join('')
    : name('label', s.label || (s.title ? '' : `Chapter ${s.num}`)) +
      (s.title && line('h2', 'title', 1.5, esc(s.title)));
  const below = h ? `;padding-bottom:calc(var(--fs) * ${h.below})` : '';
  return `<header class="chead" style="height:${rows * M.lh}px${below}">${name('part', s.part)}${lines}</header>`;
}

export function chapName(book: BookData, si: number) {
  const s = book.sections[si];
  if (!s) return '';
  return s.label || s.title || `Chapter ${s.num}`;
}

/** A chapter's label and title. */
export function chapTitle(book: BookData, si: number) {
  const s = book.sections[si];
  return s?.label && s.title ? `${s.label} · ${s.title}` : chapName(book, si);
}

/** The HTML of a column that is not running text: the title page or the end. */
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
      // The page's author set a link for the end of the book (`end-href`).
      if (embedOpts.endHref)
        return `<section class="leaf colophon">
        <p class="eyebrow" lang="en">${embedOpts.chapters ? 'The end of this extract' : 'The end'}</p>
        <p class="co-title">${esc(b.title)}</p>
        <p class="co-way"${embedOpts.endLabel ? '' : ' lang="en"'}><a class="btn primary" href="${esc(embedOpts.endHref)}" target="_top" rel="noopener">${esc(embedOpts.endLabel ?? 'Continue reading')}</a></p>
      </section>`;
      return `<section class="leaf colophon">
        <p class="co-finis" lang="la">Finis</p>
        <p class="co-title">${esc(b.title)}</p>
        <p class="co-words" lang="en">${b.words.toLocaleString('en-GB')} words</p>
      </section>`;
    default:
      return '';
  }
}
