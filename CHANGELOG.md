# Changelog

Changes that affect sites using typeset.js and their users. Earlier and internal changes are in the
commit history.

## 0.5.2 (2026-12-25)

One correction, for Safari. After the update, run `npx typeset.js` again for the reader's folder.

### Fixed

- In Safari, a book below the window opens before the user scrolls to it, as in other browsers. Before,
  it was laid out once it was in view, or about ten seconds after it was loaded.

## 0.5.1 (2026-12-25)

Corrections to how books are laid out. Nothing in the package's attributes, events or methods has
changed. After the update, run `npx typeset.js` again for the reader's folder.

### Fixed

Importing:

- The caption of a table is shown. Its text was missing.
- An opening word of one letter is set in small capitals together with the next word, as in “I am”.

Typesetting:

- A picture is on the same page as its heading and its caption, and is scaled down if they need the
  room.
- The paragraphs of a quotation have the indents and spaces of the book's CSS. Without any, each
  paragraph after the first is indented. Before, nothing separated them.
- A paragraph with a negative `text-indent` has a hanging indent. Before, its first line began outside
  the column.
- The heading of a chapter that opens a part of the book no longer extends into the area of the
  running head.
- A table is laid out from right to left only if most of its cells begin with a word in a
  right-to-left script. Before, the first cell decided.

Reading:

- A change of the box's size or of the type keeps the reading position, and keeps a passage in view
  that `goTo()`, a search or a link went to.
- `paper` applies to a theme object that has no colours for the paper.
- The running head is hidden in a box that has room for five lines or fewer.

## 0.5.0 (2026-12-24)

### Upgrading from 0.4.0

All attributes, events and methods of 0.4.0 still work. After the update, run `npx typeset.js` again
for the reader's folder. These defaults and requirements have changed:

- **Size:** a `<typeset-book>` without a size in CSS is 500 by 650 px and centred. It used to have
  the width of its container and 70% of the window's height. For the earlier size, set
  `typeset-book { width: 100%; height: 70vh; }`.
- **Scrolling:** in its box, a book is no longer turned by the mouse wheel or by vertical swipes,
  which scroll the page. They still turn a book that fills the window.
- **Arrows:** page arrows are shown at every size and on touch screens. `off="arrows"` removes them.
- **Loading:** a book far down the page is fetched, and `typeset-ready` dispatched, when the user
  scrolls near it.
- **Notes:** a note is opened from the dot beside its line. The notes beside the text and their `;`
  key are removed.
- **Themes:** the reader's theme editor is removed, and themes that users made with it are no longer
  listed. `setTheme()` still accepts a theme object, whose fields are now documented in the
  package's README.
- **Held keys:** holding an arrow key turns one page. It used to scroll on through the book if the
  user had turned Less motion off.
- **Node.js:** `npx typeset.js` requires version 22 or later.

### Added

For your page:

- `next()` and `prev()` turn the page.
- `load(file)` and `open({ src: file })` open a `File`, `Blob` or `ArrayBuffer`.
- `find()` searches the book and returns the matches.
- Highlights can be read, added, changed, removed and restored: `highlight()`, `highlights()`,
  `changeHighlight()`, `removeHighlight()`, `setHighlights()`, and the events `typeset-select`,
  `typeset-highlights` and `typeset-press`.
- Attributes for the opening position and the initial appearance: `start`, `size`, `margins`,
  `line-spacing`, `columns`, `align` and `appearance`. Changing one of the appearance attributes,
  `theme` or `paper` updates the open book in place.
- `typeset-ready` includes the book's contents. `typeset-progress` includes the page, the number of
  pages, and the section.
- Positions as EPUB CFIs, in the events and in `goTo()` and `start`.
- `goTo()` also accepts a section, a search result or a highlight.
- `<typeset-open>` has a `close()` method. `<typeset-library>` has a `book` property, and takes
  `start`, `paper` and the appearance attributes.
- `typeset.js/react` adds the elements to React's JSX types.
- A guide for migrating from epub.js, in the package's README.

In the reader:

- Books whose spine is marked right to left turn in that direction.
- A highlight can extend over several paragraphs.
- Punctuation at the ends of justified lines hangs partly in the margin.
- Lists are nested and keep their numbers.
- Strikethrough and inline code are shown.
- Tables, images and links in Word files are shown.
- Fixed-layout EPUBs keep all of their pages, shown as reflowed text and images.

### Fixed

Importing:

- EPUB: short chapters, text beside images, SVG drawings, formulas, and notes in headings, verse,
  tables and at the end of a chapter are no longer lost. Older encodings and package files with
  prefixed elements are read.
- Word: text boxes, numbered characters and hidden text are handled. Markdown: nested lists, tables
  and the text of HTML are kept.
- Damaged, deeply nested or very large files no longer stop the reader. A file that unpacks to more
  than 1 GB is refused.

Typesetting:

- Letters that the bundled fonts lack, such as Hebrew, Arabic and Korean, are measured in the font
  that the browser uses for them.
- Words with an apostrophe or a note reference are hyphenated, and soft hyphens in the text are
  used.
- A line no longer begins with a dash.
- Very long words, paragraphs, tables and code blocks are laid out without errors or long delays.
- Wide tables fit the page, and headings stay with the text that follows them.

Reading:

- When the book's file has changed, `remember` restores the position, bookmarks and highlights by
  their text.
- A book opens in browsers that refuse storage. When the storage is full, or two tabs have the same
  book open, highlights are no longer lost.
- `Expand` fills the window from any part of a page, including inside an element with a `transform`.
- In Safari on an iPhone, the browser's bars take the colour of a book that fills the window.
- In the browsers inside other apps, a book is no longer laid out again when their toolbars slide.
- `typeset-error` is dispatched when the reader's folder is missing or incomplete.
- The language of the book is set for screen readers.
- `npx typeset.js` keeps other files in the folder that it updates.

### Performance

Measured in Chromium on a desktop computer, with the sample book of this repository:

| | 0.4.0 | 0.5.0 |
| --- | --- | --- |
| first visit, until the text is shown | 760 ms | 440 ms |
| first visit at 10 Mbit/s | 4.5 s | 2.1 s |
| first visit, compressed download | 3.4 MB | 1.9 MB |
| change of type size | 113 ms | 55 ms |
