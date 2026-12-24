/** Helpers for the package's specs, which run on a static site with the reader in a folder
 *  (scripts/package-site.sh). */
import type { Page } from '@playwright/test';
import { expect } from './base';

/** A page of this site (or of another, at `origin`, with the package from OTHER) with `body` on
 *  it and the package's element script; what its book says is collected in `heard`. */
export async function hostPage(p: Page, body: string, origin = '') {
  const elements = origin ? `${OTHER}/typeset/typeset.js` : '/typeset/typeset.js';
  const url = origin ? `${origin}/` : '/t/page.html';
  // (a page as authors make them: sized for the device it is read on)
  await p.route(origin ? url : '**' + url, r =>
    r.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <script type="module" src="${elements}"></script>${body}
    <script>window.heard = []; for (const t of ['ready', 'progress', 'end', 'error', 'back', 'place', 'highlights', 'press']) addEventListener('typeset-' + t, e => heard.push([t, e.detail]));</script>`,
    }),
  );
  await p.goto(url);
}

/** The package's site as two sites on the web see it: a public address (a page on one may not
 *  frame a local address), its files from this test's server. */
export const OTHER = 'http://other.test';
export async function kitSite(p: Page) {
  await p.context().route(`${OTHER}/**`, async r => {
    const res = await r.fetch({ url: r.request().url().replace(OTHER, 'http://127.0.0.1:8791') });
    // (the element script crosses sites as a module: only with leave)
    await r.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
  });
}

/** The reader's own frame, to evaluate in. */
export const readerFrame = (p: Page) => p.frames().find(f => f.url().includes('/embed.html'))!;

/** The user's place as the slider gives it to a screen reader: "Page 12 of 324, III · …". */
export const place = (p: Page) =>
  p
    .frameLocator('typeset-book iframe')
    .getByRole('slider', { name: 'Place in the book' })
    .getAttribute('aria-valuetext')
    .then(v => v ?? '');

/** The details of the events of a type that the page has received. */
export const heardOf = (p: Page, type: string) =>
  p.evaluate(t => (window as any).heard.filter((h: any) => h[0] === t).map((h: any) => h[1]), type);

/** The reader's bar brought up as a reader would: the pointer to its band, or (a finger)
 *  a tap in the middle of the page while it is away (a tap while it shows puts it away). */
export async function barUp(p: Page, touch = false) {
  const f = p.frameLocator('typeset-book iframe'),
    bar = f.locator('.bar');
  // (the frame's place: over the window, it leaves the element's on the page)
  const box = (await p.locator('typeset-book iframe').boundingBox())!;
  if (!touch) {
    await p.mouse.move(box.x + box.width / 2, box.y + 10);
    await expect(bar).not.toHaveClass(/away/);
    return;
  }
  await expect(async () => {
    if (/away/.test((await bar.getAttribute('class')) ?? ''))
      await p.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(bar).not.toHaveClass(/away/, { timeout: 1000 });
  }).toPass();
}

/** The full-screen button at the foot (as a finger taps it, where it is drawn). */
export async function fullButton(p: Page, name: string, touch = false) {
  const f = p.frameLocator('typeset-book iframe');
  await barUp(p, touch);
  const b = f.getByRole('button', { name, exact: true });
  await expect(b).toBeVisible();
  if (!touch) {
    await b.click();
    return;
  }
  const r = (await b.boundingBox())!;
  await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
}

/** The book has opened: its first section is on the page. */
export const ready = (p: Page) => expect.poll(() => heardOf(p, 'ready'), { timeout: 30000 }).toHaveLength(1);
/** The whole book is laid out: its pages are counted, and their numbers shown. */
export const counted = (p: Page) =>
  expect(p.frameLocator('typeset-book iframe').locator('.pn').first()).toBeAttached({ timeout: 30000 });

/** A colour as its three channels, from a hex or what a page computes (rgb()). */
const channels = (c: string) =>
  c.startsWith('#')
    ? c
        .slice(1)
        .match(/../g)!
        .map(h => parseInt(h, 16))
    : c.match(/\d+/g)!.slice(0, 3).map(Number);

export const near = (a: string, b: string) => channels(a).every((v, i) => Math.abs(v - channels(b)[i]) <= 3);
