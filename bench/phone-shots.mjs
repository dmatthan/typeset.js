// Every surface on an emulated phone, as screenshots: the library, its menu, the reader, its
// bar, settings, Style, help, a note, sending, the contents and the highlights.
//
//   node bench/phone-shots.mjs outdir [webkit|chromium] [device] [light|dark]
//
// Needs the dev server (npm --prefix app run dev). The device is one of Playwright's
// (iPhone 15 Pro). WebKit is not among the browsers scripts/setup.sh installs:
// npx --prefix app playwright install webkit.
import { webkit, chromium, devices, DEV, server, outdir, need } from './needs.mjs';
const out = outdir(process.argv[2], 'node bench/phone-shots.mjs outdir [webkit|chromium] [device] [light|dark]'),
  eng = process.argv[3] === 'chromium' ? chromium : webkit;
const device = process.argv[4] || 'iPhone 15 Pro';
if (!devices[device]) need(`a device Playwright knows, such as 'iPhone 15 Pro' or 'Pixel 7': not '${device}'`);
const { defaultBrowserType: _, ...dev } = devices[device];
await server();
const b = await eng.launch();
const ctx = await b.newContext({ ...dev, colorScheme: process.argv[5] || 'light' });
const p = await ctx.newPage();
p.on('pageerror', e => console.log('pageerror', e.message));
const shot = async n => {
  await p.waitForTimeout(450);
  await p.screenshot({ path: `${out}/${n}.png` });
};
const V = (f, a) => p.evaluate(f, a);
await p.goto(DEV);
await V(() => localStorage.clear());
await p.goto(DEV);
await p.locator('.book[data-id]').first().waitFor();
await shot('01-library');
const ov = await V(() => ({
  sw: document.documentElement.scrollWidth,
  cw: innerWidth,
  bodyW: document.body.scrollWidth,
}));
console.log('overflow', JSON.stringify(ov));
await p
  .locator('.more')
  .first()
  .tap()
  .catch(e => console.log('more', e.message));
await shot('02-more');
await p.goto(DEV);
await p.locator('.book[data-id]').first().tap();
await p.waitForFunction(() => {
  const r = window.__typeset.reader;
  return r.strip && r.strip.layouts.size === r.book.sections.length;
});
await V(() => window.__typeset.reader.jump(10));
await p.waitForTimeout(800);
await shot('04-reader');
const box = await p.locator('.stage').boundingBox();
await p.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
await shot('05-bar');
await V(() => {
  window.__typeset.ui.dialog = 'settings';
});
await shot('06-settings');
await p.locator('.panel .row.nav', { hasText: 'Style' }).tap();
await shot('07-style');
await p.locator('.panel .back').tap();
await V(() => {
  window.__typeset.ui.dialog = 'help';
});
await shot('08-help');
// a note on the first full line in view: the dialog with the passage quoted
await V(() => {
  const r = window.__typeset.reader,
    ln = document.querySelectorAll(`.col[data-col="${r.cur}"] .ln[data-b]`)[3];
  const b = r.book.sections[r.strip.itemAt(r.cur).sec].blocks[+ln.dataset.b],
    s0 = +ln.dataset.s;
  const a = r.ownNotes.add([{ key: b.key, s: s0, e: Math.min(b.t.length, s0 + 60) }], 2, '');
  r.marking.refreshSection(r.strip.itemAt(r.cur).sec);
  window.__typeset.ui.noteFor = a.id;
  window.__typeset.ui.dialog = 'note';
});
await shot('09-note');
await V(() => {
  window.__typeset.ui.dialog = 'send';
});
await shot('10-send');
await V(() => {
  window.__typeset.ui.dialog = null;
  window.__typeset.contents.open();
});
await p.waitForTimeout(500);
await shot('11-contents');
await V(() => window.__typeset.contents.setTab('highlights'));
await shot('12-highlights');
await b.close();
