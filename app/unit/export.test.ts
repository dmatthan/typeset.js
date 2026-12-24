/** Unit tests of the files that highlights are exported to: Markdown (reader/notesmd.ts) and W3C
 *  Web Annotations (reader/webanno.ts). */
import { expect, test, vi } from 'vitest';
import { keyIndexOf } from '../src/core/book';
import type { BookData } from '../src/core/types';
import type { Annotation } from '../src/reader/annotations';
import { notebookOf } from '../src/reader/notebook';
import { notesMarkdown } from '../src/reader/notesmd';
import { toWebAnno } from '../src/reader/webanno';

vi.useFakeTimers({ now: 1_700_000_200_000, toFake: ['Date'] });

const texts = ['Plain words -- of <b>it</b>.', 'Two lines.\nThe second.', '# not a heading', 'The last words.'];
const book = {
  id: 'b1',
  title: 'A Book -- <of> Notes',
  author: '# Ann',
  sections: [
    { k: 1, part: '', label: 'Chapter I', num: '1', title: 'The First', blocks: texts.slice(0, 2) },
    { k: 1, part: '', label: '', num: '2', title: '', blocks: texts.slice(2) },
  ].map((s, i) => ({ ...s, blocks: s.blocks.map((t, j) => ({ k: 0, key: `k${i}${j}`, t, r: [] })) })),
} as unknown as BookData;
const range = (key: string, t: string, s: number, e: number, pos?: number) => ({
  ...{ key, s, e, quote: t.slice(s, e), prefix: t.slice(0, s), suffix: t.slice(e), pos },
});
const own: Annotation[] = [
  {
    id: 'later',
    ranges: [range('k10', texts[2], 0, 15, 0.5), range('k11', texts[3], 0, 8)],
    color: 3,
    note: '1. a list, to Markdown\n\n> a quote',
    created: 1_700_000_000_000,
    updated: 1_700_000_100_000,
  },
  {
    id: 'plain',
    ranges: [range('k00', texts[0], 6, 18, 0)],
    color: 1,
    note: '',
    created: 1_700_000_000_000,
    updated: 1_700_000_000_000,
  },
  {
    id: 'lost',
    ranges: [range('gone', 'Gone.', 0, 5)],
    color: 1,
    note: 'x',
    created: 0,
    updated: 0,
    lost: true,
  },
];
const entries = notebookOf(book, keyIndexOf(book), own);

test('highlights are exported as Markdown', () => {
  expect(notesMarkdown(book, entries)).toMatchInlineSnapshot(`
    "# A Book -- <of> Notes

    \\# Ann

    ## Chapter I: The First

    > words -- of 

    ## Chapter 2

    > \\# not a heading
    >
    > The last

    \\1. a list, to Markdown

    \\> a quote
    "
  `);
});

test('highlights are exported as Web Annotations', () => {
  const cfis = [['epubcfi(/6/2!/4/2,/1:6,/1:18)'], [null, null]];
  expect(JSON.stringify(toWebAnno(book, entries, cfis), null, 1)).toMatchInlineSnapshot(`
    "{
     "@context": "http://www.w3.org/ns/anno.jsonld",
     "type": "AnnotationCollection",
     "label": "A Book -- <of> Notes",
     "generated": "2023-11-14T22:16:40.000Z",
     "total": 2,
     "first": {
      "type": "AnnotationPage",
      "items": [
       {
        "type": "Annotation",
        "id": "urn:typeset:note:plain",
        "created": "2023-11-14T22:13:20.000Z",
        "modified": "2023-11-14T22:13:20.000Z",
        "motivation": "highlighting",
        "target": {
         "source": "urn:typeset:book:b1",
         "selector": [
          {
           "type": "TextQuoteSelector",
           "exact": "words -- of ",
           "prefix": "Plain ",
           "suffix": "<b>it</b>."
          },
          {
           "type": "FragmentSelector",
           "conformsTo": "http://www.idpf.org/epub/linking/cfi/epub-cfi.html",
           "value": "epubcfi(/6/2!/4/2,/1:6,/1:18)"
          }
         ]
        }
       },
       {
        "type": "Annotation",
        "id": "urn:typeset:note:later",
        "created": "2023-11-14T22:13:20.000Z",
        "modified": "2023-11-14T22:15:00.000Z",
        "motivation": "commenting",
        "body": {
         "type": "TextualBody",
         "value": "1. a list, to Markdown\\n\\n> a quote",
         "format": "text/plain",
         "purpose": "commenting"
        },
        "target": [
         {
          "source": "urn:typeset:book:b1",
          "selector": [
           {
            "type": "TextQuoteSelector",
            "exact": "# not a heading"
           }
          ]
         },
         {
          "source": "urn:typeset:book:b1",
          "selector": [
           {
            "type": "TextQuoteSelector",
            "exact": "The last",
            "suffix": " words."
           }
          ]
         }
        ]
       }
      ]
     }
    }"
  `);
});
