// What the bench scripts need, checked before they start: each stops at once and says how
// to provide what is missing. Playwright is the reader's own (@playwright/test, a dev
// dependency of app/), so the browsers are the ones the tests use; scripts/setup.sh
// installs it and them. Books come from bench/fixtures unless a script is given its own.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Stops the script: what it needs, and how to provide it. */
export function need(what) {
  console.error(`${path.basename(process.argv[1] ?? 'bench')}: ${what}`);
  process.exit(1);
}

const PLAYWRIGHT = new URL('../app/node_modules/@playwright/test/index.mjs', import.meta.url);
if (!existsSync(PLAYWRIGHT))
  need(
    "Playwright, the reader's: run scripts/setup.sh (or npm --prefix app ci && npx --prefix app playwright install)",
  );
export const { chromium, firefox, webkit, devices } = await import(PLAYWRIGHT.href);

/** The dev server, as `npm --prefix app run dev` starts it. */
export const DEV = 'http://localhost:5193/';

/** Stops unless something answers at `url`; `how` says what should be serving it. */
export async function server(url = DEV, how = 'start the dev server: npm --prefix app run dev') {
  try {
    await fetch(url);
  } catch {
    need(`nothing answers at ${url}: ${how}`);
  }
}

/** A book: the one given (relative to where the script is run), else a fixture by name. */
export function book(given, fixture) {
  const file = given ? path.resolve(given) : fileURLToPath(new URL(`fixtures/${fixture}`, import.meta.url));
  if (!existsSync(file)) need(`no such file: ${file}`);
  return file;
}

/** The site's sample book. */
export const SAMPLE = fileURLToPath(new URL('../site/public/sample.epub', import.meta.url));

/** Opens a book on the reader's own page (at `base`: the dev server, or a build served), as a
 *  page that remembers it does, and waits for all of it to be set. (A production build has no
 *  test hooks: there, for text on the page and a moment more.) */
export async function read(p, file = SAMPLE, base = DEV) {
  const src = '/books/' + encodeURIComponent(path.basename(file));
  await p.route('**' + src, r => r.fulfill({ path: file, headers: { etag: src } }));
  // (from an empty page: another book's address differs in its fragment only)
  if (p.url() !== 'about:blank') await p.goto('about:blank');
  await p.goto(`${base}embed.html#src=${encodeURIComponent(src)}&rem=1`);
  await p.locator('.col .ln').first().waitFor({ timeout: 120000 });
  if (await p.evaluate(() => !!window.__typeset)) await laidOut(p);
  else await p.waitForTimeout(1500);
}
const laidOut = p =>
  p.waitForFunction(
    () => {
      const r = window.__typeset.reader;
      return r.reading && r.strip && r.strip.layouts.size === r.book.sections.length;
    },
    null,
    { timeout: 120000 },
  );

/** Stops unless an output folder is given (`usage` says how the script is run). */
export function outdir(given, usage) {
  if (!given) need(`where to put the pictures: ${usage}`);
  return given;
}

/** Stops unless on Linux: memory is read per process from /proc. */
export function linux() {
  if (process.platform !== 'linux') need('Linux: memory is read per process from /proc');
}
