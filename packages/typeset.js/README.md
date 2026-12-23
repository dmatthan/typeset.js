# typeset.js

A malleable e-reader for any web page: EPUB, Word (`.docx`) and Markdown files are typeset into a reflowable reader view, accessible from your domain. Set custom flags and embed it any way you want. Enable what features you need. Supports highlights, bookmarks, Ctrl-F find and beautiful themes out of the box.

See it at [volumen.page](https://volumen.page).

## Install

```sh
npm install typeset.js
npx typeset.js public/typeset
```

`npx typeset.js` puts the reader in a folder of your site, to be served with it (`public/` in
Vite, Next.js and Astro, `static/` in SvelteKit). With no folder named, `public/typeset`.
Run it again after an update: it replaces the reader and keeps whatever else you have put in
its folder. A folder without a reader must be empty. It needs Node 22 or later; the reader itself is static files, from any web server, with no backend.

## A book on a page

```html
<script type="module" src="/typeset/typeset.js"></script>

<typeset-book src="/books/book.epub"></typeset-book>
```

From a site's own script (a bundler's, or a module), import the package instead; the
reader is expected at `/typeset/`:

```js
import { open, serveFrom } from 'typeset.js';

serveFrom('/static/reader/');   // only if it is served elsewhere, before any book is shown
```

The import does nothing on a server, so a page rendered there first (Next.js, Astro,
SvelteKit) may import it as it is.

