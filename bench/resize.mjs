// The time from a change of type size until the page shows the new text, which should be under 100
// ms, with the times of the steps in between.
//
//   node bench/resize.mjs [chromium|webkit] [book.epub]
//
// Needs the dev server (npm --prefix app run dev). Uses the sample book unless another is given.
import { chromium, webkit, read, server, book } from './needs.mjs';
import path from 'node:path';
const eng = process.argv[2] === 'webkit' ? webkit : chromium;
const file = process.argv[3] ? book(process.argv[3]) : undefined;
await server();
const b = await eng.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await read(p, file);
await p.evaluate(() => {
  const r = window.__typeset.reader;
  r.jump(Math.floor(r.strip.N * 0.4));
});
await p.waitForTimeout(800);
const out = [];
for (const step of [1, 2, 1, 0, -1, 0]) {
  out.push(
    await p.evaluate(async step => {
      const v = window.__typeset,
        r = v.reader;
      const t0 = performance.now();
      v.settings.step = step;
      await r.settingsChanged();
      await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
      const at = n => Math.round((performance.getEntriesByName(n).at(-1)?.startTime ?? t0) - t0);
      return `${at('open:shown')} (fonts ${at('open:fonts')}, calibrated ${at('open:calibrated')}, laid out ${at('open:first-layout')})`;
    }, step),
  );
  await p.waitForTimeout(1500);
}
console.log(
  eng.name(),
  file ? path.basename(file) : 'the sample',
  'size change to text on screen, ms:\n  ' + out.join('\n  '),
);
await b.close();
