/** What a reader's highlights are exported as: Markdown (reader/notesmd.ts) and W3C Web
 *  Annotations (reader/webanno.ts), to the letter: files people keep, and other tools read. */
import { expect, test, vi } from 'vitest';
import { keyIndexOf } from '../src/core/book';
import type { BookData } from '../src/core/types';
import type { Annotation } from '../src/reader/annotations';
import { notebookOf } from '../src/reader/notebook';
import { notesFile } from '../src/reader/notesfile';
import { notesMarkdown } from '../src/reader/notesmd';
import { toWebAnno } from '../src/reader/webanno';

vi.mock('../src/core/identity', () => ({ me: () => ({ id: 'r1', name: '' }) }));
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
const entries = notebookOf(book, keyIndexOf(book), own, ['k01', 'gone']);

test('highlights and marked paragraphs exported as Markdown', () => {
  expect(notesMarkdown(book, entries)).toMatchInlineSnapshot(`
    "<!-- typeset-notes/1 {"book":{"id":"b1","title":"A Book -\\u002d \\u003cof> Notes","author":"# Ann"},"from":{"id":"r1","name":""},"sent":1700000200000} -->
    # A Book -- <of> Notes

    \\# Ann

    ## Chapter I: The First

    > words -- of 
    <!-- at {"id":"plain","kind":"highlight","key":"k00","s":6,"e":18,"prefix":"Plain ","suffix":"\\u003cb>it\\u003c/b>.","pos":0,"color":1,"created":1700000000000,"updated":1700000000000} -->

    > Two lines.
    > The second.
    <!-- at {"id":"m:k01","kind":"mark","key":"k01","s":0,"e":22,"prefix":"","suffix":"","pos":0.25,"created":1700000200000,"updated":1700000200000} -->

    ## Chapter 2

    > \\# not a heading
    >
    > The last
    <!-- at {"id":"later","kind":"highlight","key":"k10","s":0,"e":15,"prefix":"","suffix":"","pos":0.5,"anchors":[{"key":"k10","s":0,"e":15,"quote":"# not a heading","prefix":"","suffix":"","pos":0.5},{"key":"k11","s":0,"e":8,"quote":"The last","prefix":"","suffix":" words.","pos":0.75}],"color":3,"created":1700000000000,"updated":1700000100000,"quote":"# not a heading"} -->

    \\1. a list, to Markdown

    \\> a quote
    "
  `);
});

test('and as Web Annotations', () => {
  const file = notesFile(
    book,
    entries.map(e => e.file),
  );
  expect(JSON.stringify(toWebAnno(file), null, 1)).toMatchInlineSnapshot(`
    "{
     "@context": "http://www.w3.org/ns/anno.jsonld",
     "type": "AnnotationCollection",
     "label": "A Book -- <of> Notes",
     "creator": {
      "type": "Person",
      "id": "urn:typeset:reader:r1"
     },
     "generated": "2023-11-14T22:16:40.000Z",
     "total": 3,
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
           "type": "urn:typeset:block",
           "block": "k00",
           "start": 6,
           "end": 18,
           "kind": "highlight",
           "colour": 1,
           "position": 0
          }
         ]
        }
       },
       {
        "type": "Annotation",
        "id": "urn:typeset:note:m:k01",
        "created": "2023-11-14T22:16:40.000Z",
        "modified": "2023-11-14T22:16:40.000Z",
        "motivation": "bookmarking",
        "target": {
         "source": "urn:typeset:book:b1",
         "selector": [
          {
           "type": "TextQuoteSelector",
           "exact": "Two lines.\\nThe second."
          },
          {
           "type": "urn:typeset:block",
           "block": "k01",
           "start": 0,
           "end": 22,
           "kind": "mark",
           "position": 0.25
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
           },
           {
            "type": "urn:typeset:block",
            "block": "k10",
            "start": 0,
            "end": 15,
            "kind": "highlight",
            "colour": 3,
            "position": 0.5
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
           },
           {
            "type": "urn:typeset:block",
            "block": "k11",
            "start": 0,
            "end": 8,
            "kind": "highlight",
            "colour": 3,
            "position": 0.75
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
