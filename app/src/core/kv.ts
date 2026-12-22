/** Small per-user state (settings, positions, marks, lines). Reads are synchronous from
 *  memory; writes go to the backend in batches: the engine's SQLite in the desktop app,
 *  localStorage in a browser tab. Call `initKV` before anything reads, and `flushKV`
 *  before quitting. */
import { isTauri } from './shell';

const P = 'typeset.';
const mem = new Map<string, string>();
const dirty = new Map<string, string | null>();
let flushT = 0;

type Change = [string, string | null];
interface Backend {
  load(): Promise<[string, string][]>;
  /** Writes what it can, and gives back what it could not. */
  put(changes: Change[]): Promise<Change[]>;
}

const local: Backend = {
  async load() {
    const out: [string, string][] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (k.startsWith(P)) out.push([k.slice(P.length), localStorage.getItem(k)!]);
      }
    } catch {
      /* storage unavailable */
    }
    return out;
  },
  async put(changes) {
    // (each on its own: a value there is no room for keeps no other from being written)
    return changes.filter(([k, v]) => {
      try {
        v == null ? localStorage.removeItem(P + k) : localStorage.setItem(P + k, v);
        return false;
      } catch {
        return true;
      }
    });
  },
};

const sqlite: Backend = {
  async load() {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<[string, string][]>('state_load');
  },
  async put(changes) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('state_put', { changes });
    return [];
  },
};

/** Nothing kept: a book on someone else's page that was not asked to remember. */
const memory: Backend = {
  async load() {
    return [];
  },
  async put() {
    return [];
  },
};

let backend: Backend = local;
let onfail = () => {};
let failing = false;

/** `onfail` is told when something could not be written (a browser's storage is full, or
 *  off), once until everything is again: it is held here, and tried with every write. */
export async function initKV(opts: { memory?: boolean; onfail?: () => void } = {}) {
  onfail = opts.onfail ?? onfail;
  backend = opts.memory ? memory : isTauri ? sqlite : local;
  const rows = await backend.load().catch(() => [] as [string, string][]);
  for (const [k, v] of rows) mem.set(k, v);
  // a tab closing or going to the background keeps what was changed in its last moments
  // (localStorage writes at once; the desktop also flushes before it quits)
  addEventListener('pagehide', () => {
    void flushKV();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushKV();
  });
}

export async function flushKV(): Promise<void> {
  clearTimeout(flushT);
  if (!dirty.size) return;
  const changes = [...dirty.entries()];
  dirty.clear();
  const left = await backend.put(changes).catch(() => changes);
  for (const [k, v] of left) if (!dirty.has(k)) dirty.set(k, v);
  if (left.length && !failing) onfail();
  failing = left.length > 0;
}

function touch(k: string, v: string | null) {
  dirty.set(k, v);
  clearTimeout(flushT);
  flushT = window.setTimeout(() => void flushKV(), 250);
}

export const kv = {
  get<T>(k: string, d: T): T {
    const v = mem.get(k);
    if (v == null) return d;
    try {
      return JSON.parse(v) as T;
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown): boolean {
    const s = JSON.stringify(v);
    if (mem.get(k) === s) return true;
    mem.set(k, s);
    touch(k, s);
    return true;
  },
  /** Keys starting with `prefix`. */
  keys(prefix: string): string[] {
    const out: string[] = [];
    for (const k of mem.keys()) if (k.startsWith(prefix)) out.push(k);
    return out;
  },
  del(k: string) {
    if (!mem.has(k)) return;
    mem.delete(k);
    touch(k, null);
  },
};
