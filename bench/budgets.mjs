// The numbers that matter, on the package's reader as it is built, in one run: a first visit
// (bytes over the network, time to the sample's text on the page) and the next one; a held
// arrow: frame times; a step of text size; memory while reading (all the browser's processes,
// proportional share).
//
//   npm --prefix app run build
//   node bench/budgets.mjs [chromium|webkit]
//
// Linux only (memory is read from /proc). DIST=dir measures a reader in another folder (a
// published version's, unpacked: package/reader); PHONE=1 a phone's screen and
// touch, CPU=4 a slowed processor, NET=10 a line of 10 Mbit/s with 40 ms to the host; FILES=1
// lists what the first visit fetched.
import { chromium, webkit, devices, need, linux, SAMPLE } from './needs.mjs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';
linux();
const eng = process.argv[2] === 'webkit' ? webkit : chromium;
const DIST = path.resolve(process.env.DIST || fileURLToPath(new URL('../packages/typeset.js/reader', import.meta.url)));
const read = file => readFileSync(file === '/books/sample.epub' ? SAMPLE : path.join(DIST, file));
try {
  read('/embed.html');
} catch {
  need(`a built reader in ${DIST}: npm --prefix app run build`);
}
// served as a plain host serves files (kept ten minutes, as GitHub Pages has them): with the
// browser's cache at work, so that what the page and the engine both ask for comes once
// (Playwright answering a request itself would turn the cache off)
const LINE = +process.env.NET || 0,
  LATENCY = 40;
/** When the line is free again, and what was sent over it once, as a host would send it. */
let free = 0;
const packed = new Map();
const br9 = b => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } });
/** A body over the slow line: every answer shares it, a packet each in turn. */
async function slowly(r, file, body, headers) {
  if (!packed.has(file)) packed.set(file, br9(body));
  const all = packed.get(file);
  await new Promise(go => setTimeout(go, LATENCY));
  r.writeHead(200, { ...headers, 'content-encoding': 'br' });
  for (let at = 0; at < all.length; at += 16384) {
    const some = all.subarray(at, at + 16384);
    free = Math.max(free, performance.now()) + (some.length * 8) / (LINE * 1000);
    await new Promise(go => setTimeout(go, free - performance.now()));
    r.write(some);
  }
  r.end();
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const host = createServer((q, r) => {
  const file = path.normalize(decodeURIComponent(q.url.split('?')[0]));
  let body;
  try {
    body = read(file);
  } catch {
    return r.writeHead(404).end();
  }
  const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
  const headers = { 'content-type': type, 'cache-control': 'max-age=600', etag: `"${file}"` };
  if (LINE) void slowly(r, file, body, headers);
  else r.writeHead(200, headers).end(body);
});
await new Promise(ready => host.listen(0, ready));
const URL0 = `http://localhost:${host.address().port}/`;
function pss() {
  const kids = new Map();
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const ppid = +readFileSync(`/proc/${d}/stat`, 'utf8').split(') ')[1].split(' ')[1];
      (kids.get(ppid) ?? kids.set(ppid, []).get(ppid)).push(+d);
    } catch {}
  }
  let t = 0;
  const walk = p => {
    for (const c of kids.get(p) ?? []) {
      try {
        t += +/Pss:\s+(\d+)/.exec(readFileSync(`/proc/${c}/smaps_rollup`, 'utf8'))[1];
      } catch {}
      walk(c);
    }
  };
  walk(process.pid);
  return Math.round(t / 1024);
}
const b = await eng.launch();
// PHONE=1: a phone's screen and touch; CPU=4: the processor slowed four times (Chromium
// only), a mid-range phone from a fast computer
const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
const ctx = await b.newContext(process.env.PHONE ? phone : { viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
if (process.env.CPU && eng === chromium)
  await (await ctx.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: +process.env.CPU });
// each file the network carried (not the HTTP cache), its size, and its
// size as a host would send it (brotli; an EPUB gains little)
let bytes = 0,
  br = 0;
const files = [];
let counting = true;
ctx.on('requestfinished', async q => {
  if (!counting) return;
  try {
    const r = await q.response();
    const wire = (await q.sizes()).responseBodySize;
    if (!r || r.status() !== 200 || wire <= 0) return;
    const file = new URL(q.url()).pathname,
      body = read(file);
    bytes += body.length;
    const c = br9(body).length;
    br += Math.min(c, body.length);
    files.push([file, Math.round(body.length / 1024), Math.round(Math.min(c, body.length) / 1024)]);
  } catch {}
});
const base = pss();
// (by the reader's own mark, from the visit's start: asking the page whether the text is there
// yet, over and over, adds up to a tenth of a second)
const visited = async () => {
  await p.locator('.col .ln').first().waitFor();
  return Math.round(await p.evaluate(() => performance.getEntriesByName('open:shown')[0].startTime));
};
await p.goto(`${URL0}embed.html#src=${encodeURIComponent('/books/sample.epub')}&rem=1`);
const firstMs = await visited();
await p.waitForTimeout(2000);
const firstVisit = { ms: firstMs, kB: Math.round(bytes / 1024), brotliKB: Math.round(br / 1024) };
counting = false;
if (process.env.FILES) for (const f of files.sort((a, z) => z[2] - a[2])) console.log(f.join('\t'));
await p.reload();
const againMs = await visited();
await p.waitForTimeout(2500);
// a held arrow: the frames it takes
const frames = await p.evaluate(
  () =>
    new Promise(res => {
      const d = [];
      let last = performance.now(),
        on = true;
      const tick = t => {
        d.push(t - last);
        last = t;
        if (on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      document
        .querySelector('.stage')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      setTimeout(() => {
        on = false;
        res(d.slice(5));
      }, 2500);
    }),
);
await p.keyboard.down('ArrowRight');
await p.waitForTimeout(2500);
await p.keyboard.up('ArrowRight');
// a step of text size, from the key to the frame the text is in at the new size
await p.keyboard.press('s');
await p.waitForTimeout(800);
const sizeMs = [];
for (const k of ['=', '-']) {
  await p.evaluate(() => {
    const t0 = performance.now();
    window.__sized = new Promise(res => {
      const tick = () => {
        // (the reader's own mark: the column the page begins with may be another chapter's,
        // which comes with the rest of the book)
        const shown = performance.getEntriesByName('open:shown').at(-1).startTime;
        if (shown > t0) res(performance.now() - t0);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  });
  await p.keyboard.press(k);
  sizeMs.push(
    Math.round(
      await p.evaluate(() => Promise.race([window.__sized, new Promise(r => setTimeout(() => r(-1), 15000))])),
    ),
  );
  await p.waitForTimeout(1500);
}
await p.keyboard.press('Escape');
const sorted = [...frames].sort((a, z) => a - z);
const readMB = pss() - base;
console.log(
  JSON.stringify({
    engine: eng.name(),
    firstVisit,
    againMs,
    textSizeMs: sizeMs,
    frames: {
      n: frames.length,
      medianMs: +sorted[sorted.length >> 1].toFixed(1),
      p95Ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
      over20: frames.filter(x => x > 20).length,
    },
    memoryMB: readMB,
  }),
);
await b.close();
host.close();
