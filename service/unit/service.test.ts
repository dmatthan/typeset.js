/** Who may do what with the service, and what it keeps: every rule of its routes that needs
 *  no browser (the passkeys' ceremonies and the app's own use of it: app/tests/service). */
import { beforeEach, expect, test } from 'vitest';
import { b64url, sha256 } from '../src/http';
import { LIMITS } from '../src/limits';
import { ORIGIN, start } from './service';

let s: ReturnType<typeof start>;
beforeEach(() => void (s = start()));

const sealed = (magic: string, size = 40, fill = 1) => {
  const b = new Uint8Array(size).fill(fill);
  b.set(new TextEncoder().encode(magic));
  return b;
};
const TOKEN = new Uint8Array(32).fill(9);
const READER = 'a'.repeat(32);
const bearer = { authorization: 'Post ' + b64url(TOKEN) };

async function share(who: Record<string, string>, book = sealed('TSB')): Promise<string> {
  const r = await s.ask('POST', '/api/shares', { ...who, 'x-post': await sha256(TOKEN) }, book);
  expect(r.status).toBe(200);
  return ((await r.json()) as { id: string }).id;
}
const send = (id: string, headers: Record<string, string>, reader = READER, notes = sealed('TSN')) =>
  s.ask('PUT', `/api/books/${id}/notes/${reader}`, { ...bearer, ...headers }, notes);
