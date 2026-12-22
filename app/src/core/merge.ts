/** What two hands made of one thing, put together: a value as it was (`base`), as this tab
 *  has it (`mine`) and as another left it (`theirs`), each entry as whoever changed it left
 *  it, and as `mine` where both did. Entries are an object's fields, or a list's items
 *  by their `id` (or by themselves: a list of words); anything else is one value. One
 *  taken away goes, unless the other hand changed it. */
export function merge(base: unknown, mine: unknown, theirs: unknown): unknown {
  if (same(mine, base) || same(mine, theirs)) return theirs;
  if (same(theirs, base)) return mine;
  const m = entries(mine),
    t = entries(theirs);
  if (!m || !t || Array.isArray(mine) !== Array.isArray(theirs)) return mine ?? theirs;
  const b = entries(base);
  const out: [string, unknown][] = [];
  for (const k of new Set([...t.keys(), ...m.keys()])) {
    const v = merge(b?.get(k), m.get(k), t.get(k));
    if (v !== undefined) out.push([k, v]);
  }
  return Array.isArray(mine) ? out.map(([, v]) => v) : Object.fromEntries(out);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function entries(v: unknown): Map<string, unknown> | null {
  if (!v || typeof v !== 'object') return null;
  if (!Array.isArray(v)) return new Map(Object.entries(v));
  const ids = v.map(x => (typeof x === 'string' ? x : x?.id));
  return ids.every(id => typeof id === 'string') ? new Map(v.map((x, i) => [ids[i], x])) : null;
}
