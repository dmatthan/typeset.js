/** The engine in a browser tab: WebAssembly in a Web Worker, started when first needed; the
 *  list of the books kept, and their images, are read from IndexedDB without it. */
import type { BookData, Core, LayoutParams, WorkerOps } from './types';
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
  let started: Worker | null = null;
  const start = () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const expectFile = () => {
    started ??= start();
  };
  /** Books read and not yet stored: their images are waited for. */
  const storing = new Map<string, Promise<void>>();
  /** The book last read, until it is opened: the engine that read it gives its content, while
   *  the one that will lay it out takes it in. */
  let fresh: { id: string; json: Promise<string> } | null = null;
  const importFile: Core['importFile'] = async (...args) => {
    const before = importing;
    let done = () => {};
    importing = new Promise<void>(r => (done = r));
    await before;
    const iw = started ?? start();
    started = null;
    const asked: ((e: MessageEvent) => void)[] = [];
    const stopped: ((e: Error) => void)[] = [];
    iw.onmessage = e => asked[e.data.n](e);
    iw.onerror = ev => {
      ev.preventDefault();
      for (const no of stopped) no(new Error(`The reader’s engine stopped (${ev.message || 'it could not start'}).`));
    };
    const ask = <K extends 'read' | 'open' | 'store'>(
      op: K,
      args: Parameters<WorkerOps[K]>,
      transfer: Transferable[] = [],
    ) =>
      new Promise<Awaited<ReturnType<WorkerOps[K]>>>((res, rej) => {
        const n = asked.push(e => (e.data.ok ? res(e.data.value) : rej(new Error(e.data.error)))) - 1;
        stopped.push(rej);
        iw.postMessage({ n, op, args }, transfer);
      });
    const end = () => {
      iw.terminate();
      done();
    };
    try {
      const { kept, saved } = await ask('read', args, [args[0].buffer]);
      const json = ask('open', [kept.id]);
      json.catch(() => {});
      fresh = { id: kept.id, json };
      // (in place of the engine's own copy, where the book was read before; what is asked of
      // that engine next waits its turn)
      const taken = call('take', [saved], [saved.buffer]);
      const stored = Promise.all([ask('store', [kept.id]), taken])
        .then(() => db.changeList(list => [...list.filter(e => e.id !== kept.id), kept]))
        .finally(() => {
          storing.delete(kept.id);
          end();
        });
      storing.set(kept.id, stored);
      return { id: kept.id, stored };
    } catch (e) {
      end();
      throw e;
    }
  };
  const imageOf = async (id: string, idx: number) => {
    await storing.get(id)?.catch(() => {});
    return db.image(id, idx);
  };

  return {
    expectFile,
    importFile,
    open: async id => {
      const read = fresh?.id === id ? fresh.json : call('open', [id]);
      fresh = null;
      return JSON.parse(await read) as BookData;
    },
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
      const v = await imageOf(id, idx);
      return v ? URL.createObjectURL(new Blob([v.bytes], { type: v.mime })) : '';
    },
    probe: (p, texts) => call('probe', [p, texts]),
    setImageSizes: (id, sizes) => call('setImageSizes', [id, sizes.flat()]),
    imageBytes: async (id, idx) => (await imageOf(id, idx))?.bytes ?? new ArrayBuffer(0),
    loadFamily: name => call('loadFamily', [name]),
    faultForTest: (overflow = false) => call('faultForTest', [overflow]),
    memory: async () => (w ? call('memory', []) : { wasm: 0 }),
  };
}
