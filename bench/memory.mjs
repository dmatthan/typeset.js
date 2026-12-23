// Memory over a reading session, in Chromium or WebKit: the sample book opened and read on,
// then a big book opened and read on. At each step: the browser's processes (proportional
// set size, so shared pages count once), the page's JavaScript heap, the engine's
// WebAssembly memory, DOM nodes.
//
//   node bench/memory.mjs [chromium|webkit] [big.epub]
//
// Linux only (memory is read from /proc). Needs the dev server (npm --prefix app run dev),
// or another build at URL=…; the big book by default bench/fixtures/middlemarch.epub.
import { chromium, webkit, DEV, read, server, book, linux } from './needs.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
linux();
const eng = process.argv[2] === 'webkit' ? webkit : chromium;
const big = book(process.argv[3], 'middlemarch.epub');
const URL0 = process.env.URL || DEV;

/** PSS of every process under this one (the browser and its children), MB; and by kind
 *  (Chromium's --type=renderer, gpu-process…; WebKit's WebContent, Network…). */
const kinds = {};
function pss() {
  for (const k in kinds) delete kinds[k];
  const kids = new Map();
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const ppid = +readFileSync(`/proc/${d}/stat`, 'utf8').split(') ')[1].split(' ')[1];
      (kids.get(ppid) ?? kids.set(ppid, []).get(ppid)).push(+d);
    } catch {}
  }
  let total = 0;
  const walk = p => {
    for (const c of kids.get(p) ?? []) {
      try {
        const kb = +/Pss:\s+(\d+)/.exec(readFileSync(`/proc/${c}/smaps_rollup`, 'utf8'))[1];
        total += kb;
        const cmd = readFileSync(`/proc/${c}/cmdline`, 'utf8').split('\0');
        const all = cmd.join(' ');
        const kind = /--type=([a-z-]+)/.exec(all)?.[1] || path.basename(all.split(' ')[0]);
        kinds[kind] = (kinds[kind] ?? 0) + kb / 1024;
      } catch {}
      walk(c);
    }
  };
  walk(process.pid);
  return total / 1024;
}

await server(URL0, process.env.URL ? 'serve the build there' : undefined);
const b = await eng.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const cdp = eng === chromium ? await p.context().newCDPSession(p) : null;
const rows = [];
async function at(step) {
  await p.waitForTimeout(1200);
  if (cdp) await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  await p.waitForTimeout(300);
  const heap = cdp ? (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576 : null;
  const { wasm, nodes } = await p.evaluate(async () => ({
    wasm: window.__typeset ? (await window.__typeset.reader.core.memory?.())?.wasm / 1048576 : null,
    nodes: document.getElementsByTagName('*').length,
  }));
  const all = pss();
  rows.push({
    step,
    browserMB: +all.toFixed(0),
    ...Object.fromEntries(
      Object.entries(kinds)
        .filter(([, v]) => v > 8)
        .map(([k, v]) => [k.slice(0, 14), +v.toFixed(0)]),
    ),
    jsHeapMB: heap && +heap.toFixed(1),
    wasmMB: wasm && +wasm.toFixed(0),
    nodes,
  });
}
await p.goto('about:blank');
await p.waitForTimeout(1500);
pss();
rows.push({
  step: 'empty page',
  browserMB: +pss().toFixed(0),
  ...Object.fromEntries(
    Object.entries(kinds)
      .filter(([, v]) => v > 8)
      .map(([k, v]) => [k.slice(0, 14), +v.toFixed(0)]),
  ),
});
await read(p, undefined, URL0);
await at('open the sample');
for (let i = 0; i < 60; i++) {
  await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(60);
}
await at('60 columns on');
await p.keyboard.press('m');
await p.waitForTimeout(600);
await at('contents');
await p.keyboard.press('Escape');
await p.waitForTimeout(600);
await read(p, big, URL0);
await at('open ' + path.basename(big));
for (let i = 0; i < 60; i++) {
  await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(60);
}
await at('60 columns on');
console.table(rows);
await b.close();
