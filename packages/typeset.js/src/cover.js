// Reads the cover image from an EPUB file, for <typeset-open> and <typeset-library>.

/** The cover of an EPUB as an object URL, or null. It is found through the zip's central directory,
 *  container.xml and the package file. Only the parts needed are fetched, if the server supports
 *  range requests. Otherwise the whole file is, up to 4 MB.
 *  @param {string} src
 *  @returns {Promise<string | null>} */
export async function epubCover(src) {
  const MAX = 4 << 20;
  const head = await fetch(src, { method: 'HEAD' }).catch(() => null);
  let total = Number(head?.ok && head.headers.get('content-length')) || 0;
  /** The whole file, if the server does not support ranges.
   *  @type {Uint8Array<ArrayBuffer> | null} */
  let whole = null;
  /** The bytes from `start` to `end`, both included.
   *  @param {number} start
   *  @param {number} end
   *  @returns {Promise<Uint8Array<ArrayBuffer>>} */
  const bytes = async (start, end) => {
    if (whole) return whole.subarray(start, end + 1);
    const r = await fetch(src, { headers: { Range: `bytes=${start}-${end}` } });
    if (r.status === 206) {
      total ||= +(/\/(\d+)$/.exec(r.headers.get('content-range') || '')?.[1] || 0);
      return new Uint8Array(await r.arrayBuffer());
    }
    if (!r.ok || +(r.headers.get('content-length') || 0) > MAX) throw new Error('too large to read whole');
    whole = new Uint8Array(await r.arrayBuffer());
    if (whole.length > MAX) throw new Error('too large to read whole');
    return whole.subarray(start, end + 1);
  };
  if (!total) {
    await bytes(0, 0);
    // `bytes` may have set `whole`, which TypeScript's narrowing does not see.
    total ||= /** @type {Uint8Array<ArrayBuffer> | null} */ (whole)?.length || 0;
  }
  if (!total) return null;
  /** The little-endian number of `n` bytes at offset `o`.
   *  @param {Uint8Array} b
   *  @param {number} o
   *  @param {2 | 4} n */
  const le = (b, o, n) =>
    n === 2 ? b[o] | (b[o + 1] << 8) : (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
  // The end-of-central-directory record is within the last 64 KB, before an optional comment.
  const tailAt = Math.max(0, total - 65557),
    tail = await bytes(tailAt, total - 1);
  let e = tail.length - 22;
  while (e >= 0 && le(tail, e, 4) !== 0x06054b50) e--;
  if (e < 0) return null;
  const cdSize = le(tail, e + 12, 4),
    cdAt = le(tail, e + 16, 4);
  const cd =
    cdAt >= tailAt ? tail.subarray(cdAt - tailAt, cdAt - tailAt + cdSize) : await bytes(cdAt, cdAt + cdSize - 1);
  /** @type {Map<string, { method: number, size: number, at: number }>} */
  const entries = new Map();
  const dec = new TextDecoder();
  for (let o = 0; o + 46 <= cd.length && le(cd, o, 4) === 0x02014b50;) {
    const n = le(cd, o + 28, 2),
      x = le(cd, o + 30, 2),
      c = le(cd, o + 32, 2);
    entries.set(dec.decode(cd.subarray(o + 46, o + 46 + n)), {
      method: le(cd, o + 10, 2),
      size: le(cd, o + 20, 4),
      at: le(cd, o + 42, 4),
    });
    o += 46 + n + x + c;
  }
  /** @param {string} name */
  const read = async name => {
    const en = entries.get(name);
    if (!en || en.size > MAX) return null;
    const h = await bytes(en.at, en.at + 29);
    const start = en.at + 30 + le(h, 26, 2) + le(h, 28, 2);
    const data = en.size ? await bytes(start, start + en.size - 1) : new Uint8Array();
    if (en.method === 0) return data;
    if (en.method !== 8) return null;
    return new Uint8Array(
      await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(),
    );
  };
  /** @param {string} name */
  const xml = async name => {
    const b = await read(name);
    return b && new DOMParser().parseFromString(dec.decode(b), 'application/xml');
  };
  const opfPath = (await xml('META-INF/container.xml'))?.querySelector('rootfile')?.getAttribute('full-path');
  const opf = opfPath && (await xml(opfPath));
  if (!opf) return null;
  // By local name, because a package file may use a prefix (`opf:item`).
  const items = [...opf.getElementsByTagNameNS('*', 'item')];
  const named = [...opf.getElementsByTagNameNS('*', 'meta')]
    .find(m => m.getAttribute('name') === 'cover')
    ?.getAttribute('content');
  const item =
    items.find(i => /(^|\s)cover-image(\s|$)/.test(i.getAttribute('properties') || '')) ||
    items.find(i => named && i.getAttribute('id') === named && /^image\//.test(i.getAttribute('media-type') || '')) ||
    items.find(
      i =>
        /^image\//.test(i.getAttribute('media-type') || '') &&
        /cover/i.test((i.getAttribute('id') || '') + (i.getAttribute('href') || '')),
    );
  if (!item) return null;
  const path = decodeURIComponent(new URL(item.getAttribute('href') ?? '', 'z:/' + opfPath).pathname.slice(1));
  const img = await read(path);
  return img && URL.createObjectURL(new Blob([img], { type: item.getAttribute('media-type') || 'image/jpeg' }));
}
