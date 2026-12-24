/** Helpers for the tests of the package (package*.spec.ts), which run on a static site with the
 *  reader in a folder (scripts/package-site.sh). */
import type { Page } from '@playwright/test';
import { expect } from './base';

/** Opens a page with `body` and the package's element script. The page collects the reader's events
 *  in `heard`, as pairs of a type and a detail. With `origin`, the page is on that site and loads
 *  the package from OTHER. */
export async function hostPage(p: Page, body: string, origin = '') {
  const elements = origin ? `${OTHER}/typeset/typeset.js` : '/typeset/typeset.js';
  const url = origin ? `${origin}/` : '/t/page.html';
  // The page has a viewport element, as most pages do, so that a phone shows it at its own width.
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

/** Serves the package's site at the address OTHER, with the files of this test's server. OTHER is a
 *  public address, because a browser does not let a public page frame a local address. */
export const OTHER = 'http://other.test';
export async function kitSite(p: Page) {
  await p.context().route(`${OTHER}/**`, async r => {
    const res = await r.fetch({ url: r.request().url().replace(OTHER, 'http://127.0.0.1:8791') });
    // The element script is a module, and a browser loads a module from another site only with this
    // header.
    await r.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
  });
}

/** The reader's frame, to evaluate in. */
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

/** Shows the reader's bar: the pointer moves to the top of the frame or, with `touch`, a finger
 *  taps the middle of the page. It taps only while the bar is hidden, because a tap also hides the
 *  bar. */
export async function barUp(p: Page, touch = false) {
  const f = p.frameLocator('typeset-book iframe'),
    bar = f.locator('.bar');
  // Measured on the frame, because the frame of a book that fills the window is larger than its
  // element.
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

/** Presses the button that expands or closes the book: `name` is "Expand", "Full screen" or
 *  "Close". With `touch`, a finger taps its centre. */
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

/** Waits until the book has opened, with its first section on the page. */
export const ready = (p: Page) => expect.poll(() => heardOf(p, 'ready'), { timeout: 30000 }).toHaveLength(1);
/** Waits until the whole book is laid out. The page numbers show from then on. */
export const counted = (p: Page) =>
  expect(p.frameLocator('typeset-book iframe').locator('.pn').first()).toBeAttached({ timeout: 30000 });

/** The three channels of a colour, from a hex value or a computed `rgb()`. */
const channels = (c: string) =>
  c.startsWith('#')
    ? c
        .slice(1)
        .match(/../g)!
        .map(h => parseInt(h, 16))
    : c.match(/\d+/g)!.slice(0, 3).map(Number);

export const near = (a: string, b: string) => channels(a).every((v, i) => Math.abs(v - channels(b)[i]) <= 3);
