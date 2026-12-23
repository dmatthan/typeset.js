/** The engine in a browser tab: WebAssembly in a Web Worker, started when first needed; the
 *  list of the books kept, and their images, are read from IndexedDB without it. */
import type { BookData, Core, Kept, LayoutParams, WorkerOps } from './types';
import * as db from './db';

export function webCore(): Core & {
  faultForTest(overflow?: boolean): Promise<void>;
  memory(): Promise<{ wasm: number }>;
} {
  let n = 0;
  type Call = { op: string; args: unknown[]; once: boolean; res: (v: any) => void; rej: (e: Error) => void };
  const pending = new Map<number, Call>();
  let w: Worker | null = null;
  /** A fault in the engine leaves its instance unusable: the worker is replaced, and the
   *  calls it had not answered go to the new one (except those whose bytes were handed
   *  over, which cannot be sent twice). Books, fonts and patterns load again as asked. */
  function spawn(): Worker {
    const me = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w = me;
    me.onmessage = e => {
      const p = pending.get(e.data.n);
      if (!p) return;
      pending.delete(e.data.n);
      e.data.ok ? p.res(e.data.value) : p.rej(new Error(e.data.error));
      if (e.data.fatal) {
        me.terminate();
        const next = spawn();
        for (const [id, c] of pending) {
          if (c.once) {
            pending.delete(id);
            c.rej(new Error(e.data.error));
          } else next.postMessage({ n: id, op: c.op, args: c.args });
        }
      }
    };
    // a worker that fails outside any call (it could not load, it ran out of memory):
    // what it was asked fails, and the next call has a new one (nothing is sent again,
    // so a worker that cannot start fails each call once rather than looping)
    me.onerror = ev => {
      ev.preventDefault();
      const err = new Error(`The reader’s engine stopped (${ev.message || 'it could not start'}).`);
      me.terminate();
      if (w === me) w = null;
      for (const [id, c] of pending) {
        pending.delete(id);
        c.rej(err);
      }
    };
    return me;
  }
  // an operation of the worker's, its arguments and result as WorkerOps says
  const call = <K extends keyof WorkerOps>(op: K, args: Parameters<WorkerOps[K]>, transfer: Transferable[] = []) => {
    return new Promise<Awaited<ReturnType<WorkerOps[K]>>>((res, rej) => {
      const id = ++n;
      pending.set(id, { op, args, once: transfer.length > 0, res, rej });
      (w ?? spawn()).postMessage({ n: id, op, args }, transfer);
    });
  };

  /** Imports run one at a time, each in a worker of its own, ended once the book is
   *  stored: reading a large file grows a WebAssembly memory, which never shrinks, and
   *  the reading engine's stays small; a fault while importing ends only that worker. */
  let importing: Promise<unknown> = Promise.resolve();
  const importFile: Core['importFile'] = (...args) => {
    const run = importing
      .then(
        () =>
          new Promise<Kept>((res, rej) => {
            const iw = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
            const end = () => iw.terminate();
            iw.onmessage = e => {
              end();
              e.data.ok ? res(e.data.value) : rej(new Error(e.data.error));
            };
            iw.onerror = ev => {
              ev.preventDefault();
              end();
              rej(new Error(`The reader’s engine stopped (${ev.message || 'it could not start'}).`));
            };
            iw.postMessage({ n: 0, op: 'importFile', args }, [args[0].buffer]);
          }),
      )
      .then(async entry => {
        await db.changeList(list => [...list.filter(e => e.id !== entry.id), entry]);
        // (a book imported again is read again: the engine's copy is the old one)
        if (w) await call('forget', [entry.id]);
        return entry;
      });
    importing = run.catch(() => {});
    return run;
  };

  return {
    importFile,
    open: async id => JSON.parse(await call('open', [id])) as BookData,
    layout: (id, sections, p: LayoutParams) => call('layout', [id, sections, p]),
    remove: async id => {
      await db.removeBook(id);
      if (w) await call('forget', [id]);
    },
    find: (id, query, limit) => call('find', [id, query, limit]),
    place: (id, anchors) => call('place', [id, anchors]),
    cfis: (id, of) => call('cfis', [id, of]),
    findCfi: (id, cfi) => call('findCfi', [id, cfi]),
    fontNeeds: (id, family) => call('fontNeeds', [id, family]),
    kept: db.kept,
    imageURL: async (id, idx) => {
      const v = await db.image(id, idx);
      return v ? URL.createObjectURL(new Blob([v.bytes], { type: v.mime })) : '';
    },
    probe: (p, texts) => call('probe', [p, texts]),
    setImageSizes: (id, sizes) => call('setImageSizes', [id, sizes.flat()]),
    imageBytes: async (id, idx) => (await db.image(id, idx))?.bytes ?? new ArrayBuffer(0),
    loadFamily: name => call('loadFamily', [name]),
    faultForTest: (overflow = false) => call('faultForTest', [overflow]),
    memory: async () => (w ? call('memory', []) : { wasm: 0 }),
  };
}
