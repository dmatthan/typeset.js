# Test fixtures

The files that the tests and benchmarks read. They are in the public domain, or made for this
repository.

## Published books

| File | Book | Edition |
|---|---|---|
| `artofwar.epub` | Sun Tzu, *The Art of War* (tr. Lionel Giles) | [Standard Ebooks](https://standardebooks.org/ebooks/sun-tzu/the-art-of-war/lionel-giles): public domain in the USA; Standard Ebooks' own work CC0 |
| `beagle.epub` | Charles Darwin, *The Voyage of the Beagle* | [Project Gutenberg 944](https://www.gutenberg.org/ebooks/944): public domain in the USA |
| `gibbon1.epub` | Edward Gibbon, *The History of the Decline and Fall of the Roman Empire*, volume 1 | [Project Gutenberg 731](https://www.gutenberg.org/ebooks/731): public domain in the USA |
| `middlemarch.epub` | George Eliot, *Middlemarch* | [Project Gutenberg 145](https://www.gutenberg.org/ebooks/145): public domain in the USA |
| `thursday.epub` | G. K. Chesterton, *The Man Who Was Thursday* | [Project Gutenberg 1695](https://www.gutenberg.org/ebooks/1695): public domain in the USA |

The files of Project Gutenberg contain its licence and are kept as they were downloaded.

## Files made for the tests

Each is written by the script named here:

- `manuscript.docx`, `manuscript.md`: `manuscript.py`, a short manuscript with headings, footnotes
  and scene breaks.
- `original.epub`: `original.py`, a book with the styles of a small press.
- `rich.epub`: `rich.py`, a genealogy drawn as a table, a figure in SVG and a formula in MathML,
  which the reader keeps as rich blocks.
- `tables.epub`: `tables.py`, wide tables and preformatted text.
- `word.docx`: `word.py`, a table, a picture and links.
- `unusual.py` writes EPUBs of less common kinds, such as right to left, with vertical text, with
  copy protection or with fixed pages. They are for trying in the reader. The tests make smaller
  ones of their own.
