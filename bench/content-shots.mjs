// Screenshots of notes and images, to look at after a change to how they show (Chromium):
// a page with a picture and the picture opened large (The Voyage of the Beagle), and a note
// opened from its reference (The Art of War), both from bench/fixtures.
//
//   node bench/content-shots.mjs outdir
//
// Needs the dev server (npm --prefix app run dev).
import { chromium, read, server, book, outdir } from './needs.mjs';
const out = outdir(process.argv[2], 'node bench/content-shots.mjs outdir');
await server();
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
p.on('pageerror', e => console.log('pageerror', e.message));
// the Beagle: a column with an image, then the lightbox
await read(p, book(null, 'beagle.epub'));
const k = await p.evaluate(() => {
  const r = window.__typeset.reader,
    s = r.strip;
  for (let k = 0; k < s.N; k++) {
    r.jump(k);
    if (document.querySelector(`.col[data-col="${k}"] figure.img`) && k > 6) return k;
  }
  return -1;
});
console.log('image column', k);
await p.waitForTimeout(900);
await p.screenshot({ path: `${out}/image-page.png` });
const fig = p.locator(`.col[data-col="${k}"] figure.img`).first();
await fig.click();
await p.waitForTimeout(600);
await p.screenshot({ path: `${out}/image-lightbox.png` });
// Art of War: a note card
await read(p, book(null, 'artofwar.epub'));
const kn = await p.evaluate(() => {
  const r = window.__typeset.reader,
    s = r.strip;
  for (let k = 4; k < s.N; k++) {
    r.jump(k);
    if (document.querySelector(`.col[data-col="${k}"] a.nr`)) return k;
  }
  return -1;
});
console.log('note column', kn);
await p.waitForTimeout(800);
await p.locator(`.col[data-col="${kn}"] a.nr`).first().click();
await p.waitForTimeout(400);
await p.screenshot({ path: `${out}/note-card.png` });
await b.close();
