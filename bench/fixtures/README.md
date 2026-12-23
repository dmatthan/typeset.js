# Test fixtures

The files the tests and benchmarks read. Every one is in the public domain or made here.

## Books, as their publishers made them

| File | Book | Edition |
|---|---|---|
| `artofwar.epub` | Sun Tzu, *The Art of War* (tr. Lionel Giles) | [Standard Ebooks](https://standardebooks.org/ebooks/sun-tzu/the-art-of-war/lionel-giles): public domain in the USA; Standard Ebooks' own work CC0 |
| `beagle.epub` | Charles Darwin, *The Voyage of the Beagle* | [Project Gutenberg 944](https://www.gutenberg.org/ebooks/944): public domain in the USA |
| `gibbon1.epub` | Edward Gibbon, *The History of the Decline and Fall of the Roman Empire*, volume 1 | [Project Gutenberg 731](https://www.gutenberg.org/ebooks/731): public domain in the USA |
| `middlemarch.epub` | George Eliot, *Middlemarch* | [Project Gutenberg 145](https://www.gutenberg.org/ebooks/145): public domain in the USA |
| `thursday.epub` | G. K. Chesterton, *The Man Who Was Thursday* | [Project Gutenberg 1695](https://www.gutenberg.org/ebooks/1695): public domain in the USA |

Project Gutenberg's files carry its licence inside them, and are kept as they were
downloaded.

## Files made here

Each is written by the script beside it, which says what it holds:

- `manuscript.docx`, `manuscript.md`: `manuscript.py`, a short manuscript as a writer sends it.
- `original.epub`: `original.py`, a book styled as a small press styles one.
- `rich.epub`: `rich.py`, what the press cannot set from text (a table drawn as a tree, SVG, MathML).
- `tables.epub`: `tables.py`, hard tables and preformatted text.
- `word.docx`: `word.py`, a Word file's table, picture and links.
- `unusual.py` writes, when run, the EPUBs a reader meets less often (right to left, vertical,
  locked by a shop, fixed pages); the tests that need them make them.
