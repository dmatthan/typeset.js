import type { Frame, Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

/** Checks the layout of a view as it is drawn at its present size:
 *  - The page itself does not scroll.
 *  - Every control within `roots` is on the screen, is not covered by another element and does not
 *    overlap another control. On a touch screen it is large enough for a finger.
 *  - Text is at least 13 px, is inside the screen and its panel, and does not overlap other text.
 *    It is cut off only by an ellipsis or a line clamp. A box lower than its font also cuts the
 *    descenders of a line (g, q) or its ascenders.
 *  - Every icon has the same stroke width (`--stroke`). Every corner radius is one of `--r-*` or
 *    concentric with its container's. Every transition lasts `--quick` or `--calm`.
 *  The book's own text (`.track`) is left out; bench/fidelity.mjs checks it. `clear` is a selector
 *  of elements that the view's text must not overlap either, such as the book's lines under a bar
 *  without a background. `p` is a page or a frame in it.
 *  Returns the problems, each with the name of the element. */
export async function layout(p: Page | Frame, roots: string[], touch: boolean, clear = ''): Promise<string[]> {
  return p.evaluate(
    // One function, because it runs in the page and cannot call others of this file.
    // eslint-disable-next-line complexity
    ({ roots, touch, clear }) => {
      const out: string[] = [];
      const W = innerWidth,
        H = innerHeight,
        de = document.documentElement;
      const name = (el: Element) => {
        const c = [...el.classList].slice(0, 2).join('.'),
          l = el.getAttribute('aria-label') || el.getAttribute('title');
        const t = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28);
        return `${el.tagName.toLowerCase()}${c ? '.' + c : ''}${l ? `[${l.slice(0, 28)}]` : ''}${t ? ` “${t}”` : ''}`;
      };
      if (de.scrollWidth > W + 1) out.push(`the page scrolls sideways (${de.scrollWidth} > ${W})`);
      if (de.scrollHeight > H + 1) out.push(`the page scrolls (${de.scrollHeight} > ${H})`);

      /** Whether an element is visible, and not hidden from a screen reader. With `drawn`,
       *  `aria-hidden` is ignored. */
      const shown = (el: Element, drawn = false) => {
        for (let e: Element | null = el; e; e = e.parentElement) {
          const s = getComputedStyle(e);
          if (
            s.display === 'none' ||
            s.visibility === 'hidden' ||
            +s.opacity < 0.05 ||
            e.hasAttribute('hidden') ||
            (e as HTMLElement).inert
          )
            return false;
          if (!drawn && e.getAttribute('aria-hidden') === 'true') return false;
        }
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      /** The part of a box that the clipping and scrolling elements around it leave visible, or
       *  null. With `own`, the element's own clipping counts too, for the text in it. */
      const inSight = (
        el: Element,
        r: { left: number; top: number; right: number; bottom: number } = el.getBoundingClientRect(),
        own = false,
      ) => {
        let [l, t, rt, b] = [r.left, r.top, r.right, r.bottom];
        for (let e = own ? el : el.parentElement; e && e !== document.body; e = e.parentElement) {
          const s = getComputedStyle(e);
          if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
          const c = e.getBoundingClientRect();
          l = Math.max(l, c.left);
          t = Math.max(t, c.top);
          rt = Math.min(rt, c.right);
          b = Math.min(b, c.bottom);
        }
        return rt - l > 0.5 && b - t > 0.5 ? { l, t, r: rt, b, w: rt - l, h: b - t } : null;
      };
      const els = roots.flatMap(s => [...document.querySelectorAll(s)]).filter(e => shown(e));
      const inside = (
        a: { l: number; t: number; r: number; b: number },
        z: { l: number; t: number; r: number; b: number },
      ) => a.l >= z.l - 1 && a.t >= z.t - 1 && a.r <= z.r + 1 && a.b <= z.b + 1;
      if (!els.length) out.push(`no visible element for ${roots.join(', ')}`);
      const within = (e: Element) => !e.closest('.track');

      // controls
      const CTL =
        'button, a[href], input:not([type=hidden]), textarea, select, [role=tab], [role=radio], [role=switch], [role=slider], [role=menuitem]';
      const ctls = [...new Set(els.flatMap(r => [...(r.matches(CTL) ? [r] : []), ...r.querySelectorAll(CTL)]))].filter(
        e => within(e) && shown(e),
      );
      const boxes: { el: Element; b: NonNullable<ReturnType<typeof inSight>> }[] = [];
      for (const el of ctls) {
        const b = inSight(el);
        if (!b) continue; // scrolled out of view in its list
        boxes.push({ el, b });
        if (b.l < -1 || b.t < -1 || b.r > W + 1 || b.b > H + 1)
          out.push(
            `off the screen: ${name(el)} (${Math.round(b.l)},${Math.round(b.t)} ${Math.round(b.w)}×${Math.round(b.h)})`,
          );
        const hit = document.elementFromPoint(
          Math.min(W - 1, Math.max(0, b.l + b.w / 2)),
          Math.min(H - 1, Math.max(0, b.t + b.h / 2)),
        );
        if (
          hit &&
          hit !== el &&
          !el.contains(hit) &&
          !hit.contains(el) &&
          !(el as HTMLInputElement).labels?.[0]?.contains(hit) &&
          !hit.closest('label')?.contains(el)
        )
          out.push(`covered: ${name(el)} under ${name(hit)}`);
        // Apple's minimum for a finger is 44 points on the smaller side. The whole control is
        // measured, even if a list shows only part of it. For a switch or a swatch inside a label,
        // the label is what a finger presses. A link in a paragraph is exempt.
        const lab = (el as HTMLInputElement).labels?.[0] ?? el.closest('label');
        const full = (lab && lab.contains(el) ? lab : el).getBoundingClientRect();
        const small = Math.min(full.width, full.height);
        if (touch && small < 43.5 && el.parentElement?.tagName !== 'P')
          out.push(`too small to touch: ${name(el)} (${Math.round(full.width)}×${Math.round(full.height)})`);
      }
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const [a, z] = [boxes[i], boxes[j]];
          // A control may lie inside another, such as a button in the corner of a card.
          if (a.el.contains(z.el) || z.el.contains(a.el) || inside(a.b, z.b) || inside(z.b, a.b)) continue;
          const w = Math.min(a.b.r, z.b.r) - Math.max(a.b.l, z.b.l),
            h = Math.min(a.b.b, z.b.b) - Math.max(a.b.t, z.b.t);
          if (w > 1 && h > 1) out.push(`controls overlap: ${name(a.el)} and ${name(z.el)}`);
        }

      // text
      const texts: { el: Element; r: DOMRect }[] = [];
      for (const root of els) {
        const panel = root.getBoundingClientRect();
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const el = n.parentElement!;
          if (
            !n.textContent!.trim() ||
            !within(el) ||
            !shown(el) ||
            el.closest('svg, .sr, .spoken, textarea, input, select')
          )
            continue;
          const s = getComputedStyle(el);
          if (parseFloat(s.fontSize) < 12.5 && !el.closest('sup'))
            out.push(`text below 13 px: ${name(el)} (${s.fontSize})`);
          const range = document.createRange();
          range.selectNodeContents(n);
          // An element that clips its text, for the ellipsis, can be lower than the letters are
          // tall.
          const tall = range.getClientRects()[0]?.height ?? 0;
          if (s.overflowY !== 'visible' && el.clientHeight && el.clientHeight < tall - 0.5)
            out.push(`letters cut off at the bottom: ${name(el)} (${el.clientHeight} of ${Math.round(tall)})`);
          // Each line is checked as far as it is visible. An ellipsis or a scrolled list hides some
          // lines.
          for (const line of [...range.getClientRects()].filter(r => r.width > 0.5)) {
            const v = inSight(el, line, true);
            if (!v) continue;
            if (v.l < -1 || v.r > W + 1 || v.t < -1 || v.b > H + 1) {
              out.push(`text off the screen: ${name(el)}`);
              break;
            }
            if (v.l < panel.left - 1 || v.r > panel.right + 1 || v.t < panel.top - 1 || v.b > panel.bottom + 1) {
              out.push(`text outside ${name(root).split(' ')[0]}: ${name(el)}`);
              break;
            }
            // Where the line height is smaller than the font's own box, as it often is in a book,
            // the boxes of two lines overlap although their letters do not. The box is therefore
            // reduced to the line height.
            const lh = parseFloat(s.lineHeight),
              t = lh < v.h ? v.t + (v.h - lh) / 2 : v.t;
            texts.push({ el, r: new DOMRect(v.l, t, v.w, Math.min(v.h, lh || v.h)) });
          }
        }
      }
      // Finds elements that hide part of their content without an ellipsis or a clamp. An element
      // that scrolls is allowed. Each is reported once, with the amount that is hidden.
      const cut = new Set<Element>();
      for (const el of new Set(texts.map(t => t.el))) {
        for (let e: Element | null = el; e && els.some(r => r.contains(e!)); e = e.parentElement) {
          const s = getComputedStyle(e),
            h = e as HTMLElement;
          const clipsX = s.overflowX === 'hidden' || s.overflowX === 'clip',
            clipsY = s.overflowY === 'hidden' || s.overflowY === 'clip';
          const meant =
            s.textOverflow === 'ellipsis' || ((s as any).webkitLineClamp && (s as any).webkitLineClamp !== 'none');
          const dx = h.scrollWidth - h.clientWidth,
            dy = h.scrollHeight - h.clientHeight;
          if (!meant && ((clipsX && dx > 1) || (clipsY && dy > 1))) {
            if (!cut.has(e))
              out.push(
                `cuts off its content: ${name(e).split(' ')[0]} (${clipsX && dx > 1 ? `${dx} px across` : `${dy} px down`})`,
              );
            cut.add(e);
            break;
          }
          if (clipsX || clipsY) break;
        }
      }
      // Finds single lines whose letters extend beyond the element that clips them. The baseline is
      // computed from the font's ascent and descent, with half of the leading above them.
      const cx = document.createElement('canvas').getContext('2d')!;
      for (const el of new Set(texts.map(t => t.el))) {
        let clip: Element | null = null;
        for (let e: Element | null = el; e && els.some(r => r.contains(e!)); e = e.parentElement) {
          const o = getComputedStyle(e).overflowY;
          if (o === 'hidden' || o === 'clip') {
            clip = e;
            break;
          }
          if (o !== 'visible') break;
        }
        if (!clip) continue;
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = [...range.getClientRects()].filter(r => r.width > 0.5);
        if (lines.length !== 1) continue;
        const s = getComputedStyle(el);
        cx.font = s.font || `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
        const m = cx.measureText(el.textContent ?? ''),
          lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2;
        const box = el.getBoundingClientRect(),
          base = box.top + (lh - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent;
        const c = clip.getBoundingClientRect();
        if (base + m.actualBoundingBoxDescent > c.bottom + 0.5 || base - m.actualBoundingBoxAscent < c.top - 0.5)
          out.push(`clips the ascenders or descenders: ${name(el)}`);
      }
      for (let i = 0; i < texts.length; i++)
        for (let j = i + 1; j < texts.length; j++) {
          const [a, z] = [texts[i], texts[j]];
          if (a.el === z.el) continue;
          const w = Math.min(a.r.right, z.r.right) - Math.max(a.r.left, z.r.left),
            h = Math.min(a.r.bottom, z.r.bottom) - Math.max(a.r.top, z.r.top);
          if (w > 2 && h > 2) out.push(`text overlaps: ${name(a.el)} and ${name(z.el)}`);
        }
      // Consistency. An icon's stroke has the same width at any size of the icon. A corner radius
      // is one of the scale, or concentric: its container's radius less the space between them. A
      // pill or a circle may have any radius. A transition has one of two durations.
      const tok = getComputedStyle(document.documentElement),
        px = (v: string) => parseFloat(tok.getPropertyValue(v));
      const stroke = px('--stroke'),
        scale = ['--r-xs', '--r-s', '--r-m', '--r-l'].map(px),
        paces = ['--quick', '--calm'].map(px);
      for (const el of new Set(els.flatMap(r => [r, ...r.querySelectorAll('*')]))) {
        if (!within(el)) continue;
        const s = getComputedStyle(el);
        if (el instanceof SVGGeometryElement) {
          const svg = el.ownerSVGElement!,
            box = svg.getBoundingClientRect();
          if (!box.width || s.stroke === 'none' || !(parseFloat(s.strokeWidth) > 0)) continue;
          const w =
            parseFloat(s.strokeWidth) *
            (s.vectorEffect === 'non-scaling-stroke' ? 1 : box.width / (svg.viewBox.baseVal?.width || box.width));
          if (Math.abs(w - stroke) > 0.05)
            out.push(`icon stroke of ${w.toFixed(2)} px instead of ${stroke}: ${name(svg.parentElement!)}`);
          continue;
        }
        if (!shown(el)) continue;
        const rad = parseFloat(s.borderTopLeftRadius),
          b = el.getBoundingClientRect();
        // An inline element, such as a mark on text, may have any radius.
        if (
          rad > 0 &&
          b.width &&
          s.display !== 'inline' &&
          rad < Math.min(b.width, b.height) / 2 - 0.5 &&
          !scale.some(x => Math.abs(x - rad) < 0.5)
        ) {
          // Concentric: the container's radius less its border and padding, on any side.
          const ps = getComputedStyle(el.parentElement!),
            pr = parseFloat(ps.borderTopLeftRadius);
          const pads = (['Left', 'Right', 'Top'] as const).map(
            k => parseFloat(ps[`padding${k}`]) + parseFloat(ps[`border${k}Width`]),
          );
          if (!(pr > 0 && pads.some(g => Math.abs(pr - g - rad) < 0.5)))
            out.push(`corner radius of ${rad} px, not on the scale: ${name(el)}`);
        }
        // Compared as numbers: a custom property may read ".15s" where a computed duration is
        // "0.15s".
        for (const d of s.transitionDuration.split(',').map(parseFloat))
          if (d && !paces.includes(d)) out.push(`transition of ${d}s, not --quick or --calm: ${name(el)}`);
      }
      if (clear)
        for (const c of document.querySelectorAll(clear)) {
          if (!shown(c, true)) continue;
          const v = inSight(c, c.getBoundingClientRect(), true);
          if (!v) continue;
          for (const t of texts)
            if (
              Math.min(t.r.right, v.r) - Math.max(t.r.left, v.l) > 2 &&
              Math.min(t.r.bottom, v.b) - Math.max(t.r.top, v.t) > 2
            )
              out.push(`text over ${clear}: ${name(t.el)}`);
        }
      return [...new Set(out)];
    },
    { roots, touch, clear },
  );
}

/** Waits until nothing moves. The reader is at rest, if the page has one. Then two frames pass, so
 *  that an animation about to start has started, and all finite animations and transitions
 *  finish. */
export async function still(p: Page | Frame) {
  await p.waitForFunction(() => !(window as any).__typeset?.reader?.motion?.moving);
  await p.evaluate(async () => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await Promise.all(
      document
        .getAnimations()
        .filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
        .map(a => a.finished.catch(() => {})),
    );
  });
}

/** The accessibility problems that axe-core finds (WCAG 2.1 A and AA, and best practice). */
export async function access(p: Page): Promise<string[]> {
  const r = await new AxeBuilder({ page: p })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'])
    .analyze();
  return r.violations.map(
    v =>
      `${v.id} (${v.nodes
        .map(n => n.target.join(' '))
        .slice(0, 3)
        .join(', ')})`,
  );
}
