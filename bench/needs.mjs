// What the bench scripts share. Each check here stops the script with a message if something it
// needs is missing. Playwright and its browsers are the ones the tests use.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Stops the script with a message. */
export function need(what) {
  console.error(`${path.basename(process.argv[1] ?? 'bench')}: ${what}`);
  process.exit(1);
}

const PLAYWRIGHT = new URL('../app/node_modules/@playwright/test/index.mjs', import.meta.url);
if (!existsSync(PLAYWRIGHT)) need('Playwright is not installed: run scripts/setup.sh');
export const { chromium, firefox, webkit, devices } = await import(PLAYWRIGHT.href);

/** The dev server's address. */
export const DEV = 'http://localhost:5193/';

/** Checks that a server answers at `url`; `how` says how to start it. */
export async function server(url = DEV, how = 'start the dev server: npm --prefix app run dev') {
  try {
    await fetch(url);
  } catch {
    need(`no answer from ${url}: ${how}`);
  }
}

/** The path of the book given on the command line, or of a fixture. */
export function book(given, fixture) {
  const file = given ? path.resolve(given) : fileURLToPath(new URL(`fixtures/${fixture}`, import.meta.url));
  if (!existsSync(file)) need(`file not found: ${file}`);
  return file;
}

/** The website's sample book. */
export const SAMPLE = fileURLToPath(new URL('../site/public/sample.epub', import.meta.url));

/** Opens a book in the reader's page at `base` and waits until all of it is laid out. A production
 *  build does not expose that, so there it waits for the first text and 1.5 s more. */
export async function read(p, file = SAMPLE, base = DEV) {
  const src = '/books/' + encodeURIComponent(path.basename(file));
  await p.route('**' + src, r => r.fulfill({ path: file, headers: { etag: src } }));
  // addresses of two books differ only in the fragment, which would not load the page again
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

/** Checks that this is Linux, for `pss`. */
export function linux() {
  if (process.platform !== 'linux') need('needs Linux: it reads the memory of processes from /proc');
}

/** The memory of the browsers this script started, in MB, from the proportional set size of each
 *  process (a page shared between processes counts once): the total, and by kind of process. */
export function pss() {
  const children = new Map();
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const ppid = +readFileSync(`/proc/${d}/stat`, 'utf8').split(') ')[1].split(' ')[1];
      children.set(ppid, [...(children.get(ppid) ?? []), +d]);
    } catch {} // the process has ended
  }
  const kinds = {};
  let total = 0;
  const add = pid => {
    for (const c of children.get(pid) ?? []) {
      try {
        const mb = +/Pss:\s+(\d+)/.exec(readFileSync(`/proc/${c}/smaps_rollup`, 'utf8'))[1] / 1024;
        const cmd = readFileSync(`/proc/${c}/cmdline`, 'utf8').replaceAll('\0', ' ');
        // --type=renderer in Chromium, the program's name in WebKit
        const kind = /--type=([a-z-]+)/.exec(cmd)?.[1] || path.basename(cmd.split(' ')[0]);
        kinds[kind] = (kinds[kind] ?? 0) + mb;
        total += mb;
      } catch {}
      add(c);
    }
  };
  add(process.pid);
  return { total, kinds };
}