Without npm, unpack `typeset.js.zip` from a
[release](https://github.com/dmatthan/typeset.js/releases) where your site is served from: it
holds the folder, `typeset`. The [guide](https://volumen.page/guide) goes through it step by step.

The package has its types: the elements' (`document.querySelector('typeset-book')` is a
`TypesetBook`), their events' details, and what `open()` takes.

```ts
import { open } from 'typeset.js';

const { book } = open({ src: '/books/book.epub', endHref: '/shop' });
book.addEventListener('typeset-progress', e => console.log(e.detail.at));
```

### In a framework

The reader stays a folder of its own because it runs in a frame of its own, under its own
security policy. Have your scripts put it there, so that an update of the package is never
half done, and leave the folder out of version control:

```json
"dev": "typeset.js public/typeset && vite",
"build": "typeset.js public/typeset && vite build"
```

Have your server compress the folder's `.wasm` and `.ttf` files, as most hosts do: the first
book a reader opens is then less than half the download. (nginx, as it comes, compresses only
HTML: `gzip on; gzip_types application/wasm font/ttf text/javascript text/css;`)

If the folder is not served, the page hears `typeset-error` and the console says where the
reader was looked for. The folder is shown in a frame, so if your site forbids framing for every
page (`X-Frame-Options: DENY`, or `frame-ancestors 'none'`), let your own pages frame this one.

**Vite.** Import the package in a script. For a site under a `base`, say so beside the import:

```js
import { serveFrom } from 'typeset.js';
serveFrom(import.meta.env.BASE_URL + 'typeset/');
```

**React and Next.js.** Import `typeset.js/react`: the same package, with the elements known to
TypeScript's JSX. In Next.js, use them in a client component, and listen through a ref: React
does not attach `on…` handlers to an element the server rendered. With a `basePath`, call
`serveFrom('/base/typeset/')` beside the import, and give `src` the base too.

```tsx
'use client';
import { useEffect, useRef } from 'react';
import type { TypesetBook, TypesetBookEvents } from 'typeset.js/react';
import 'typeset.js/react';

export default function Book() {
  const book = useRef<TypesetBook>(null);
  useEffect(() => {
    const el = book.current;
    const moved = (e: TypesetBookEvents['typeset-progress']) => console.log(e.detail.at);
    el?.addEventListener('typeset-progress', moved);
    return () => el?.removeEventListener('typeset-progress', moved);
  }, []);
  return <typeset-book ref={book} src="/books/book.epub" remember />;
}
```

**Astro.** Import it in a `<script>` with no attributes, which Astro bundles:

```astro
<typeset-book src="/books/book.epub"></typeset-book>
<script>
  import 'typeset.js';
</script>
```

**SvelteKit.** The folder is `static/typeset`. Under `paths.base`, `asset` gives the addresses:

```svelte
<script>
  import { asset } from '$app/paths';
  import { serveFrom } from 'typeset.js';
  serveFrom(asset('/typeset/'));
</script>
<typeset-book src={asset('/books/book.epub')}></typeset-book>
```

## The elements

```html
<typeset-book src="/books/book.epub" chapters="3" theme="linen"
  end-href="/shop" end-label="Buy the book"></typeset-book>

<typeset-open src="/books/book.epub"><button>Read the book</button></typeset-open>

<typeset-library src="/books.json"></typeset-library>
```

### `<typeset-book>`

A book in its place on the page. By itself it is the shape of a page, 500 by 650 px, in the
middle of its column, and smaller where there is less room (a phone's width, a low window);
with `columns="2"` or `"3"` it is two or three pages wide.

Any other size is the element's own CSS, `width` and `height`; the book is set to fit, one
page or two:

```css
typeset-book { width: 100%; height: 80vh; }      /* as wide as its column */
typeset-book { width: 320px; height: 480px; }    /* a sidebar */
typeset-book { margin-inline: 0; }               /* at the column's start, not its middle */
```

(A stylesheet that clears every element's margin, as many resets do, clears this one too:
`typeset-book { margin-inline: auto; }` puts it back in the middle.)

On a phone the box keeps its height while the page scrolls, in the apps whose own browsers
resize the page as their bars slide away, too; a phone turned or a page zoomed is another
size.

It has rounded corners and a 1 px border in the page's text colour: `border-radius` and
`box-shadow` change them.

| Attribute | |
| --- | --- |
| `src` | the book: EPUB, Word (`.docx`), Markdown (an address ending in `.md` or `.markdown`) or plain text. An EPUB whose spine says `page-progression-direction="rtl"` turns from right to left |
| `chapters` | only these: `3`, `1-3`. The book is then those alone: `start`, `goTo` and the events count from the first of them |
| `start` | where the book opens: `text` (its first chapter, past the title page), a chapter's number, `2`, or a place, `epubcfi(…)`. A place kept with `remember` comes first |
| `theme` | `book` (the default), `slate`, `linen`, `clear`, `warm` or `open` |
| `paper` | the paper the book is set on: a colour, or `page` (whatever is behind the element); a dark one reads dark. Without it, the theme's own |
| `size` | the type, in steps from the theme's own size, as the reader's size buttons go: `-6` to `6` |
| `margins` | `-10` to `10`, wider as it grows |
| `line-spacing` | `1` to `2`, of the type's size |
| `columns` | `1`, `2` or `3`; without it, as many as fit |
| `align` | `justify` or `start` |
| `appearance` | `light` or `dark`; without it, the system's |
| `back` | a way back, shown as Back: an address (opened in the page's window), or with no value the page's own history. Without it, none (the page is the way back) |
| `end-href`, `end-label` | a way on, on a card at the end: its address, and its words (`Continue reading` by default; 60 characters at most) |
| `remember` | keep the reader's place, highlights, bookmarks and settings in the browser, also when the book's file changes (off by default) |
| `ui` | the reader's own interface: `full` (the default: Back where asked for, a bookmark, Expand, and a menu with the contents, find, and type and theme; arrows at the foot), `minimal` (the title and page number only) or `none`. Keys follow what is shown: with `minimal` or `none` the book turns pages and follows links, nothing more |
| `off` | features to turn off, any of `contents settings find highlights links arrows` (`highlights` includes bookmarks; `arrows` are the ones at the foot, in the book's box); their buttons, keys and Help entries are removed. The methods below work all the same |
| `title` | what a screen reader calls the frame: the book's title, say (`A book` by default) |

In its box a book is set at its theme's own size, made for a phone and a page beside other
text; over the window on a computer, three steps larger. `size` counts from either.

How the book is set (`theme` to `appearance`) is where a reader starts from: they may change it
in the reader, and their change stays while the page is open, and for later visits with
`remember`. A value an attribute does not take is left out, and the browser's console says what it
does take.

These same attributes can be changed at any time, by a page's own light and dark switch, say: the
book is set again where it is, its reader's place kept. The others, `src` too (but not `title`),
open the book again, and `typeset-ready` comes again; without `remember`, the place and highlights
go with the old one.

A book far down a page is fetched only as it is scrolled near, and `typeset-ready` comes then
(as an `<iframe loading="lazy">` does, by the browser's own distance).

| Event | `detail` |
| --- | --- |
| `typeset-ready` | `title`, `chapters` (how many), `contents`: each entry's `section` (its number there, from 1), `title`, and `chapter`, its number among the chapters or `null` |
| `typeset-progress` | `at`, 0 to 1; `page` (the first in view) of `pages`, which change with the type and the window; `section`, `chapter` and `title` of where that is, `null` on the title page; `cfi`, below |
| `typeset-end` | |
| `typeset-select` | what the reader selects: `text` (empty when nothing is any more), and its `section`, `chapter`, `title` and `cfi` |
| `typeset-highlights` | `highlights`, all of them, whenever one is made, changed or removed, by the page or in the reader |
| `typeset-press` | a highlight the reader presses |
| `typeset-error` | `message`: why the book could not be opened, or that no reader is served where it was looked for |
| `typeset-back` | the reader's Back, with `back` and no address: cancel it to go your own way |
| `typeset-place` | `place`: where the book is now, `box` (in its place on the page) or `window` (filling the page's window) |

`book.load(file)` opens a book the page has, in place of the one at `src`: a file its visitor
chose, or one the page fetched itself (with a sign-in the reader does not have) or made. A `File`,
a `Blob` or an `ArrayBuffer`; the last two take a name, `book.load(blob, 'notes.md')`, by which
Markdown is known from plain text. The file goes to the reader's frame and nowhere else,
and is kept as any book is ([below](#what-stays-in-the-browser)). With
`remember`, a book is known again by what is in it, whatever the file is called.

```js
input.onchange = () => book.load(input.files[0]);
```

Once ready (before `typeset-ready` they throw): `book.next()` and `book.prev()` turn the pages; `book.goTo({ chapter: 3 })`,
`book.goTo({ section: 1 })` (an entry of the contents; one from `typeset-ready` can be given
as it is, as can a match or a highlight, below),
`book.goTo({ cfi })` or `book.goTo({ at: 0.5 })` (a place as `typeset-progress` gives it); and `book.setTheme(theme)`, a theme's name or a theme as the reader exports one, shown whatever the reader chose
(`{ "format": "typeset-theme/1", … }`).

A `cfi` is an [EPUB CFI](https://idpf.org/epub/linking/cfi/), `epubcfi(/6/4!/4/10/3:10)`: the
way EPUB readers name a place in a book, or a stretch of its text, whatever the type and the
window. Keep one to come back to; those of epub.js and other readers are read too. One into
something the reader leaves out (a printed list of contents, a page number) leads to the text
after it. Word and Markdown have none: `cfi` is `null`.

`await book.find('virtue')` finds words as the reader's own Find does, marks them in the book,
and gives `{ total, results }`: of the first 1000, each its number `result`
(`book.goTo({ result: 1 })`), the words `match` with some `before` and `after`, and its
`section`, `chapter` and `title`. `book.find('')` puts the marks away.

`await book.highlight({ color: 'green', note: '…' })` highlights what is selected (`yellow`,
`green`, `blue` or `pink`) and gives the highlight: its name `highlight`, `text`, `note`,
`color`, `section`, `chapter`, `title`, `cfi` and a few words `before` and `after`; `null` when nothing is selected. `book.highlights()`
lists them, `book.changeHighlight(name, { color, note })` and `book.removeHighlight(name)`
do as they say, and `book.goTo({ highlight: name })` goes to one. They are kept in the browser
with `remember`, otherwise until the page is left.

To keep them yourself, save the list each time `typeset-highlights` gives it, and when the
book is next ready, `await book.setHighlights(list)`: the book then has these and no others.
Each goes where its `cfi` leads, or where its words are found if the book has changed or has
no CFIs. One whose words are gone stays in the list, its `section` `null`, so that saving the
list loses nothing. What `find` found can be highlighted too:
`{ ...result, text: result.match }`.

```js
book.addEventListener('typeset-highlights', e => save(e.detail.highlights));
book.addEventListener('typeset-ready', async () => book.setHighlights(await load()));
```

In its box, a finger or a mouse wheel moving up or down over the book scrolls the page
around it, as over anything else there; the book turns by its arrows, a tap at its edges, a
swipe or a trackpad sideways, and the keys. Filling the window or the screen, it turns by
the wheel and by swipes up and down too. (For a book that is the whole page, link to it with
`<typeset-open>`, below.)

**Expand**, at the bottom left, fills the page's window with the book; the page behind it
keeps its scroll position. A page's own button does the same with `book.expand()`, and
`book.collapse()` puts the book back in its box.
From there the same control is **Full screen**, the browser's, where the frame allows it
(not on an iPhone). **×** at the top left returns the book to its box from either; Escape
goes back one step, and the browser's Back returns to the page.

### `<typeset-open>` and `open()`

Its content (a button, an image, any element) opens the book over the whole window; a link
(to the file, say, for a page without scripts) is followed only into a new tab. With no content it
shows the book's cover: an EPUB's own, read from the file, or `cover="/cover.jpg"`; `title`
labels it; `typeset-open::part(cover)` sizes it. It takes `<typeset-book>`'s attributes except
`back`: × or the browser's Back closes the book and restores the page. (With `ui="minimal"` or
`none` there is no ×: Escape, the browser's Back, or the element's `close()` from your own code.) It sends `typeset-open` and `typeset-close`; the
reader's events come from the `<typeset-book>` it opens (`element.book`), which is set again when
these attributes change, as is `<typeset-library>`'s.

```js
const reading = open({ src: '/books/book.epub', chapters: '3' }, () => console.log('closed'));
// reading.book, reading.close()
```

`src` is an address or, as for `load()`, a file: `open({ src: file })`, or
`open({ src: blob, name: 'book.epub' })`.

### `<typeset-library>`

A shelf from a JSON list, `[{ "title", "author", "src", "cover" }]` (or one under `books`); each book opens in
place. Without `cover`, an EPUB's own cover is read from the file with range requests. Its `remember`, `start`,
`ui`, `off`, and `theme` to `appearance` go to each book it opens. What that book
tells is heard on the library, and `library.book` is the `<typeset-book>`, while one is open.

## What is read

- **The text:** headings, emphasis, quotations, verse, notes (opened where they are called),
  links, tables, numbered and nested lists, code in a block or a sentence, text struck through,
  pictures, SVG and MathML. Of a Word file, the pictures a browser can show (PNG, JPEG, GIF,
  WebP) but not its drawings, charts or equations; of a Markdown file, no pictures.
- **A publisher's design:** what its styles mean for the structure (alignment, indents, breaks,
  the space around things). The typeface, size and colours are the theme's.
- **Hyphenation** in English, German, French, Spanish, Italian, Portuguese, Dutch, Swedish,
  Danish, Norwegian, Finnish, Polish, Czech, Russian and Latin, by the language the book says it
  is in; one that says none is taken for English.

## What stays in the browser

Nothing about a reader is sent anywhere. In their own browser, under the address the reader is
served from:

- **with `remember`:** the place, highlights, bookmarks and settings, and the book, until they
  clear the site's data;
- **without it:** the book alone, so that a page opened again is quick. It is removed when
  another book is opened a day or more later.

Where a browser refuses storage, the book opens all the same, and with `remember` the console says
that nothing will be kept.

## Coming from epub.js

epub.js gives a page the parts of a reader; this is a reader, finished, that a page places
and moves. Turning, contents, find, highlights and type are in it, so most of the code around
a `rendition` has nothing to do here:

```html
<typeset-book id="book" src="/books/book.epub" remember></typeset-book>
<button id="back">Back</button> <button id="on">On</button> <progress id="read"></progress>

<script type="module">
  import 'typeset.js';
  const book = document.getElementById('book');
  document.getElementById('back').onclick = () => book.prev();
  document.getElementById('on').onclick = () => book.next();
  book.addEventListener('typeset-progress', e => (document.getElementById('read').value = e.detail.at));
</script>
```

| epub.js | Here |
| --- | --- |
| `ePub(url)`, `book.renderTo()`, `rendition.display()` | `<typeset-book src>`, or `open({ src })` over the window |
| `ePub(arrayBuffer)`, `requestHeaders` | `book.load(file)`, or `open({ src: file })`; fetched by the page, with any headers |
| `rendition.next()`, `prev()` | `book.next()`, `book.prev()`; the reader also turns by itself (keys, wheel, swipe, the page's edges) |
| `rendition.display(href)` | `book.goTo({ section: 3 })`, an entry of the contents, or `{ chapter: 3 }`; `start` for where it opens |
| `book.locations`, `percentageFromCfi()`, the `relocated` event | `typeset-progress`, whose `at` is from 0 to 1; nothing to generate first |
| a CFI kept to come back to | the `cfi` in `typeset-progress`, and `book.goTo({ cfi })` or `start`; or `remember`, and nothing to keep |
| `book.ready`, `displayed`, `displayerror` | `typeset-ready`, `typeset-error` |
| `book.loaded.metadata`, `coverUrl()` | `title`, in `typeset-ready`; covers are shown by `<typeset-open>` and `<typeset-library>` |
| `themes.register()`, `select()`, `fontSize()`, `font()` | `theme`, `book.setTheme()`; readers choose their own type in the reader |
| `annotations`, the `selected` event | the reader's own highlights and notes; or `typeset-select`, `book.highlight()` and `book.highlights()` |
| `book.navigation` | the reader's own contents; or `contents`, in `typeset-ready` |
| `book.spine`, `section.find()` | the reader's own Find; or `book.find()` |
| `resize()` | CSS on the element |
| `destroy()` | remove the element; `open()` returns `close()` |

What has no counterpart:

- **Hooks, `getContents()` and scripted content.** The book is read and set anew, not shown as a
  page: its scripts never run, and its styles are read for what they mean (emphasis,
  alignment, breaks), not applied.
- **Scrolled flow.** There are only pages. A book in fixed layout is read with its pictures and
  words following one another.
- **An unpacked book.** A book is one file. One at an address on another site needs that site to
  allow it (CORS).

## Samples

To publish a sample without the rest of the book, make an EPUB of those chapters only:
`cargo run -p typeset-ingest --example sample -- book.epub 1-3 sample.epub` in
[the repository](https://github.com/dmatthan/typeset.js).

## Security

The reader runs in a frame with its own content security policy: it loads nothing from
other origins except the book. The page and the frame post messages (`{ typeset: 1, type,
… }`) only to each other's origin, so other pages cannot read or control it.

## License

MIT
