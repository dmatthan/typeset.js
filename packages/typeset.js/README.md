# typeset.js

A malleable e-reader for any web page: EPUB, Word (`.docx`) and Markdown files are typeset into a reflowable reader view, accessible from your domain. Set custom flags and embed it any way you want. Enable what features you need. Supports highlights, bookmarks, Ctrl-F find and beautiful themes out of the box.

Demo: [volumen.page](https://volumen.page)

## Install

```sh
npm install typeset.js
npx typeset.js public/typeset
```

The second command copies the reader, a folder of static files, into your site. Its argument is the
destination, `public/typeset` by default, which must be inside a folder that your site serves as it
is (`public/` in Vite, Next.js and Astro, `static/` in SvelteKit). The destination must be new,
empty or an earlier copy of the reader. Run the command again after updating the package: it
replaces the reader's files and keeps any others in the folder. It requires Node 22 or later.

To install without npm, download `typeset.js.zip` from a
[release](https://github.com/dmatthan/typeset.js/releases) and unzip it into the folder your site is
served from. It contains the `typeset` folder. The [guide](https://volumen.page/guide) describes
each step.

## Usage

```html
<script type="module" src="/typeset/typeset.js"></script>

<typeset-book src="/books/book.epub"></typeset-book>
```

The script defines three elements:

| Element | |
| --- | --- |
| [`<typeset-book>`](#typeset-book) | a book in a box on the page |
| [`<typeset-open>`](#typeset-open-and-open) | a button, a link or the book's cover, which opens a book over the whole window |
| [`<typeset-library>`](#typeset-library) | covers for a list of books, each of which opens in place |

### With a bundler

Import the package instead of adding the script:

```js
import 'typeset.js';
```

It loads the reader from `/typeset/`. If the folder is served from another path, pass that path to
`serveFrom()` before any book is shown:

```js
import { serveFrom } from 'typeset.js';

serveFrom('/static/reader/');
```

The package can also be imported during server-side rendering (Next.js, Astro, SvelteKit). The
elements are defined only in the browser.

### Serving the folder

The reader runs in an iframe with its own content security policy, so its folder is served
separately from your bundle. Copy the folder in your package scripts, so that it always matches the
installed version, and leave it out of version control:

```json
"dev": "typeset.js public/typeset && vite",
"build": "typeset.js public/typeset && vite build"
```

- **Compression.** Serve the folder's `.wasm` and `.ttf` files compressed, as most hosts do. This
  reduces the download for the first book by more than half. nginx compresses only HTML by default:
  `gzip on; gzip_types application/wasm font/ttf text/javascript text/css;`
- **Framing.** If your site sends `X-Frame-Options: DENY` or `frame-ancestors 'none'`, allow your
  own pages to frame the reader (`SAMEORIGIN` or `frame-ancestors 'self'`).
- **Errors.** If the reader is not found, the element dispatches `typeset-error` and logs the path
  it tried to the console.

### Frameworks

**Vite.** If your site has a `base`, include it in the path:

```js
import { serveFrom } from 'typeset.js';
serveFrom(import.meta.env.BASE_URL + 'typeset/');
```

**React and Next.js.** Import `typeset.js/react`, which is the same package with the elements added
to TypeScript's JSX types. In Next.js, use the elements in a client component. Add event listeners
through a ref, because React does not attach `on…` handlers to an element that the server rendered.
With a `basePath`, call `serveFrom('/base/typeset/')` and include the base in `src`.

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

**Astro.** Import the package in a `<script>` without attributes, which Astro bundles:

```astro
<typeset-book src="/books/book.epub"></typeset-book>
<script>
  import 'typeset.js';
</script>
```

**SvelteKit.** Copy the folder to `static/typeset`. If you set `paths.base`, build the URLs with
`asset`:

```svelte
<script>
  import { asset } from '$app/paths';
  import { serveFrom } from 'typeset.js';
  serveFrom(asset('/typeset/'));
</script>
<typeset-book src={asset('/books/book.epub')}></typeset-book>
```

### TypeScript

The package includes types for the elements, their events and the options of `open()`.
`document.querySelector('typeset-book')` returns a `TypesetBook`.

```ts
import { open } from 'typeset.js';

const { book } = open({ src: '/books/book.epub', endHref: '/shop' });
book.addEventListener('typeset-progress', e => console.log(e.detail.at));
```

## `<typeset-book>`

```html
<typeset-book src="/books/book.epub" chapters="3" theme="linen"
  end-href="/shop" end-label="Buy the book"></typeset-book>
```

### Size

The default size is 500 by 650 px, or less in a narrow container or a low window, centred in the
container. With `columns="2"` or `columns="3"` the default width is 1000 or 1500 px. Any other size
is set in CSS, and the book is laid out to fit it, in one page or two:

```css
typeset-book { width: 100%; height: 80vh; }      /* the width of the container */
typeset-book { width: 320px; height: 480px; }    /* a sidebar */
typeset-book { margin-inline: 0; }               /* at the start of the container, not centred */
```

A CSS reset that clears the margins of every element also removes the centring. To restore it, set
`typeset-book { margin-inline: auto; }`.

The element has rounded corners and a 1 px outline in the page's text colour. Set `border-radius`
and `box-shadow` to change them.

On a touch screen the box keeps its height while the toolbars of an in-app browser slide in and out.
It is resized when the device is rotated or the page is zoomed.

### Attributes

| Attribute | |
| --- | --- |
| `src` | URL of the book: EPUB, Word (`.docx`), Markdown (`.md` or `.markdown`) or plain text. A URL on another origin must use HTTPS and allow your site through CORS |
| `chapters` | shows only these chapters: `3` or `1-3`. `start`, `goTo()` and the events then count from the first of them |
| `start` | where the book opens: `text` (the first chapter, after the title page), a chapter number, or an EPUB CFI, `epubcfi(…)`. A position saved by `remember` takes precedence |
| `theme` | `book` (default), `slate`, `linen`, `clear`, `warm` or `open` |
| `paper` | background colour: an opaque CSS colour, or `page` for the background behind the element. Text colours adapt to it, and it takes precedence over `appearance`. Default: the theme's own |
| `size` | type size, in steps from the default: `-6` to `6` |
| `margins` | page margins, in steps from the default: `-10` (narrowest) to `10` (widest) |
| `line-spacing` | line height as a multiple of the type size: `1` to `2` |
| `columns` | `1`, `2` or `3`. Default: one or two, depending on the width |
| `align` | `justify` or `start`. Default: the theme's own |
| `appearance` | `light` or `dark`. Default: the system setting |
| `back` | shows a Back button. With a URL, the button opens it in the page's window; without a value, it goes back in the page's history |
| `end-href`, `end-label` | a link after the last page: its URL, and its text (`Continue reading` by default, at most 60 characters) |
| `remember` | saves the reading position, highlights, bookmarks and settings in the browser. They carry over when the book's file changes |
| `ui` | how much of the reader's interface is shown: `full` (default), `minimal` (title and page number) or `none`. `full` adds the Back button if set, a bookmark button, Expand, page arrows, and a menu with contents, find, and type and theme settings. With `minimal` or `none`, keyboard shortcuts are limited to turning pages and closing the book |
| `off` | features to remove, separated by spaces: `contents`, `settings`, `find`, `highlights` (including bookmarks), `links`, `arrows`. Their buttons, keys and Help entries are removed; the methods below still work |
| `title` | accessible name of the iframe, such as the book's title. Default: `A book` |

An invalid value is ignored, and a console warning lists the valid ones.

`theme`, `paper`, `size`, `margins`, `line-spacing`, `columns`, `align` and `appearance` set the
initial appearance. The user can change it in the reader, and their changes take precedence while
the page is open, and on later visits with `remember`. When your page changes one of these
attributes, the open book is updated in place and keeps its position. `title` can also be changed in
place. Changing any other attribute opens the book again, with a new `typeset-ready` event; without
`remember`, the position and highlights are lost.

When the book fills the window on a computer or tablet, the default type size is three steps larger
than in the box.

The iframe is loaded lazily: a book far down the page is fetched, and `typeset-ready` dispatched,
when the user scrolls near it.

### Events

The events bubble.

| Event | Dispatched when | `detail` |
| --- | --- | --- |
| `typeset-ready` | the book is open | `title`; `chapters`, the number of chapters; `contents`, a list of `{ section, chapter, title }` |
| `typeset-progress` | the page in view has changed | `at`, from 0 to 1; `page` and `pages`, which depend on the type size and the box; `section`, `chapter`, `title` and `cfi` of the page |
| `typeset-end` | the last page is reached for the first time | |
| `typeset-select` | the text selection has changed | `text`, empty when the selection is cleared; `section`, `chapter`, `title` and `cfi` |
| `typeset-highlights` | a highlight is added, changed or removed, by the user or by your code | `highlights`, the full list |
| `typeset-press` | the user clicks or taps a highlight | the highlight |
| `typeset-place` | the book is expanded or collapsed | `place`: `window` or `box` |
| `typeset-back` | the user presses Back, and `back` has no URL. Call `preventDefault()` to handle it yourself | |
| `typeset-error` | the book cannot be opened, or the reader is not found | `message` |

In every `detail`, `section` is the number of an entry in the book's contents and `chapter` its
number among the chapters, both counted from 1. `chapter` is `null` for an entry that is not a
chapter, such as a preface. All of `section`, `chapter` and `title` are `null` on the title page and
the closing page.

### Methods

| Method | |
| --- | --- |
| `load(file, name)` | opens a `File`, `Blob` or `ArrayBuffer` in place of `src` |
| `next()`, `prev()` | turn to the next or previous page, or pair of pages |
| `goTo(target)` | goes to a place in the book ([below](#navigation)) |
| `setTheme(theme)` | sets a theme by name, or a [custom theme](#custom-themes). It replaces the user's choice |
| `expand()`, `collapse()` | fill the window with the book, and return it to its box |
| `find(query)` | searches the book and marks the matches ([below](#search)) |
| `highlight({ color, note })` | highlights the selected text; resolves to the highlight, or `null` if nothing is selected ([below](#highlights)) |
| `highlights()` | resolves to the list of highlights |
| `changeHighlight(id, { color, note })` | resolves to the changed highlight, or `null` if there is none with that id |
| `removeHighlight(id)` | removes a highlight |
| `setHighlights(list)` | replaces all highlights with those in `list`; resolves to the resulting list |

`find()` and the highlight methods return promises. `load()`, `expand()` and `collapse()` can be
called at any time. The others need an open book: before `typeset-ready` they throw or, if they
return a promise, reject.

#### Opening a file

`load()` opens a book that your page already has: a file chosen by the user, or one that you
generated or fetched yourself, for instance with authentication headers.

```js
input.onchange = () => book.load(input.files[0]);
```

A `Blob` or an `ArrayBuffer` takes a file name as the second argument, as in
`book.load(blob, 'notes.md')`; a name ending in `.md` or `.markdown` identifies Markdown. The file
is passed to the reader's iframe and is [stored](#storage) in the browser like any other book. With
`remember`, a file is recognised by its content, whatever its name.

#### Navigation

| Target | |
| --- | --- |
| `{ chapter: 3 }` | a chapter, counted from 1 |
| `{ section: 1 }` | an entry of the contents, counted from 1 |
| `{ at: 0.5 }` | a fraction of the book, as in `typeset-progress` |
| `{ cfi: 'epubcfi(…)' }` | an EPUB CFI |
| `{ result: 1 }` | a match of the last `find()` |
| `{ highlight: id }` | a highlight |

An entry of `contents`, a search result or a highlight can be passed to `goTo()` as it is.

An [EPUB CFI](https://idpf.org/epub/linking/cfi/), such as `epubcfi(/6/4!/4/10/3:10)`, identifies a
position or a range in an EPUB independently of the type size and the window. Save one to return to
the same place later; for a range, `goTo()` goes to its start. CFIs from epub.js and other readers
are accepted. A CFI that points to content the reader omits, such as a printed table of contents or
a page number, resolves to the text after it. For Word, Markdown and plain text, `cfi` is `null`.

#### Custom themes

`setTheme()` accepts a theme of your own as an object. It takes the place of Book in the reader's
list of themes.

```js
book.setTheme({
  format: 'typeset-theme/1',
  name: 'Harbour',
  font: { family: 'Charis' },
  layout: { size: 17, lineSpacing: 1.55, justify: false },
  light: { paper: '#eef2f4', ink: '#1d2b33', accent: '#2f6f8f' },
  dark: { paper: '#1b2328', ink: '#d3dde3', accent: '#7fb6d1' },
});
```

Every field except `format` is optional:

| Field | |
| --- | --- |
| `name` | the name shown in the list, at most 40 characters |
| `font.family` | `Literata` (default), `Newsreader`, `Charis`, `Fraunces`, `Inter`, `Nunito Sans` or `JetBrains Mono` |
| `font.fallback` | `serif` or `sans`: the kind of font used for characters that the family does not have. Default: the kind of the family |
| `font.weight` | weight of the text: `200` to `800`. Default: `400` |
| `font.boldWeight` | weight of bold text and headings, at least 100 more than `weight`. Default: 250 more |
| `font.boldTextWeight` | weight of the text when the user turns on Bold text. Default: 100 more than `weight` |
| `font.axes` | other axes of a variable font, such as `{ SOFT: 50 }` for Fraunces |
| `layout.size` | type size in px, `12` to `22`. Default: `13`. The user's size steps are counted from it |
| `layout.lineSpacing` | line height as a multiple of the type size: `1` to `2`. Default: `1.2` |
| `layout.characterSpacing`, `layout.wordSpacing` | added to letters (`-10` to `10`) and to word spaces (`-50` to `50`), in percent of the type size. Default: `0` |
| `layout.margins` | page margins in steps: `-10` (narrowest) to `10` (widest). Default: `0` |
| `layout.justify`, `layout.hyphenate` | `true` (default) or `false` |
| `layout.boldText` | `true` to turn on Bold text. Default: `false` |
| `light`, `dark` | hex colours for the `paper`, the `ink` and the `accent`. Default: those of Book, on the element's `paper` if it is set |

The lightness of an ink is changed if its contrast with the paper is below 7:1, and that of an accent
if it is below 3.2:1.

#### Search

```js
const { total, results } = await book.find('virtue');
book.goTo(results[0]);
```

`total` is the number of matches, and `results` has the first 1000. Each result has `result` (its
number, from 1), the matched text `match`, some text `before` and `after` it, and its `section`,
`chapter` and `title`. `book.find('')` removes the marks.

#### Highlights

A highlight has these fields:

| Field | |
| --- | --- |
| `highlight` | its id |
| `text` | the highlighted text |
| `before`, `after` | a few words of context |
| `color` | `yellow` (default), `green`, `blue` or `pink` |
| `note` | the user's note |
| `section`, `chapter`, `title`, `cfi` | its position |

Highlights are saved in the browser with `remember`, and otherwise last until the page is closed. To
store them yourself, save the list from each `typeset-highlights` event, and restore it when the
book is ready:

```js
book.addEventListener('typeset-highlights', e => save(e.detail.highlights));
book.addEventListener('typeset-ready', async () => book.setHighlights(await load()));
```

`setHighlights()` places each highlight by its `cfi`, or by its text if the book has changed or has
no CFIs. A short text that occurs more than once also needs `before` or `after`. A highlight whose
text is not in the book stays in the list with `section` set to `null`, so that it is not lost when
the list is saved again. To highlight a search result, pass `{ ...result, text: result.match }`.

A new highlight that overlaps others is merged with them, including their notes.

### Turning pages and filling the window

In its box, a book is turned with the arrows at the foot, a click or tap near its left or right
edge, a horizontal swipe or trackpad scroll, and the keyboard. The mouse wheel and vertical swipes
scroll the page around the box. When the book fills the window or the screen, the wheel and vertical
swipes turn its pages.

**Expand**, at the bottom left, fills the browser window with the book. The page behind it keeps its
scroll position. The button then becomes **Full screen**, where the browser allows full screen in an
iframe (not on an iPhone). **×**, at the top left, returns the book to its box from either; Escape
goes back one step; and the browser's Back button returns to the page.

## `<typeset-open>` and `open()`

`<typeset-open>` opens a book over the whole window when the user clicks its content:

```html
<typeset-open src="/books/book.epub"><button>Read the book</button></typeset-open>
```

The content can be any element. If it is a link, for example to the file for browsers without
JavaScript, a click opens the book, and a click with Ctrl, Cmd or Shift follows the link.

Without content, the element shows the book's cover: the image in its `cover` attribute, or the
cover read from the EPUB file. `title` sets the cover's label, and `typeset-open::part(cover)` its
style, such as its width.

The element takes the attributes of `<typeset-book>` except `back`. Changes to `theme`, `paper`,
`size`, `margins`, `line-spacing`, `columns`, `align` and `appearance` are applied to the open book;
changes to `src` and the others, to the next one it opens.

| Member | |
| --- | --- |
| `open()`, `close()` | open and close the book |
| `book` | the open `<typeset-book>`, or `null`. It dispatches the reading events |
| `typeset-open`, `typeset-close` | events dispatched when the book opens and closes. The `detail` of `typeset-open` has the `book` |

× and the browser's Back button close the book and return to the page as it was. With `ui="minimal"`
or `ui="none"` there is no ×: the user closes the book with Escape or Back, or your code calls
`close()`. One book fills the window at a time: opening another closes the first.

The function `open(options, onclose)` does the same from a script:

```js
const reading = open({ src: '/books/book.epub', chapters: '3' }, () => console.log('closed'));
reading.book;    // the <typeset-book>
reading.close();
```

The options are the attributes of `<typeset-book>`, except `back`, in camelCase. `src` is a URL or a
file: `open({ src: file })`, or `open({ src: blob, name: 'book.epub' })`.

## `<typeset-library>`

Shows the books in a JSON list as a grid of covers. A click opens a book in place of the grid, with
an **All books** button that returns to it.

```html
<typeset-library src="/books.json"></typeset-library>
```

```json
[
  {
    "title": "Meditations",
    "author": "Marcus Aurelius",
    "src": "/books/meditations.epub",
    "cover": "/covers/meditations.jpg"
  }
]
```

The list is an array, or an object with the array in `books`. Relative URLs in it are resolved
against the page. Without `cover`, an EPUB's own cover is read from the file, using range requests
if the server supports them; a book without a cover shows its title.

The element takes `remember`, `start`, `ui`, `off`, `theme`, `paper`, `size`, `margins`,
`line-spacing`, `columns`, `align` and `appearance`, and applies them to each book it opens. The
open book's events bubble to the library, and `library.book` is its `<typeset-book>`, or `null`. If
the list cannot be read, the library shows a message and dispatches `typeset-error`.

## Supported formats

- **Files:** EPUB 2 and 3, Word (`.docx`), Markdown and plain text. Files with copy protection (DRM)
  cannot be opened.
- **Content:** headings, emphasis, strikethrough, quotations, verse, footnotes and endnotes (opened
  at their reference), links, tables, lists, code, images, SVG and MathML. Of the images in a Word
  file, PNG, JPEG, GIF and WebP are shown; drawings, charts and equations are not. Images in
  Markdown are not shown.
- **Publisher styles:** used for structure (alignment, indents, breaks and spacing). The typeface,
  type size and colours come from the theme.
- **Direction:** an EPUB whose spine has `page-progression-direction="rtl"` turns from right to
  left.
- **Hyphenation:** English, German, French, Spanish, Italian, Portuguese, Dutch, Swedish, Danish,
  Norwegian, Finnish, Polish, Czech, Russian and Latin, according to the language set in the book. A
  book without a language is treated as English.

## Storage

Reading state is stored in the user's browser, under the origin the reader is served from:

- **With `remember`:** the position, highlights, bookmarks, settings and the book itself, until the
  user clears the site's data.
- **Without `remember`:** a copy of the book, which makes it faster to open again. It is removed
  when another book is opened a day or more later.

If the browser refuses storage, the book still opens. With `remember`, a console warning then says
that nothing is saved.

## Security

The reader runs in an iframe with its own content security policy, which limits scripts, styles,
fonts and images to the origin that serves the reader. Only the book can be fetched from another
origin. Scripts in a book are not run. The page and the iframe communicate with `postMessage`
(`{ typeset: 1, type, … }`), and each accepts messages only from the other's window and origin.

## Migrating from epub.js

epub.js renders a book, and you build the reader around it. typeset.js is a reader that your page
embeds and controls: page turning, contents, search, highlights and type settings are part of it. A
page with its own buttons and progress bar looks like this:

```html
<typeset-book id="book" src="/books/book.epub" remember></typeset-book>
<button id="previous">Previous</button> <button id="next">Next</button> <progress id="read"></progress>

<script type="module">
  import 'typeset.js';
  const book = document.getElementById('book');
  document.getElementById('previous').onclick = () => book.prev();
  document.getElementById('next').onclick = () => book.next();
  book.addEventListener('typeset-progress', e => (document.getElementById('read').value = e.detail.at));
</script>
```

| epub.js | typeset.js |
| --- | --- |
| `ePub(url)`, `book.renderTo()`, `rendition.display()` | `<typeset-book src>`, or `open({ src })` for the whole window |
| `ePub(arrayBuffer)`, `requestHeaders` | `book.load(file)`, or `open({ src: file })`, with a file your page fetched |
| `rendition.next()`, `prev()` | `book.next()`, `book.prev()`. Keys, wheel, swipes and clicks at the page's edges are built in |
| `rendition.display(href)` | `book.goTo({ section: 3 })` or `{ chapter: 3 }`; `start` for the opening position |
| `book.locations`, `percentageFromCfi()`, the `relocated` event | `at` in `typeset-progress`, without generating locations first |
| a saved CFI | `cfi` in `typeset-progress`, with `book.goTo({ cfi })` or `start`; or `remember` |
| `book.ready`, `displayed`, `displayerror` | `typeset-ready`, `typeset-error` |
| `book.loaded.metadata`, `coverUrl()` | `title` in `typeset-ready`; `<typeset-open>` and `<typeset-library>` show covers |
| `themes.register()`, `select()`, `fontSize()`, `font()` | `theme`, `size`, `book.setTheme()`; the user can change them in the reader |
| `annotations`, the `selected` event | built-in highlights and notes; `typeset-select`, `book.highlight()`, `book.highlights()` |
| `book.navigation` | built-in contents; `contents` in `typeset-ready` |
| `book.spine`, `section.find()` | built-in search; `book.find()` |
| `resize()` | CSS on the element |
| `destroy()` | remove the element, or call the `close()` that `open()` returns |

Not supported:

- **Hooks, `getContents()` and scripted content.** The text is extracted from the book and laid out
  by the reader; the book's own documents are not loaded.
- **Scrolled layout.** Books are paginated. A fixed-layout book is reflowed, with its images and
  text in sequence.
- **Unpacked books.** A book must be a single file.

## Publishing a sample

`chapters` limits what the reader shows, but the whole file can still be downloaded. To publish part
of a book, make an EPUB of those chapters with an EPUB editor, such as
[Sigil](https://sigil-ebook.com) or the one in [Calibre](https://calibre-ebook.com).

## License

MIT
