/** The text of the page in view as a document for screen readers: headings, whole paragraphs and
 *  descriptions of pictures, in reading order. The columns themselves are hidden from screen
 *  readers, because their lines are separate boxes (a hyphenated word is in two of them), and some
 *  columns are not in view. The document is built each time the page comes to rest (`arrive` in
 *  reader.svelte.ts). A leaf (the title page or the end) has controls, so it is not included here,
 *  and is exposed itself while it is in view. */
import { BlockKind, type BookData } from '../core/types';
import { FIELDS, F, Flag, type Strip } from './strip';
import { esc, chapTitle } from './render';

const said = (t: string) => esc(t.replace(/\t/g, ', ').replace(/\u2028/g, ' '));

export function spokenPage(strip: Strip, cols: number[]): string {
  const book: BookData = strip.book;
  let html = '';
  // The current paragraph. One that continues in the next column is read as one.
  let open: { sec: number; bi: number; s: number; e: number } | null = null;
  const close = () => {
    if (!open) return;
    const b = book.sections[open.sec].blocks[open.bi];
    // The number of a note is read as such: "father (note 15)", not "father15".
    let t = '',
      at = open.s;
    for (const [ls, le, to] of [...(b.l ?? [])].sort((x, y) => x[0] - y[0])) {
      if (!to.startsWith('n:') || ls < at || le > open.e) continue;
      t += said(b.t.slice(at, ls)) + ` (note ${said(b.t.slice(ls, le))})`;
      at = le;
    }
    t += said(b.t.slice(at, open.e));
    if (b.k === BlockKind.H) html += `<h3>${t}</h3>`;
    else if (b.k === BlockKind.Pre) html += `<pre>${t}</pre>`;
    else if (b.k === BlockKind.Li) html += `<p>${b.m && !open.s ? `${esc(b.m)} ` : ''}${t}</p>`;
    else html += `<p>${t}</p>`;
    open = null;
  };
  for (const col of cols) {
    const it = strip.itemAt(col);
    if (!it) continue;
    // A leaf is not included, because screen readers read it directly.
    if (it.type !== 'sect') {
      close();
      continue;
    }
    const sec = book.sections[it.sec];
    if (col === it.start && sec.k === 1) {
      close();
      const head = chapTitle(book, it.sec);
      html += `<h2>${esc(sec.part ? `${sec.part}: ${head}` : head)}</h2>`;
    }
    const L = strip.linesAt(col);
    if (!L) continue;
    const { u } = L.sl;
    for (let j = L.from; j < L.to; j++) {
      const o = j * FIELDS,
        flags = u[o + F.flags] & 0xffff;
      if (flags & (Flag.ImageRow | Flag.Rule)) continue;
      const bi = u[o + F.block],
        b = sec.blocks[bi];
      if (flags & Flag.Break) {
        if (flags & Flag.First) {
          close();
          html += '<hr>';
        }
        continue;
      }
      if (flags & Flag.Image) {
        close();
        html += `<p role="img" aria-label="${esc(b.t ? `Picture: ${b.t}` : 'A picture')}"></p>`;
        continue;
      }
      const s = u[o + F.s],
        e = u[o + F.e];
      if (open && open.sec === L.sec && open.bi === bi) {
        open.s = Math.min(open.s, s);
        open.e = Math.max(open.e, e);
        continue;
      }
      close();
      open = { sec: L.sec, bi, s, e };
    }
  }
  close();
  return html;
}
