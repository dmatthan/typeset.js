/** Tests the repository's example pages (examples/): a chapter on a blog, and a library on a
 *  page. */
import { expect, test } from './base';
import { zipOf } from './epub';

// The site is an ordinary static one, served by Python's http.server, with the reader in a folder.

test('the blog example shows one chapter, with a link at its end', async ({ page: p }) => {
  await p.goto('/');
  const f = p.frameLocator('typeset-book iframe');
  await expect(f.getByRole('slider', { name: 'Place in the book' })).toHaveAttribute('aria-valuetext', /^Page \d+/, {
    timeout: 30000,
  });
  // Only Book III is shown: its own title page, then its text.
  await p.locator('typeset-book').click({ position: { x: 300, y: 300 } });
  await p.keyboard.press('Space');
  await expect(f.getByRole('slider', { name: 'Place in the book' })).toHaveAttribute('aria-valuetext', /Book III/, {
    timeout: 10000,
  });
  // Reads on to the end. The page receives the progress events and then the end event.
  const at = () => p.evaluate(() => (window as any).heard.at(-1).join());
  for (let i = 0; i < 40 && (await at()) !== 'end'; i++) {
    const was = await at();
    await p.keyboard.press('Space');
    await expect.poll(at).not.toBe(was);
  }
  const heard = await p.evaluate(() => (window as any).heard);
  expect(heard.some((h: any) => h[0] === 'progress' && h[1] > 0)).toBe(true);
  expect(heard.at(-1)).toEqual(['end']);
  // The last page has the author's link, which opens in the page itself, not in the frame.
  const on = f.getByRole('link', { name: 'Buy the book' });
  await expect(on).toBeVisible();
  await expect(on).toHaveAttribute('href', /\/shop$/);
  await expect(on).toHaveAttribute('target', '_top');
  // nothing is stored unless the page asks for it
  expect(
    await f.locator('body').evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('typeset.')).length),
  ).toBe(0);
});

test("the reader's content security policy blocks anything from another site but books", async ({ page: p }) => {
  await p.goto('/');
  const f = p.frameLocator('typeset-book iframe');
  await expect(f.getByRole('slider', { name: 'Place in the book' })).toHaveAttribute('aria-valuetext', /^Page \d+/, {
    timeout: 30000,
  });
  const policy = await f.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).not.toContain('frame-ancestors');
  // A picture from another site is blocked, like anything else that a book might try to load.
  const refused = await f.locator('body').evaluate(
    () =>
      new Promise<string>(res => {
        document.addEventListener('securitypolicyviolation', e => res(e.violatedDirective), { once: true });
        const img = document.createElement('img');
        img.src = 'https://example.org/beacon.png';
        document.body.append(img);
        setTimeout(() => res('loaded'), 3000);
      }),
  );
  expect(refused).toBe('img-src');
});

test('the library example lists its books and opens a book in place', async ({ page: p }) => {
  await p.goto('/library/');
  const shelf = p.locator('typeset-library');
  await expect(shelf.getByRole('button', { name: /Meditations/ })).toBeVisible();
  await expect(shelf.getByRole('button')).toHaveCount(2);
  // The list names no covers. Meditations shows the cover in its EPUB, although this server only
  // sends whole files. The other book has no cover and shows its title.
  await expect(shelf.locator('.c.own')).toHaveCount(1);
  await expect(shelf.locator('.c').nth(1)).toHaveText('Tables and Figures');
  await shelf.getByRole('button', { name: /Tables and Figures/ }).click();
  await expect(
    p.frameLocator('typeset-library typeset-book iframe').getByRole('slider', { name: 'Place in the book' }),
  ).toHaveAttribute('aria-valuetext', /^Page \d+/, { timeout: 30000 });
  await shelf.getByRole('button', { name: '← All books' }).click();
  await expect(shelf.getByRole('button', { name: /Meditations/ })).toBeVisible();
});

