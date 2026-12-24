/** Selections as ranges in the book: converts the browser's selection to places in the text, and
 *  gives the blocks and the text that a selection covers. */
import type { BookData } from '../core/types';
import type { Strip } from './strip';

/** A place in the text: section, block, and offset in UTF-16 units. */
export type Point = [number, number, number];

/** A selection in the book. Either end may come first. */
export interface Sel {
  a: Point;
  z: Point;
}

/** The selection's ends in reading order. */
function ordered(sel: Sel): [Point, Point] {
  const [as, ab, ao] = sel.a,
    [zs, zb, zo] = sel.z;
  return as > zs || (as === zs && (ab > zb || (ab === zb && ao > zo))) ? [sel.z, sel.a] : [sel.a, sel.z];
}

/** The blocks that a selection covers, each with the range of its text, in reading order. */
export function* spans(book: BookData, sel: Sel): Generator<{ s: number; b: number; from: number; to: number }> {
  const [[as, ab, ao], [zs, zb, zo]] = ordered(sel);
  for (let s = as; s <= zs; s++) {
    const blocks = book.sections[s].blocks;
    for (let b = s === as ? ab : 0; b <= (s === zs ? zb : blocks.length - 1); b++) {
      yield { s, b, from: s === as && b === ab ? ao : 0, to: s === zs && b === zb ? zo : blocks[b].t.length };
    }
  }
}

/** The text of a selection, for copying. */
export function selText(book: BookData, sel: Sel): string {
  const parts: string[] = [];
  for (const { s, b, from, to } of spans(book, sel))
    parts.push(book.sections[s].blocks[b].t.slice(from, to).replace(/\n/g, ' / '));
  return parts.join('\n\n').trim();
}

/** The place in the text of a DOM point inside a line, or null if it is not in one. */
export function pointAt(strip: Strip, node: Node | null, off: number): Point | null {
  const el = node?.nodeType === 3 ? node.parentElement : (node as Element | null);
  const ln = el?.closest?.('.ln[data-b]') as HTMLElement | null;
  const col = ln?.closest('.col') as HTMLElement | null;
  if (!ln || !col) return null;
  const it = strip.itemAt(+col.dataset.col!);
  if (!it || it.type !== 'sect') return null;
  let n = 0;
  const tw = document.createTreeWalker(ln, NodeFilter.SHOW_TEXT);
  for (let t = tw.nextNode(); t; t = tw.nextNode()) {
    if ((t.parentElement as Element).closest('.bul')) continue;
    if (t === node) {
      n += off;
      break;
    }
    n += (t as Text).length;
  }
  if (node?.nodeType !== 3) n = 0;
  return [it.sec, +ln.dataset.b!, +ln.dataset.s! + n];
}

/** Clears the browser's selection if it is inside `within` (the stage). */
export function unselect(within: Element | undefined) {
  const s = getSelection();
  if (s && !s.isCollapsed && s.anchorNode && within?.contains(s.anchorNode)) s.removeAllRanges();
}
