/** The engine, in a Web Worker: WebAssembly, asked by message. It keeps nothing: a book it is
 *  asked about and does not have, it asks the page for (web.ts). */
/// <reference lib="webworker" />
import init, { Engine, bookId, catchPanics, lastPanic, importerVersion } from './pkg/typeset_wasm.js';
import wasmUrl from './pkg/typeset_wasm_bg.wasm?url';
import type { LayoutParams, NoteAnchor, Place, Read, WorkerOps } from './types';
import type { FontFile } from './fonts';
import { at } from './root';
import { ruler } from './ruler';

let eng: Engine;
let wasm: { memory: WebAssembly.Memory };
const ready = (async () => {
  wasm = await init({ module_or_path: wasmUrl });
  catchPanics();
  eng = new Engine();
  eng.setRuler(ruler);
})();

/** The typefaces a layout is measured with, each fetched the first time one asks for it; one that
 *  does not come fails that layout, and the next asks again. */
const typefaces = (files: FontFile[]) => Promise.all(files.map(f => typeface(...f)));
const loading = new Map<string, Promise<void>>();
function typeface(name: string, file: string): Promise<void> {
  let p = loading.get(file);
  if (!p) {
    p = (async () => {
      await ready;
      const got = await fetch(at('fonts/' + file), { cache: 'force-cache' })
        .then(x => (x.ok ? x.arrayBuffer() : null))
        .catch(() => null);
      if (!got) throw new Error(`the typeface ${name.split('~')[0]} could not be fetched`);
      eng.addFont(name, new Uint8Array(got));
    })();
    p.catch(() => loading.delete(file));
    loading.set(file, p);
  }
  return p;
}
/** A book's hyphenation patterns, fetched the first time a layout of it asks; if they do
 *  not come, that layout goes without and the next asks again. */
const hyph = new Map<string, Promise<void>>();
function patterns(id: string): Promise<void> {
  const code = eng.patternsWanted(id);
  if (!code) return Promise.resolve();
  let p = hyph.get(code);
  if (!p) {
    p = fetch(at(`hyph/${code}.bin`), { cache: 'force-cache' })
      .then(r => {
        if (!r.ok) throw new Error(String(r.status));
        return r.arrayBuffer();
      })
      .then(b => eng.addPatterns(code, new Uint8Array(b)))
      .catch(() => {
        hyph.delete(code);
      });
    hyph.set(code, p);
  }
  return p;
}

/** Thrown for a book the engine does not have: the page gives it, and asks again. */
class Lacking {
  constructor(readonly id: string) {}
}
async function ensure(id: string) {
  await ready;
  if (!eng.has(id)) throw new Lacking(id);
}

