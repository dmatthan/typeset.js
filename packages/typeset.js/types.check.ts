// The types as a site's script uses them (compiled by scripts/lint.sh; not published).
import { open, serveFrom, type TypesetBook } from './index.js';

serveFrom('/static/reader/');
const { book, close } = open({
  src: '/books/a.epub',
  chapters: '1-3',
  endHref: '/shop',
  remember: true,
  start: 'text',
  size: 1,
});
book.addEventListener('typeset-progress', e => console.log(e.detail.at.toFixed(2)));
book.addEventListener('typeset-ready', e => {
  if (e.detail.contents[0].chapter === null) book.goTo({ section: 2 });
  if (e.detail.chapters > 3) book.goTo({ chapter: 3 });
  else book.next();
});
const b: TypesetBook | null = document.querySelector('typeset-book');
b?.setTheme('linen');
// what the reader gives, given back
b?.addEventListener('typeset-ready', e => b.goTo(e.detail.contents[0]));
void b?.find('a').then(f => b.goTo(f.results[0]));
void b?.highlights().then(h => b.goTo(h[0]));
b?.addEventListener('typeset-select', e => e.detail.text && void b.highlight({ color: 'green' }));
// @ts-expect-error: not a colour it has
void b?.highlight({ color: 'red' });
void b?.find('virtue').then(({ results }) => b.goTo({ result: results[0].result }));
// each element's own events, those of the book it opens, and the browser's
const opener = document.querySelector('typeset-open');
opener?.addEventListener('typeset-open', e => e.detail.book.next());
opener?.addEventListener('typeset-close', () => {});
opener?.open();
const shelf = document.querySelector('typeset-library');
shelf?.addEventListener('typeset-progress', e => console.log(shelf.book === null, e.detail.at.toFixed(2)));
shelf?.addEventListener('click', e => console.log(e.clientX));
close();
// @ts-expect-error: a book needs its address
open({ chapters: '2' });
// @ts-expect-error: four columns are none it sets
open({ src: '/books/a.epub', columns: 4 });
