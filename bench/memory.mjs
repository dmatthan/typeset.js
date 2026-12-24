// Memory while reading, in Chromium or WebKit: opens the sample book, turns pages, then does the
// same with a long book. Prints for each step the memory of the browser's processes, of the page's
// JavaScript heap and of the engine, and the number of DOM nodes.
//
//   node bench/memory.mjs [chromium|webkit] [big.epub]
//
// Linux only. Needs the dev server (npm --prefix app run dev), or a build served at URL=…. The long
// book is bench/fixtures/middlemarch.epub unless another is given.
import { chromium, webkit, DEV, read, server, book, linux, pss } from './needs.mjs';
import path from 'node:path';
linux();
const eng = process.argv[2] === 'webkit' ? webkit : chromium;
const big = book(process.argv[3], 'middlemarch.epub');
const URL0 = process.env.URL || DEV;

const MB = v => +v.toFixed(0);
/** The columns of a row that come from the processes, without the small ones. */
function processes() {
  const { total, kinds } = pss();
  const large = Object.entries(kinds).filter(([, v]) => v > 8);
  return { browserMB: MB(total), ...Object.fromEntries(large.map(([k, v]) => [k.slice(0, 14), MB(v)])) };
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
  rows.push({
    step,
    ...processes(),
    jsHeapMB: heap && +heap.toFixed(1),
    wasmMB: wasm && +wasm.toFixed(0),
    nodes,
  });
}
await p.goto('about:blank');
await p.waitForTimeout(1500);
rows.push({ step: 'empty page', ...processes() });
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