test("the events of a shelf's book reach the page, and its covers are freed with it", async ({ page: p }) => {
  await p.goto('/library/');
  await p.evaluate(() =>
    document.addEventListener('typeset-ready', e => {
      const shelf = e.target as any;
      Object.assign(window, { heard: [shelf.localName, shelf.book.localName, (e as CustomEvent).detail.title] });
    }),
  );
  const shelf = p.locator('typeset-library');
  const cover = await shelf
    .locator('.c.own')
    .evaluate(c => /url\("(.*)"\)/.exec((c as HTMLElement).style.backgroundImage)![1]);
  const there = () =>
    p.evaluate(
      url =>
        fetch(url).then(
          () => true,
          () => false,
        ),
      cover,
    );
  expect(await there()).toBe(true);
  await shelf.getByRole('button', { name: /Tables and Figures/ }).click();
  await expect
    .poll(() => p.evaluate(() => (window as any).heard), { timeout: 30000 })
    .toEqual(['typeset-library', 'typeset-book', 'Tables and Figures']);
  // A shelf that is moved on the page keeps its covers.
  await shelf.evaluate(s => document.body.append(s));
  await expect(shelf.locator('.c.own')).toHaveCount(1);
  await shelf.evaluate(s => s.remove());
  await expect.poll(there).toBe(false);
});

test("a book on a shelf has the same focus ring as the reader's buttons", async ({ page: p }) => {
  await p.goto('/library/');
  const book = p.locator('typeset-library').getByRole('button', { name: /Meditations/ });
  await expect(book).toBeVisible();
  // After a Tab, the browser treats the focus on the book as the keyboard's.
  await p.keyboard.press('Tab');
  await book.focus();
  const ring = await book.evaluate(e => {
    const s = getComputedStyle(e);
    return [s.outlineStyle, s.outlineWidth, s.outlineOffset];
  });
  expect(ring).toEqual(['solid', '2px', '2px']);
});

test("a shelf reads an EPUB's cover with range requests where the server allows them", async ({ page: p }) => {
  const whole: string[] = [];
  await p.route('**/books/meditations.epub', async r => {
    const res = await r.fetch({ headers: {} });
    const body = await res.body();
    const range = /bytes=(\d+)-(\d+)/.exec(r.request().headers()['range'] ?? '');
    if (r.request().method() === 'HEAD')
      return r.fulfill({
        status: 200,
        headers: { 'content-length': String(body.length), 'accept-ranges': 'bytes' },
        body: '',
      });
    if (!range) {
      whole.push(r.request().url());
      return r.fulfill({ status: 200, body });
    }
    const [a, z] = [+range[1], Math.min(+range[2], body.length - 1)];
    return r.fulfill({
      status: 206,
      headers: { 'content-range': `bytes ${a}-${z}/${body.length}` },
      body: body.subarray(a, z + 1),
    });
  });
  await p.goto('/library/');
  const shelf = p.locator('typeset-library');
  await expect(shelf.locator('.c.own')).toHaveCount(1);
  expect(whole).toEqual([]);
});

test('a cover is found in a package file whose elements have a namespace prefix', async ({ page: p }) => {
  const epub = zipOf([
    [
      'META-INF/container.xml',
      '<c:container xmlns:c="urn:oasis:names:tc:opendocument:xmlns:container"><c:rootfiles><c:rootfile full-path="b.opf"/></c:rootfiles></c:container>',
    ],
    [
      'b.opf',
      `<opf:package xmlns:opf="http://www.idpf.org/2007/opf"><opf:metadata><opf:meta name="cover" content="c"/></opf:metadata>
       <opf:manifest><opf:item id="c" href="front.svg" media-type="image/svg+xml"/></opf:manifest></opf:package>`,
    ],
    ['front.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
  ]);
  await p.route('**/books/prefixed.epub', r => r.fulfill({ body: epub }));
  await p.goto('/library/');
  const url = await p.evaluate(async () => {
    const from = '/typeset/cover.js';
    return (await import(from)).epubCover('/books/prefixed.epub');
  });
  expect(url).toMatch(/^blob:/);
});

// No setting is stored before the page loads (base.ts). One test here checks the storage.
test.use({ motion: null });