const ops = {
  /** Reads a file (in a worker of its own, ended once it has given the book: see web.ts); one
   *  whose book is among those it `has` is not read again, and its id is given. */
  async read(bytes: Uint8Array, name: string, chapters?: [number, number], has: string[] = []): Promise<Read | string> {
    await ready;
    if (has.length) {
      const known = bookId(bytes, ...(chapters ?? []));
      if (has.includes(known)) return known;
    }
    // (an extract of some chapters, for a page: typeset.js)
    const id = chapters ? eng.import_chapters(bytes, name, chapters[0], chapters[1]) : eng.import(bytes, name);
    const images = Array.from({ length: eng.imageCount(id) }, (_, i) => {
      const bytes = eng.imageBytes(id, i),
        mime = eng.imageMime(id, i);
      return bytes && mime ? { mime, bytes } : null;
    });
    return { kept: { id, importer: importerVersion() }, saved: eng.save(id)!, images };
  },
  async take(saved: Uint8Array) {
    await ready;
    eng.restore(saved);
  },
  async open(id: string) {
    await ensure(id);
    // (ensure has put the book in the engine, or said it is gone)
    return eng.bookJson(id)!;
  },
  async layout(id: string, sections: number[], p: LayoutParams, files: FontFile[]) {
    await ensure(id);
    await Promise.all([typefaces(files), patterns(id)]);
    // (a copy wasm-bindgen makes, on an ArrayBuffer of its own)
    return eng.layout(id, new Uint32Array(sections), JSON.stringify(p)).buffer as ArrayBuffer;
  },
  async find(id: string, query: string, limit: number) {
    await ensure(id);
    return eng.find(id, query, limit) ?? new Uint32Array(2);
  },
  async place(id: string, anchors: NoteAnchor[]) {
    await ensure(id);
    return JSON.parse(eng.place(id, JSON.stringify(anchors)));
  },
  async cfis(id: string, of: [Place, Place][]) {
    await ensure(id);
    return JSON.parse(eng.cfis(id, JSON.stringify(of)));
  },
  async findCfi(id: string, cfi: string) {
    await ensure(id);
    return JSON.parse(eng.findCfi(id, cfi) ?? 'null');
  },
  /** Sizes the reader measured for rich blocks. */
  async setImageSizes(id: string, flat: number[]) {
    await ensure(id);
    eng.setImageSizes(id, new Uint32Array(flat));
    return eng.save(id)!;
  },
  /** A book removed: the engine's copy goes. */
  async forget(id: string) {
    await ready;
    if (eng.has(id)) eng.forget(id);
  },
  async probe(p: LayoutParams, texts: string[], files: FontFile[]) {
    await ready;
    await typefaces(files);
    return [...eng.probe(JSON.stringify(p), texts)];
  },
  /** What the engine holds (bench/memory.mjs). */
  async memory() {
    await ready;
    return { wasm: wasm.memory.buffer.byteLength };
  },
  /** (tests: the engine failing; an engine built for them has the fault, and only a
   *  development build asks for it: nothing of it ships) */
  async faultForTest(overflow: boolean) {
    await ready;
    const fault = import.meta.env.DEV
      ? ((await import('./pkg/typeset_wasm.js')) as { faultForTest?: (overflow: boolean) => void }).faultForTest
      : undefined;
    if (!fault)
      throw new Error('This build has no test hooks. Build it with TYPESET_TEST_HOOKS=1 scripts/build-wasm.sh.');
    fault(overflow);
  },
} satisfies WorkerOps;

self.onmessage = async (e: MessageEvent) => {
  const { n, op, args } = e.data as { n: number; op: keyof WorkerOps; args: unknown[] };
  try {
    // (the client sends what its `call`, typed by WorkerOps, lets it)
    const value = await (ops[op] as (...a: unknown[]) => Promise<unknown>)(...args);
    (self as unknown as Worker).postMessage({ n, ok: true, value }, handed(op, value));
  } catch (err) {
    if (err instanceof Lacking) return (self as unknown as Worker).postMessage({ n, lacks: err.id });
    const f = fault(err);
    // after a fault this instance is unusable: the page starts another (web.ts)
    (self as unknown as Worker).postMessage({
      n,
      ok: false,
      error: f ?? String((err as Error)?.message || err),
      fatal: !!f,
    });
  }
};

/** What of an answer is handed over rather than copied: its bytes. */
function handed(op: keyof WorkerOps, value: unknown): Transferable[] {
  if (op === 'read' && typeof value !== 'string') {
    const { saved, images } = value as Read;
    return [saved.buffer, ...images.flatMap(im => (im ? [im.bytes.buffer] : []))] as ArrayBuffer[];
  }
  if (value instanceof ArrayBuffer) return [value];
  return value instanceof Uint32Array || value instanceof Uint8Array ? [value.buffer as ArrayBuffer] : [];
}

/** A fault inside the engine (a Rust panic, or its stack or memory running out) stops the
 *  WebAssembly instance: says what it was, as plainly as it can be said. */
function fault(err: unknown): string | null {
  // (too many calls inside one another is an error of the browser's own, not of WebAssembly:
  // Chrome and Safari call it a RangeError, Firefox an InternalError)
  const e = err as Error;
  if (!(e instanceof WebAssembly.RuntimeError || e instanceof RangeError || e?.name === 'InternalError')) return null;
  // Only a panic, which ends in an `unreachable`, left a message. A stack that ran out has
  // written over the engine's memory: asked for one, it can take the page down.
  const p = /unreachable/i.test(e.message) ? lastPanic() : '';
  const m = /panicked at (?:.*[\\/])?([^\\/:]+:\d+):\d+:\s*([\s\S]*)/.exec(p);
  if (m) return `The reader’s engine failed: ${m[2].trim()} (${m[1]}).`;
  const mb = Math.round(wasm.memory.buffer.byteLength / 1048576);
  return `The reader’s engine stopped (${e.message}; ${mb} MB in use).`;
}
