/** The engine (WebAssembly) in a Web Worker, which answers the calls of engine.ts. The worker
 *  stores nothing: it requests a book that it does not have from the page. */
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

/** The fonts that a layout is measured with. Each is fetched when it is first needed. If that
 *  fails, the layout fails, and the next one fetches the font again. */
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
/** The hyphenation patterns for a book's language, fetched for its first layout. If that fails, the
 *  text is laid out without them, and the next layout fetches them again. */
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

/** Thrown if the engine does not have a book. The page then sends the book and repeats the call. */
class Lacking {
  constructor(readonly id: string) {}
}
async function ensure(id: string) {
  await ready;
  if (!eng.has(id)) throw new Lacking(id);
}

const ops = {
  /** Imports a file. This runs in a worker of its own, which is ended afterwards (engine.ts). If
   *  the book is one of those in `has`, it is not imported, and only its id is returned. */
  async read(bytes: Uint8Array, name: string, chapters?: [number, number], has: string[] = []): Promise<Read | string> {
    await ready;
    if (has.length) {
      const known = bookId(bytes, ...(chapters ?? []));
      if (has.includes(known)) return known;
    }
    // With `chapters`, the book is an extract of only those chapters.
    const id = chapters ? eng.importChapters(bytes, name, chapters[0], chapters[1]) : eng.import(bytes, name);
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
    // `ensure` has checked that the engine has the book.
    return eng.bookJson(id)!;
  },
  async layout(id: string, sections: number[], p: LayoutParams, files: FontFile[]) {
    await ensure(id);
    await Promise.all([typefaces(files), patterns(id)]);
    // wasm-bindgen returns a copy with an ArrayBuffer of its own, which can be transferred.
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
  /** Adds the measured sizes of rich blocks to the book, and returns the book to be saved. */
  async setImageSizes(id: string, flat: number[]) {
    await ensure(id);
    eng.setImageSizes(id, new Uint32Array(flat));
    return eng.save(id)!;
  },
  /** Removes a book from the engine's memory. */
  async forget(id: string) {
    await ready;
    if (eng.has(id)) eng.forget(id);
  },
  async probe(p: LayoutParams, texts: string[], files: FontFile[]) {
    await ready;
    await typefaces(files);
    return [...eng.probe(JSON.stringify(p), texts)];
  },
  /** The size of the engine's memory, for bench/memory.mjs. */
  async memory() {
    await ready;
    return { wasm: wasm.memory.buffer.byteLength };
  },
  /** Makes the engine fail, for the tests. Only an engine built with the test hooks has the
   *  function, and only a development build calls it. */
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
    // The page sends only what `EngineWorker.call`, typed by `WorkerOps`, accepts.
    const value = await (ops[op] as (...a: unknown[]) => Promise<unknown>)(...args);
    (self as unknown as Worker).postMessage({ n, ok: true, value }, handed(op, value));
  } catch (err) {
    if (err instanceof Lacking) return (self as unknown as Worker).postMessage({ n, lacks: err.id });
    const f = fault(err);
    // After a fault this WebAssembly instance is unusable. The page starts another worker
    // (engine.ts).
    (self as unknown as Worker).postMessage({
      n,
      ok: false,
      error: f ?? String((err as Error)?.message || err),
      fatal: !!f,
    });
  }
};

/** The buffers of an answer that are transferred instead of copied. */
function handed(op: keyof WorkerOps, value: unknown): Transferable[] {
  if (op === 'read' && typeof value !== 'string') {
    const { saved, images } = value as Read;
    return [saved.buffer, ...images.flatMap(im => (im ? [im.bytes.buffer] : []))] as ArrayBuffer[];
  }
  if (value instanceof ArrayBuffer) return [value];
  return value instanceof Uint32Array || value instanceof Uint8Array ? [value.buffer as ArrayBuffer] : [];
}

/** The message for a fault that stops the WebAssembly instance: a Rust panic, or its stack or
 *  memory running out. Null if the error is not such a fault. */
function fault(err: unknown): string | null {
  // Too deep a recursion is an error of the browser's own, not of WebAssembly. Chrome and Safari
  // throw a RangeError, Firefox an InternalError.
  const e = err as Error;
  if (!(e instanceof WebAssembly.RuntimeError || e instanceof RangeError || e?.name === 'InternalError')) return null;
  // Only a panic, which ends in `unreachable`, leaves a message. When the stack runs out, it has
  // overwritten the engine's memory, and asking the engine for a message can crash the page.
  const p = /unreachable/i.test(e.message) ? lastPanic() : '';
  const m = /panicked at (?:.*[\\/])?([^\\/:]+:\d+):\d+:\s*([\s\S]*)/.exec(p);
  if (m) return `The reader’s engine failed: ${m[2].trim()} (${m[1]}).`;
  const mb = Math.round(wasm.memory.buffer.byteLength / 1048576);
  return `The reader’s engine stopped (${e.message}; ${mb} MB in use).`;
}
