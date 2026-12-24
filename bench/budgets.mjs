// Measures the built reader with the sample book: a first visit (bytes downloaded, time until the
// text is shown), a second visit, frame times while an arrow key is held, a change of text size,
// and memory.
//
//   npm --prefix app run build
//   node bench/budgets.mjs [chromium|webkit]
//
// Linux only. Options:
//   DIST=dir   a reader in another folder, such as package/reader of a published version
//   PHONE=1    the screen and touch of a phone
//   CPU=4      the processor slowed four times (Chromium only)
//   NET=10     a network of 10 Mbit/s with a latency of 40 ms
//   FILES=1    lists the files the first visit downloaded
import { chromium, webkit, devices, need, linux, pss, SAMPLE } from './needs.mjs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';
linux();
const eng = process.argv[2] === 'webkit' ? webkit : chromium;
const DIST = path.resolve(process.env.DIST || fileURLToPath(new URL('../packages/typeset.js/reader', import.meta.url)));
const read = file => readFileSync(file === '/books/sample.epub' ? SAMPLE : path.join(DIST, file));
try {
  read('/embed.html');
} catch {
  need(`no built reader in ${DIST}: run npm --prefix app run build`);
}
// A server that lets the browser cache files for ten minutes, as GitHub Pages does. Answering
// requests from Playwright instead would turn the browser's cache off.
const LINE = +process.env.NET || 0,
  LATENCY = 40;
/** When the simulated network is free again, and the compressed files. */
let free = 0;
const packed = new Map();
const br9 = b => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } });
/** Sends a file at the simulated network's speed, which all answers share. */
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
const b = await eng.launch();
const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
const ctx = await b.newContext(process.env.PHONE ? phone : { viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
if (process.env.CPU && eng === chromium)
  await (await ctx.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: +process.env.CPU });
// the files that came over the network, not from the cache, with their size and their size
// compressed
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
const base = pss().total;
// The reader's own mark gives the time; polling the page for the text would add up to 0.1 s.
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
// frame times while an arrow key is held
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
// a change of text size, from the key press to the first frame with the new text
await p.keyboard.press('s');
await p.waitForTimeout(800);
const sizeMs = [];
for (const k of ['=', '-']) {
  await p.evaluate(() => {
    const t0 = performance.now();
    window.__sized = new Promise(res => {
      const tick = () => {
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
const readMB = Math.round(pss().total - base);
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
