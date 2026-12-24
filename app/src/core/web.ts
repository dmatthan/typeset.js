/** `Core` in a browser: the engine in Web Workers, and the stored books (books.ts). */
import * as books from './books';
import { EngineWorker } from './engine';
import type { BookData, Core, WorkerOps } from './types';

export function webCore(): Core & {
  faultForTest(overflow?: boolean): Promise<void>;
  memory(): Promise<{ wasm: number }>;
} {
  let engine: EngineWorker | null = null;
  /** The engine that lays out the book, started when first needed. After a fault a new one takes
   *  over the calls that were waiting. If the worker itself failed they are rejected, because a
   *  worker that cannot start would be started again without end. */
  const running = () =>
    (engine ??= new EngineWorker((waiting, e, fault) => {
      engine = null;
      for (const c of waiting)
        if (fault && !c.once) running().send(c);
        else c.rej(e);
    }));
  const call = <K extends keyof WorkerOps>(op: K, args: Parameters<WorkerOps[K]>) => running().call(op, args);

  /** A stored book that is being loaded into the engine before it is opened. */
  let expected: { id: string; taken: Promise<unknown> } | null = null;

  /** A file is imported in a worker of its own, which ends afterwards: the memory of a WebAssembly
   *  instance never shrinks, and importing a large file needs a lot. */
  const importer = () => new EngineWorker((waiting, e) => waiting.forEach(c => c.rej(e)));
  let started: EngineWorker | null = null;
  /** The content of the book last imported. The importer writes it while the other engine loads
   *  the book. */
  let fresh: { id: string; json: Promise<string> } | null = null;
  const importFile: Core['importFile'] = async (...args) => {
    const w = started ?? importer();
    started = null;
    try {
      const read = await w.call('read', args, [args[0].buffer]);
      if (typeof read === 'string') {
        w.end();
        return { id: read, stored: Promise.resolve() };
      }
      const { id } = read.kept;
      const stored = books.hold(read);
      stored.catch(() => {});
      const json = w.call('open', [id]).finally(() => w.end());
      json.catch(() => {});
      fresh = { id, json };
      // This replaces the engine's copy of a book that was read before. If it fails, the engine
      // asks for the book again when it is opened, and the error is reported then.
      call('take', [read.saved]).catch(() => {});
      return { id, stored };
    } catch (e) {
      w.end();
      throw e;
    }
  };

  return {
    expectFile: () => void (started ??= importer()),
    importFile,
    // An error here is reported when the book is opened.
    expect: id =>
      void (expected = {
        id,
        taken: running()
          .take(id)
          .catch(() => {}),
      }),
    open: async id => {
      if (expected?.id === id) await expected.taken;
      expected = null;
      const read = fresh?.id === id ? fresh.json : call('open', [id]);
      fresh = null;
      return JSON.parse(await read) as BookData;
    },
    layout: (id, sections, p, files) => call('layout', [id, sections, p, files]),
    remove: async id => {
      await books.remove(id);
      await engine?.call('forget', [id]);
    },
    find: (id, query, limit) => call('find', [id, query, limit]),
    place: (id, anchors) => call('place', [id, anchors]),
    cfis: (id, of) => call('cfis', [id, of]),
    findCfi: (id, cfi) => call('findCfi', [id, cfi]),
    kept: books.kept,
    imageURL: async (id, idx) => {
      const v = await books.image(id, idx);
      return v ? URL.createObjectURL(new Blob([v.bytes as BlobPart], { type: v.mime })) : '';
    },
    probe: (p, texts, files) => call('probe', [p, texts, files]),
    setImageSizes: async (id, sizes) => {
      const now = await call('setImageSizes', [id, sizes.flat()]);
      // If the book is not stored, the sizes are measured again on the next visit.
      books.save(id, now).catch(() => {});
    },
    imageBytes: async (id, idx) => (await books.image(id, idx))?.bytes ?? new Uint8Array(0),
    faultForTest: (overflow = false) => call('faultForTest', [overflow]),
    memory: async () => engine?.call('memory', []) ?? { wasm: 0 },
  };
}
