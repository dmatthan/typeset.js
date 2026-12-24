import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Tests the WebAssembly build of the engine, for what can differ from the native build that the
// tests of the crates run. It needs scripts/build-wasm.sh to have been run.
const file = (path: string) => new Uint8Array(readFileSync(new URL('../../' + path, import.meta.url)));

test("a word has the same width measured with a whole book's words or with a few", { timeout: 60_000 }, async () => {
  const { initSync, Engine } = await import('../src/core/pkg/typeset_wasm.js');
  initSync({ module: file('app/src/core/pkg/typeset_wasm_bg.wasm') });
  const engine = new Engine();
  engine.addFont('Literata', file('assets/fonts/Literata.ttf'));
  // The words of a long novel, with every beginning and end of each, which the line breaker
  // measures.
  const book = JSON.parse(engine.bookJson(engine.import(file('bench/fixtures/middlemarch.epub'), 'm.epub'))!);
  const pieces = new Set<string>();
  for (const block of book.sections.flatMap((s: any) => s.blocks))
    for (const word of ((block.t ?? '') as string).split(/\s+/))
      for (let i = 1; i <= word.length; i++) pieces.add(word.slice(0, i)).add(word.slice(-i));
  const all = [...pieces];
  expect(all.length).toBeGreaterThan(100_000);
  const params = JSON.parse(
    readFileSync(new URL('../../crates/engine/tests/layout-params.json', import.meta.url), 'utf8'),
  );
  const widths = (words: string[]) => {
    const w = engine.probe(JSON.stringify({ ...params, font: ['Literata'] }), words);
    return words.map((_, i) => w[i * 3]);
  };
  // Measures all of them in one call, for which the engine keeps the widths of a whole book, and
  // then 1000 at a time.
  const together = widths(all);
  const apart = Array.from({ length: Math.ceil(all.length / 1000) }, (_, i) =>
    widths(all.slice(i * 1000, (i + 1) * 1000)),
  ).flat();
  expect(all.filter((_, i) => together[i] !== apart[i])).toEqual([]);
});

test('find ignores accents, ligatures, width and case as the browser does', async () => {
  const { initSync, Engine } = await import('../src/core/pkg/typeset_wasm.js');
  initSync({ module: file('app/src/core/pkg/typeset_wasm_bg.wasm') });
  const engine = new Engine();
  const text = 'A naïve ﬁne Çédille.\n\nἘν ἀρχῇ ἦν ὁ λόγος.\n\nＷｉｄｅ and 한글, Straße.';
  const id = engine.import(new TextEncoder().encode(text), 'a.txt');
  // The engine returns the number of matches, the phrase, and (section, block, start, end) for each
  // match.
  const found = (q: string) => {
    const hits = [...engine.find(id, q, 10)!];
    return { times: hits[0], block: hits[3], at: hits.slice(4, 6) };
  };
  expect(found('naive')).toEqual({ times: 1, block: 0, at: [2, 7] });
  expect(found('fine cedille')).toEqual({ times: 1, block: 0, at: [8, 19] });
  expect(found('ἀρχη')).toEqual({ times: 1, block: 1, at: [3, 7] });
  expect(found('WIDE')).toEqual({ times: 1, block: 2, at: [0, 4] });
  expect(found('한글')).toEqual({ times: 1, block: 2, at: [9, 11] });
  expect(found('strasse')).toEqual({ times: 1, block: 2, at: [13, 19] });
});
