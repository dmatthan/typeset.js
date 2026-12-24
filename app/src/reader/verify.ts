/** Makes sure that no line extends past its margin, except for hanging punctuation.
 *
 *  The engine breaks lines with a model of how the browser draws text (calibrate.ts). The model
 *  does not cover every font, renderer and browser version. So each column is measured when it is
 *  built, and a line wider than its box is made narrower: first with smaller word spaces, then with
 *  smaller letter spaces, and beyond the limits of both with a horizontal scale. All lines are
 *  measured first and changed afterwards, and a column is layout-contained, so the check needs one
 *  layout of one column.
 *
 *  A corrected line has the attribute `data-past`: by how many px it was too wide. The tests and
 *  bench/fidelity.mjs read it. */

/** The most that each word space is reduced, in em. Justified text varies its spaces by more. */
const MAX_WS_EM = 0.12;
/** The most that each letter space is reduced, in em. */
const MAX_LS_EM = 0.025;

export function fitColumn(col: HTMLElement, fs: number) {
  const lines = col.querySelectorAll<HTMLElement>('.ln:not(.brk)');
  // Measure: which lines are wider than their box, and by how much.
  const over: [HTMLElement, number][] = [];
  for (const ln of lines) {
    // `scrollWidth` is a whole number, rounded up, so a line that may be too wide is measured
    // exactly.
    if (ln.scrollWidth > ln.clientWidth) {
      const d = past(ln);
      if (d > 0) over.push([ln, d]);
    }
  }
  // Chapter heads and title pages wrap in the browser, but a single word can still be wider than
  // the column. Its type size is reduced until it fits.
  const disp = col.querySelectorAll<HTMLElement>(
    '.chead .title, .chead .label, .chead .part, .leaf .tl-title, .leaf .tl-sub, .leaf .co-finis, .leaf .co-title',
  );
  if (disp.length) {
    const box = col.getBoundingClientRect();
    const outside = (el: HTMLElement) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const t = r.getBoundingClientRect();
      return t.width > 0 && (t.left < box.left - 0.5 || t.right > box.right + 0.5);
    };
    for (const el of disp) {
      for (let i = 0; i < 16 && outside(el); i++)
        el.style.fontSize = parseFloat(getComputedStyle(el).fontSize) * 0.95 + 'px';
    }
  }
  // Change: spacing first.
  const again: HTMLElement[] = [];
  for (const [ln, d0] of over) {
    // A little more than needed, so that rounding cannot leave the line on the edge of its box.
    const d = d0 + 0.25;
    ln.dataset.past = d0.toFixed(2);
    const text = ln.textContent || '';
    const spaces = (text.match(/[ \u00a0]/g) || []).length;
    const chars = [...text].length;
    let left = d;
    if (spaces) {
      const was = parseFloat(ln.style.getPropertyValue('--fit')) || 0;
      const take = Math.min(left, spaces * MAX_WS_EM * fs);
      ln.style.setProperty('--fit', `${(was - take / spaces).toFixed(3)}px`);
      left -= take;
    }
    if (left > 0.01) {
      const take = Math.min(left, (chars - 1) * MAX_LS_EM * fs);
      if (take) ln.style.setProperty('--lfit', `${(-take / chars).toFixed(3)}px`);
      again.push(ln);
    }
  }
  // A line that needed letter spacing is measured again, and scaled by what remains. Letter spacing
  // turns off ligatures, whose separate letters can be wider, and a long string without spaces can
  // be past both limits.
  for (const ln of again) {
    const d = past(ln),
      w = widthOf(ln);
    if (d <= 0) continue;
    ln.style.transformOrigin = ln.classList.contains('rtl') ? '100% 0' : '0 0';
    ln.style.transform = `scaleX(${((w - 0.75) / (w + d)).toFixed(4)})`;
  }
}

/** The box of a line's text, including the hyphen at its end. The hyphen is a pseudo-element, which
 *  a range cannot include, so a real hyphen replaces it while the line is measured. */
function drawn(ln: HTMLElement): DOMRect {
  const r = document.createRange();
  if (!ln.classList.contains('hy')) {
    r.selectNodeContents(ln);
    return r.getBoundingClientRect();
  }
  const hyphen = document.createElement('span');
  hyphen.textContent = '-';
  ln.classList.remove('hy');
  ln.append(hyphen);
  r.selectNodeContents(ln);
  const box = r.getBoundingClientRect();
  hyphen.remove();
  ln.classList.add('hy');
  return box;
}

/** The width that the line was given. At a fractional display scale its box has another width. */
const widthOf = (ln: HTMLElement) => parseFloat(ln.style.width) || ln.offsetWidth;

/** How far a line's text extends past the end of its box, in px. Negative if it ends inside. The
 *  end is on the right, or on the left for text written from right to left. It is measured from the
 *  start of the box, so a bullet before it is not included. */
function past(ln: HTMLElement): number {
  const box = ln.getBoundingClientRect(),
    text = drawn(ln);
  return (ln.classList.contains('rtl') ? box.right - text.left : text.right - box.left) - widthOf(ln);
}

/** How far a line still extends past its box, in px. It should be 0 for every line. */
export const residual = (ln: HTMLElement): number => Math.max(0, past(ln));
