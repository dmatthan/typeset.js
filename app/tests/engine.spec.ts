import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// The engine as the web build has it (WebAssembly, 32 bits), without a page: what differs
// there from the native build, which the crates' own tests run.
const file = (path: string) => new Uint8Array(readFileSync(new URL('../../' + path, import.meta.url)));

test('every word is measured at its own width, however many a book has', async () => {
  const { initSync, Engine } = await import('../src/core/pkg/typeset_wasm.js');
  initSync({ module: file('app/src/core/pkg/typeset_wasm_bg.wasm') });
  const engine = new Engine();
  engine.addFont('Literata', file('assets/fonts/Literata.ttf'));
  // a long novel's words, and their beginnings and ends (what the line breaker measures)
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
  // measured in one go, with what a whole book keeps, and a few at a time
  const together = widths(all);
  const apart = Array.from({ length: Math.ceil(all.length / 1000) }, (_, i) =>
    widths(all.slice(i * 1000, (i + 1) * 1000)),
  ).flat();
  expect(all.filter((_, i) => together[i] !== apart[i])).toEqual([]);
});