const rows = (table: string) => (s.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

test('what changes anything comes from the app on its own site, and says so before anything is read', async () => {
  const ann = await s.writer('ann');
  const from = (h: Record<string, string>) => s.ask('POST', '/api/auth/logout', { ...ann, ...h }).then(r => r.status);
  expect(await from({ 'x-typeset': '' })).toBe(403);
  expect(await from({ origin: 'https://elsewhere.test' })).toBe(403);
  expect(await from({ 'sec-fetch-site': 'same-site' })).toBe(403);
  expect(rows('sessions')).toBe(1);
  expect(await from({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' })).toBe(200);
  expect(rows('sessions')).toBe(0);
});

test('an address it has not is 404, a way of asking it has not is 405, and no answer is kept or framed', async () => {
  expect((await s.ask('GET', '/api/nothing')).status).toBe(404);
  const r = await s.ask('DELETE', '/api/vault/');
  expect(r.status).toBe(404);
  const no = await s.ask('POST', '/api/config');
  expect(no.status).toBe(405);
  expect(no.headers.get('cache-control')).toBe('no-store');
  expect(no.headers.get('content-security-policy')).toContain("default-src 'none'");
});

test("everything of a writer's asks for a session: none, an ended one and a disabled writer's are refused", async () => {
  const id = 'x'.repeat(22);
  const all = [
    ['GET', '/api/shares'],
    ['POST', '/api/shares'],
    ['PUT', `/api/shares/${id}/draft`],
    ['POST', `/api/shares/${id}/renew`],
    ['DELETE', `/api/shares/${id}`],
    ['GET', `/api/shares/${id}/notes/${READER}`],
    ['GET', '/api/inbox'],
    ['GET', '/api/vault'],
    ['PUT', '/api/vault'],
  ];
  const ended = await s.writer('old', { until: Date.now() - 1 });
  const off = await s.writer('off');
  s.db.exec("UPDATE writers SET disabled = 1 WHERE id = 'off'");
  for (const [method, path] of all)
    for (const who of [{}, ended, off, { cookie: '__Host-vol=short' }])
      expect((await s.ask(method, path, who as Record<string, string>)).status, `${method} ${path}`).toBe(401);
});

test("one writer's books are nothing to another: not listed, changed, renewed, withdrawn or read", async () => {
  const [ann, bob] = [await s.writer('ann'), await s.writer('bob')];
  const id = await share(ann);
  expect((await send(id, { 'x-turnstile': 't' })).status).toBe(200);
  for (const [method, path, body] of [
    ['PUT', `/api/shares/${id}/draft`, sealed('TSB')],
    ['POST', `/api/shares/${id}/renew`],
    ['DELETE', `/api/shares/${id}`],
    ['GET', `/api/shares/${id}/notes/${READER}`],
  ] as [string, string, Uint8Array<ArrayBuffer>?][])
    expect((await s.ask(method, path, bob, body)).status, `${method} ${path}`).toBe(404);
  expect(await (await s.ask('GET', '/api/shares', bob)).json()).toMatchObject({ books: [], used: 0 });
  expect(await (await s.ask('GET', '/api/inbox', bob)).json()).toEqual({ notes: [] });
  expect(await (await s.ask('GET', '/api/shares', ann)).json()).toMatchObject({
    books: [{ id, readers: 1 }],
    used: 40,
  });
  expect((await s.ask('GET', `/api/shares/${id}/notes/${READER}`, ann)).status).toBe(200);
});

test('a book comes back as it was sent, in pieces or not, and a new draft takes its place under the same link', async () => {
  const ann = await s.writer('ann');
  const book = sealed('TSB', LIMITS.chunk * 2 + 5, 3);
  const id = await share(ann, book);
  expect(rows('chunks')).toBe(3);
  const read = async () => new Uint8Array(await (await s.ask('GET', `/api/books/${id}`)).arrayBuffer());
  expect(await sha256(await read())).toBe(await sha256(book));
  const draft = sealed('TSB', LIMITS.chunk + 1, 4);
  expect(await (await s.ask('PUT', `/api/shares/${id}/draft`, ann, draft)).json()).toEqual({ version: 2 });
  expect(await sha256(await read())).toBe(await sha256(draft));
  expect(await (await s.ask('GET', `/api/books/${id}/version`)).json()).toEqual({ version: 2 });
  expect(rows('chunks')).toBe(2);
});

test('a book replaced while a reader fetches it fails there, and is never half of each draft', async () => {
  const ann = await s.writer('ann');
  const id = await share(ann, sealed('TSB', LIMITS.chunk * 4, 3));
  const reading = (await s.ask('GET', `/api/books/${id}`)).body!.getReader();
  await reading.read();
  await s.ask('PUT', `/api/shares/${id}/draft`, ann, sealed('TSB', LIMITS.chunk * 4, 4));
  const rest = async () => {
    for (let r = await reading.read(); !r.done; r = await reading.read()) expect(r.value.at(-1)).toBe(3);
  };
  await expect(rest()).rejects.toThrow('replaced');
});

test('what the app did not seal, what is too large and what passes the room there is are not kept', async () => {
  const ann = await s.writer('ann', { books: 1, bytes: 100 });
  const post = { ...ann, 'x-post': await sha256(TOKEN) };
  const status = async (h: Record<string, string>, b: Uint8Array<ArrayBuffer>) =>
    (await s.ask('POST', '/api/shares', h, b)).status;
  expect(await status(post, sealed('PK!'))).toBe(400);
  expect(await status(ann, sealed('TSB'))).toBe(400);
  expect(await status(post, sealed('TSB', 101))).toBe(403);
  expect(await status({ ...post, 'content-length': '30' }, sealed('TSB'))).toBe(400); // (more than it says)
  expect(rows('books')).toBe(0);
  const id = await share(ann);
  expect(await status(post, sealed('TSB'))).toBe(403); // (one book is all this writer has)
  expect((await s.ask('PUT', `/api/shares/${id}/draft`, ann, sealed('TSB', 101))).status).toBe(403);
  expect((await s.ask('PUT', `/api/shares/${id}/draft`, ann, sealed('TSB', 100))).status).toBe(200);
  s.db.exec(`UPDATE books SET size = ${LIMITS.totalBytes}`);
  const bob = await s.writer('bob');
  expect(await status({ ...bob, 'x-post': post['x-post'] }, sealed('TSB'))).toBe(503);
});

test("notes are taken with the link's token and a person's check, then with the pass it gave, that reader's alone", async () => {
  const id = await share(await s.writer('ann'));
  expect((await send(id, { authorization: 'Post ' + b64url(new Uint8Array(32)), 'x-turnstile': 't' })).status).toBe(
    403,
  );
  expect((await send(id, {})).status).toBe(403);
  s.turnstile.action = 'login';
  expect((await send(id, { 'x-turnstile': 't' })).status).toBe(403);
  s.turnstile.action = 'notes';
  s.turnstile.success = false;
  expect((await send(id, { 'x-turnstile': 't' })).status).toBe(403);
  expect(rows('notes')).toBe(0);
  s.turnstile.success = true;
  const { pass } = (await (await send(id, { 'x-turnstile': 't' })).json()) as { pass: string };
  s.turnstile.success = false;
  expect((await send(id, { 'x-pass': pass })).status).toBe(200);
  expect(rows('notes')).toBe(1);
  expect((await send(id, { 'x-pass': pass }, 'b'.repeat(32))).status).toBe(403);
  expect((await send(await share(await s.writer('bob')), { 'x-pass': pass })).status).toBe(403);
});

test('a book takes notes from so many readers, who can still send theirs again', async () => {
  const id = await share(await s.writer('ann'));
  const reader = (i: number) => i.toString(16).padStart(32, '0');
  const add = s.db.prepare("INSERT INTO notes (book, reader, data, size, updated) VALUES (?, ?, x'00', 1, 0)");
  for (let i = 0; i < LIMITS.readersPerBook; i++) add.run(id, reader(i));
  expect((await send(id, { 'x-turnstile': 't' }, reader(LIMITS.readersPerBook))).status).toBe(403);
  expect((await send(id, { 'x-turnstile': 't' }, reader(0))).status).toBe(200);
});

test("past the day's count nothing more is taken, and too many requests at once are put off", async () => {
  const id = await share(await s.writer('ann'));
  s.db
    .prepare('INSERT INTO counts VALUES (?, ?, ?)')
    .run(new Date().toISOString().slice(0, 10), 'notes', LIMITS.daily.notes);
  expect((await send(id, { 'x-turnstile': 't' })).status).toBe(503);
  expect(rows('notes')).toBe(0);
  s.limit.mockResolvedValue({ success: false });
  expect((await s.ask('GET', `/api/books/${id}`)).status).toBe(429);
});

test('a link that has ended says so; the writer renews it until the daily sweep takes it, with all that was its', async () => {
  const ann = await s.writer('ann');
  const [id, kept] = [await share(ann), await share(ann)];
  await send(id, { 'x-turnstile': 't' });
  await send(kept, { 'x-turnstile': 't' });
  const end = () => s.db.prepare('UPDATE books SET expires = 1 WHERE id = ?').run(id);
  end();
  expect((await s.ask('GET', `/api/books/${id}`)).status).toBe(410);
  expect((await s.ask('POST', `/api/shares/${id}/renew`, ann)).status).toBe(200);
  expect((await s.ask('GET', `/api/books/${id}`)).status).toBe(200);
  end();
  s.db.exec(
    "INSERT INTO books (id, writer, size, chunks, post, created, expires) VALUES ('half', 'ann', 1, 1, '', 1, 9e15)",
  );
  await s.sweep();
  for (const t of ['books', 'chunks', 'notes', 'passes', 'sessions']) expect(rows(t), t).toBe(1);
  expect((await s.ask('GET', `/api/books/${id}`)).status).toBe(404);
  expect((await s.ask('GET', `/api/books/${kept}`)).status).toBe(200);
});

test("a vault is its passkey's: kept, given back whole, and nobody else's", async () => {
  const [ann, bob] = [await s.writer('ann'), await s.writer('bob')];
  expect((await s.ask('GET', '/api/vault', ann)).status).toBe(204);
  expect((await s.ask('PUT', '/api/vault', ann, sealed('TSB'))).status).toBe(400);
  const vault = sealed('TSV', 90, 5);
  expect((await s.ask('PUT', '/api/vault', ann, vault)).status).toBe(200);
  expect(new Uint8Array(await (await s.ask('GET', '/api/vault', ann)).arrayBuffer())).toEqual(vault);
  expect((await s.ask('GET', '/api/vault', bob)).status).toBe(204);
  expect((await s.ask('PUT', '/api/vault', ann, sealed('TSV', LIMITS.vaultBytes + 1))).status).toBe(413);
});

test('a failure inside says nothing of itself', async () => {
  s.db.exec('DROP TABLE books');
  const quiet = console.error;
  console.error = () => {};
  const r = await s.ask('GET', '/api/books/' + 'x'.repeat(22));
  console.error = quiet;
  expect(r.status).toBe(500);
  expect(await r.json()).toEqual({ error: 'The service failed: try again in a moment.' });
});
