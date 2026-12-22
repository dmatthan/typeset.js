/** The service as its tests ask it: its own routes, on a database in memory made by its
 *  migrations, with what Cloudflare gives it (D1, rate limits, Turnstile) stood in for. */
import { timingSafeEqual } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { vi } from 'vitest';
import service from '../src/index';
import { sha256 } from '../src/http';

// (Workers' own, which Node's subtle has not)
Object.assign(crypto.subtle, { timingSafeEqual });

const migrations = join(import.meta.dirname, '../migrations');

/** D1 over SQLite, as much of it as the service uses. */
function d1(db: DatabaseSync) {
  const prepare = (sql: string) => {
    const bound = (args: SQLInputValue[]) => ({
      bind: (...a: SQLInputValue[]) => bound(a),
      first: async () => db.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    });
    return bound([]);
  };
  const batch = async (all: { run(): Promise<unknown> }[]) => {
    db.exec('BEGIN');
    try {
      for (const s of all) await s.run();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  return { prepare, batch };
}

export const ORIGIN = 'https://books.test';

export function start() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(migrations).sort()) db.exec(readFileSync(join(migrations, f), 'utf8'));
  const limit = vi.fn(async (_: { key: string }) => ({ success: true }));
  /** What Turnstile says of a token. */
  const turnstile = { success: true, hostname: 'books.test', action: 'notes' };
  vi.stubGlobal('fetch', async () => Response.json(turnstile));
  const env = {
    DB: d1(db),
    RL_READ: { limit },
    RL_WRITE: { limit },
    RL_AUTH: { limit },
    TURNSTILE_SECRET: 'secret',
    TURNSTILE_SITEKEY: 'site',
  } as unknown as Env;

  /** A request from the app's own pages, unless `headers` say otherwise. */
  const ask = (method: string, path: string, headers: Record<string, string> = {}, body?: Uint8Array<ArrayBuffer>) => {
    const size: Record<string, string> = body ? { 'content-length': String(body.length) } : {};
    const req = new Request(ORIGIN + path, { method, headers: { 'x-typeset': '1', ...size, ...headers }, body });
    return service.fetch(req as Parameters<typeof service.fetch>[0], env);
  };
  /** A writer signed in: the headers their requests carry. */
  const writer = async (id: string, room: { books?: number; bytes?: number; until?: number } = {}) => {
    const token = id.padEnd(43, '0');
    db.prepare('INSERT INTO writers (id, name, created, max_books, max_bytes) VALUES (?, ?, 0, ?, ?)').run(
      id,
      id,
      room.books ?? 25,
      room.bytes ?? 1e8,
    );
    db.prepare('INSERT INTO sessions (hash, writer, expires, credential) VALUES (?, ?, ?, ?)').run(
      await sha256(token),
      id,
      room.until ?? Date.now() + 1e6,
      'key-' + id,
    );
    return { cookie: `other=1; __Host-vol=${token}` };
  };
  const sweep = () => service.scheduled({} as ScheduledController, env);
  return { db, ask, writer, sweep, limit, turnstile };
}
