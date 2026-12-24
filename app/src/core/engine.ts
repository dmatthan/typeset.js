/** The engine in a Web Worker (worker.ts), called with promises. */
import * as books from './books';
import type { WorkerOps } from './types';

/** A call that has not been answered. */
export interface Call {
  op: keyof WorkerOps;
  args: unknown[];
  /** Its bytes were transferred to the worker, so it cannot be sent to another. */
  once: boolean;
  res: (value: any) => void;
  rej: (e: Error) => void;
}

export class EngineWorker {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private n = 0;
  private calls = new Map<number, Call>();

  /** `stopped` is called when the worker can no longer be used, with the calls it had not answered.
   *  `fault` says that one call made the engine fail; otherwise the worker did not start, or ran
   *  out of memory between calls. */
  constructor(stopped: (waiting: Call[], e: Error, fault: boolean) => void) {
    const stop = (e: Error, fault: boolean) => {
      this.end();
      const waiting = [...this.calls.values()];
      this.calls.clear();
      stopped(waiting, e, fault);
    };
    this.worker.onmessage = ({ data }) => {
      const c = this.calls.get(data.n);
      if (!c) return;
      if (data.lacks) {
        this.take(data.lacks).then(
          () => this.post(data.n, c),
          e => this.calls.delete(data.n) && c.rej(e),
        );
        return;
      }
      this.calls.delete(data.n);
      if (data.ok) c.res(data.value);
      else c.rej(new Error(data.error));
      if (data.fatal) stop(new Error(data.error), true);
    };
    this.worker.onerror = e => {
      e.preventDefault();
      stop(new Error(`The reader’s engine stopped (${e.message || 'it could not start'}).`), false);
    };
  }

  call<K extends keyof WorkerOps>(op: K, args: Parameters<WorkerOps[K]>, transfer: Transferable[] = []) {
    return new Promise<Awaited<ReturnType<WorkerOps[K]>>>((res, rej) =>
      this.send({ op, args, once: transfer.length > 0, res, rej }, transfer),
    );
  }
  send(c: Call, transfer: Transferable[] = []) {
    this.calls.set(++this.n, c);
    this.post(this.n, c, transfer);
  }
  private post(n: number, { op, args }: Call, transfer: Transferable[] = []) {
    this.worker.postMessage({ n, op, args }, transfer);
  }

  /** Gives the engine a stored book. */
  async take(id: string) {
    await this.call('take', [await books.saved(id)]);
  }
  end() {
    this.worker.terminate();
  }
}
