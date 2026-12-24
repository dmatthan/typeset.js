/** Rich blocks: what the engine cannot lay out as text (a genealogy drawn as a table, an SVG
 *  figure, a formula). The importer keeps them as XHTML (`epub/rich.rs` in ingest). Each is drawn
 *  here as an image: an SVG with the markup in a `foreignObject`. The browser lays it out as the
 *  publisher designed it, runs no scripts in it, and scales it like any image. The text is dark on
 *  a transparent background, in a common serif, because an image cannot load the reader's fonts. On
 *  dark paper CSS inverts it (reader.css). */

/** The type of an image that is a rich block. */
export const RICH = 'application/xhtml+xml';

/** The greatest width that a rich block is laid out at. The column then scales it down. */
const MAX_W = 900;
const FACE = `font: 16px/1.4 Georgia, 'Times New Roman', serif; color: #111;`;

/** The natural sizes of rich blocks in CSS px: the width of the content up to `MAX_W`, and its
 *  height at that width. The markup comes from the book, so it is laid out in a sandboxed iframe
 *  that cannot run scripts or load anything, never in this page. */
export async function measureRich(xhtmls: string[]): Promise<{ w: number; h: number }[]> {
  const frame = document.createElement('iframe');
  frame.sandbox.value = 'allow-same-origin';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = `position:absolute;left:-20000px;top:0;width:${MAX_W + 40}px;height:100px;border:0;visibility:hidden`;
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><body style="margin:0">`;
  const loaded = new Promise(r => frame.addEventListener('load', r, { once: true }));
  document.body.append(frame);
  try {
    await loaded;
    const body = frame.contentDocument!.body;
    return xhtmls.map(x => {
      body.innerHTML = `<div style="${FACE} width:max-content;max-width:${MAX_W}px;display:flow-root">${x}</div>`;
      const box = body.firstElementChild as HTMLElement;
      // An SVG without a width of its own takes the width of its box, and this box takes the width
      // of its content. So the box gets a width.
      const svg = box.querySelector(':scope > .typeset-rich > svg');
      if (svg) box.style.width = `${MAX_W}px`;
      const r = (svg ?? box).getBoundingClientRect();
      return { w: Math.max(24, Math.ceil(r.width)), h: Math.max(24, Math.ceil(r.height)) };
    });
  } finally {
    frame.remove();
  }
}

/** The blob URL of a rich block's picture. */
export function richURL(xhtml: string, w: number, h: number): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<foreignObject x="0" y="0" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" style="${FACE} width:${w}px;display:flow-root">${xhtml}</div></foreignObject></svg>`;
  return URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
}
